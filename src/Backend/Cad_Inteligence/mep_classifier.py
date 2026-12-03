"""MEP classifier: electrical, plumbing, mechanical and fire entities.

Takes raw CAD primitives (``CADEntity``) and produces an ``MEPModel`` holding
one sub-model per discipline.

Discipline resolution (per entity)
    1. Layer name: exact known layer (1.0) -> prefix / discipline keyword (0.7).
    2. Block name patterns across all disciplines (INSERT only, layer unknown).
    3. Optional ``discipline_hint`` (e.g. from the sheet classifier).

Confidence scoring
    exact layer match = 1.0, keyword/pattern match = 0.7, fallback = 0.3.
    A block-pattern match scores 1.0 when it also sits on an exact layer,
    otherwise 0.7.  Geometry-inferred results (cable tray by line width, duct
    shape by aspect ratio) are capped at what the evidence supports.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

__all__ = [
    "CONF_EXACT",
    "CONF_FALLBACK",
    "CONF_KEYWORD",
    "CADEntity",
    "CADEntityKind",
    "Discipline",
    "ElectricalEntity",
    "ElectricalEntityType",
    "ElectricalModel",
    "FireEntity",
    "FireEntityType",
    "FireModel",
    "MEPClassifier",
    "MEPModel",
    "MechanicalEntity",
    "MechanicalEntityType",
    "MechanicalModel",
    "PlumbingEntity",
    "PlumbingEntityType",
    "PlumbingModel",
    "Point2D",
    "classify_mep",
    "detect_discipline",
    "parse_pipe_diameter",
]

CONF_EXACT = 1.0
CONF_KEYWORD = 0.7
CONF_FALLBACK = 0.3


# --------------------------------------------------------------------------- #
# Enums
# --------------------------------------------------------------------------- #
class Discipline(StrEnum):
    ELECTRICAL = "ELECTRICAL"
    PLUMBING = "PLUMBING"
    MECHANICAL = "MECHANICAL"
    FIRE = "FIRE"


class ElectricalEntityType(StrEnum):
    DISTRIBUTION_BOARD = "DISTRIBUTION_BOARD"
    SOCKET_OUTLET = "SOCKET_OUTLET"
    LIGHT_FITTING = "LIGHT_FITTING"
    SWITCH = "SWITCH"
    ISOLATOR = "ISOLATOR"
    MOTOR = "MOTOR"
    EARTHING_POINT = "EARTHING_POINT"
    CABLE_TRAY = "CABLE_TRAY"
    CONDUIT = "CONDUIT"
    BUSBAR = "BUSBAR"


class PlumbingEntityType(StrEnum):
    PIPE_COLD = "PIPE_COLD"
    PIPE_HOT = "PIPE_HOT"
    PIPE_SOIL = "PIPE_SOIL"
    PIPE_WASTE = "PIPE_WASTE"
    PIPE_VENT = "PIPE_VENT"
    VALVE = "VALVE"
    WC = "WC"
    BASIN = "BASIN"
    SHOWER = "SHOWER"
    BATH = "BATH"
    URINAL = "URINAL"
    MANHOLE = "MANHOLE"
    GULLEY = "GULLEY"


class MechanicalEntityType(StrEnum):
    AHU = "AHU"
    FCU = "FCU"
    GRILLE_SUPPLY = "GRILLE_SUPPLY"
    GRILLE_RETURN = "GRILLE_RETURN"
    DUCT_RECT = "DUCT_RECT"
    DUCT_ROUND = "DUCT_ROUND"
    DIFFUSER = "DIFFUSER"
    PUMP = "PUMP"
    CHILLER = "CHILLER"
    COOLING_TOWER = "COOLING_TOWER"


class FireEntityType(StrEnum):
    SPRINKLER_HEAD = "SPRINKLER_HEAD"
    DETECTOR_SMOKE = "DETECTOR_SMOKE"
    DETECTOR_HEAT = "DETECTOR_HEAT"
    CALL_POINT = "CALL_POINT"
    ALARM_BELL = "ALARM_BELL"
    PIPE_SPRINKLER = "PIPE_SPRINKLER"
    HYDRANT = "HYDRANT"
    HOSE_REEL = "HOSE_REEL"
    EXTINGUISHER = "EXTINGUISHER"


_PIPE_TYPES: frozenset[StrEnum] = frozenset(
    {
        PlumbingEntityType.PIPE_COLD,
        PlumbingEntityType.PIPE_HOT,
        PlumbingEntityType.PIPE_SOIL,
        PlumbingEntityType.PIPE_WASTE,
        PlumbingEntityType.PIPE_VENT,
        FireEntityType.PIPE_SPRINKLER,
    }
)


# --------------------------------------------------------------------------- #
# Geometry + input models
# --------------------------------------------------------------------------- #
class Point2D(BaseModel):
    model_config = ConfigDict(frozen=True)

    x: float
    y: float

    @model_validator(mode="before")
    @classmethod
    def _from_sequence(cls, data: Any) -> Any:
        if isinstance(data, (tuple, list)) and len(data) == 2:
            return {"x": data[0], "y": data[1]}
        return data

    def distance_to(self, other: Point2D) -> float:
        return math.hypot(self.x - other.x, self.y - other.y)


class CADEntityKind(StrEnum):
    INSERT = "INSERT"
    LINE = "LINE"
    LWPOLYLINE = "LWPOLYLINE"
    CIRCLE = "CIRCLE"
    TEXT = "TEXT"


class CADEntity(BaseModel):
    """Raw CAD primitive fed to the classifier.

    ``width`` is the constant drawn width of a LINE/LWPOLYLINE in drawing
    units (mm); it drives cable-tray inference.
    """

    kind: CADEntityKind
    layer: str = "0"
    block_name: str | None = None
    position: Point2D | None = None
    vertices: list[Point2D] = Field(default_factory=list)
    closed: bool = False
    width: float | None = Field(default=None, ge=0)
    radius: float | None = Field(default=None, gt=0)
    text: str | None = None
    properties: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _check_shape(self) -> CADEntity:
        k = self.kind
        if k is CADEntityKind.INSERT and (self.position is None or not self.block_name):
            raise ValueError("INSERT requires position and block_name")
        if k is CADEntityKind.LINE and len(self.vertices) != 2:
            raise ValueError("LINE requires exactly 2 vertices")
        if k is CADEntityKind.LWPOLYLINE and len(self.vertices) < 2:
            raise ValueError("LWPOLYLINE requires at least 2 vertices")
        if k is CADEntityKind.CIRCLE and (self.position is None or self.radius is None):
            raise ValueError("CIRCLE requires position and radius")
        if k is CADEntityKind.TEXT and (self.position is None or not self.text):
            raise ValueError("TEXT requires position and text")
        return self


# --------------------------------------------------------------------------- #
# Output models
# --------------------------------------------------------------------------- #
class _MEPEntity(BaseModel):
    id: str
    position: Point2D
    layer: str
    properties: dict[str, Any] = Field(default_factory=dict)
    confidence: float = Field(ge=0.0, le=1.0)


class ElectricalEntity(_MEPEntity):
    entity_type: ElectricalEntityType


class PlumbingEntity(_MEPEntity):
    entity_type: PlumbingEntityType


class MechanicalEntity(_MEPEntity):
    entity_type: MechanicalEntityType


class FireEntity(_MEPEntity):
    entity_type: FireEntityType


class _ModelQueries:
    """Shared query helpers for discipline models (each has ``entities``)."""

    def by_type(self, entity_type: StrEnum) -> list[Any]:
        return [e for e in self.entities if e.entity_type == entity_type]  # type: ignore[attr-defined]

    def counts(self) -> dict[str, int]:
        return dict(Counter(str(e.entity_type) for e in self.entities))  # type: ignore[attr-defined]


class ElectricalModel(_ModelQueries, BaseModel):
    entities: list[ElectricalEntity] = Field(default_factory=list)


class PlumbingModel(_ModelQueries, BaseModel):
    entities: list[PlumbingEntity] = Field(default_factory=list)


class MechanicalModel(_ModelQueries, BaseModel):
    entities: list[MechanicalEntity] = Field(default_factory=list)


class FireModel(_ModelQueries, BaseModel):
    entities: list[FireEntity] = Field(default_factory=list)


class MEPModel(BaseModel):
    electrical: ElectricalModel = Field(default_factory=ElectricalModel)
    plumbing: PlumbingModel = Field(default_factory=PlumbingModel)
    mechanical: MechanicalModel = Field(default_factory=MechanicalModel)
    fire: FireModel = Field(default_factory=FireModel)
    unclassified_count: int = 0
    annotation_count: int = 0

    def all_entities(self) -> list[_MEPEntity]:
        return [
            *self.electrical.entities,
            *self.plumbing.entities,
            *self.mechanical.entities,
            *self.fire.entities,
        ]

    def summary(self) -> dict[str, dict[str, int]]:
        return {
            "electrical": self.electrical.counts(),
            "plumbing": self.plumbing.counts(),
            "mechanical": self.mechanical.counts(),
            "fire": self.fire.counts(),
        }


# --------------------------------------------------------------------------- #
# Rule tables
# --------------------------------------------------------------------------- #
@dataclass(frozen=True, slots=True)
class LayerRule:
    """Layer-name rule.

    ``exact``    full normalized layer names (confidence 1.0).
    ``keywords`` layer tokens (confidence 0.7); "A+B" requires both tokens.
    ``point``    type for INSERT / CIRCLE on this layer (None = block decides).
    ``line``     type for LINE / LWPOLYLINE on this layer.
    ``duct``     mechanical: classify closed/open paths by duct geometry.
    ``strict_line`` electrical: line width must not override ``line`` type.
    ``conf_cap`` ceiling for layer-derived confidence (ambiguous layers).
    """

    exact: tuple[str, ...]
    keywords: tuple[str, ...] = ()
    point: StrEnum | None = None
    line: StrEnum | None = None
    props: dict[str, Any] = field(default_factory=dict)
    conf_cap: float = CONF_EXACT
    duct: bool = False
    strict_line: bool = False

    def matches_keyword(self, tokens: set[str]) -> bool:
        return any(all(t in tokens for t in kw.split("+")) for kw in self.keywords)


BlockRule = tuple[re.Pattern[str], StrEnum, dict[str, Any]]


def _b(names: str, entity_type: StrEnum, **props: Any) -> BlockRule:
    """Block-name rule: name must START with one of ``names`` then a delimiter/digit/end."""
    return re.compile(rf"^(?:{names})(?:[-_.\s\d]|$)", re.IGNORECASE), entity_type, props


E, P, M, F = (
    ElectricalEntityType,
    PlumbingEntityType,
    MechanicalEntityType,
    FireEntityType,
)

_ELECTRICAL_RULES = (
    LayerRule(("E-TRAY", "E-CTRAY"), ("TRAY",), E.CABLE_TRAY, E.CABLE_TRAY),
    LayerRule(("E-COND", "E-CONDUIT"), ("CONDUIT",), None, E.CONDUIT, strict_line=True),
    LayerRule(("E-BUSBAR", "E-BUS"), ("BUSBAR",), E.BUSBAR, E.BUSBAR),
    LayerRule(
        ("E-LIGHT", "E-LITE"),
        ("LIGHT", "LIGHTING", "LTG"),
        E.LIGHT_FITTING,
        E.CONDUIT,
        {"circuit": "lighting"},
    ),
    LayerRule(
        ("E-POWER",), ("POWER", "SOCKET"), E.SOCKET_OUTLET, E.CONDUIT, {"circuit": "power"}
    ),
    LayerRule(
        ("E-COMM", "E-DATA"),
        ("COMM", "TELECOM"),
        E.SOCKET_OUTLET,
        E.CONDUIT,
        {"service": "comms"},
    ),
    LayerRule(
        ("E-EARTH", "E-GND"),
        ("EARTH", "EARTHING", "GND"),
        E.EARTHING_POINT,
        E.CONDUIT,
        {"service": "earthing"},
    ),
    LayerRule(("E-MOTOR",), ("MOTOR",), E.MOTOR),
    LayerRule(("E-DB", "E-PANEL"), ("PANEL", "BOARD"), E.DISTRIBUTION_BOARD),
    LayerRule(("E-SWITCH",), ("SWITCH",), E.SWITCH),
    LayerRule(("E-ISOL",), ("ISOLATOR",), E.ISOLATOR),
)

_PLUMBING_RULES = (
    LayerRule(("P-CW", "P-COLD"), ("COLD", "CW"), None, P.PIPE_COLD, {"service": "cold_water"}),
    LayerRule(("P-HW", "P-HOT"), ("HOT", "HW"), None, P.PIPE_HOT, {"service": "hot_water"}),
    LayerRule(("P-SW", "P-SOIL"), ("SOIL", "SW"), None, P.PIPE_SOIL, {"service": "soil"}),
    LayerRule(("P-WW", "P-WASTE"), ("WASTE", "WW"), None, P.PIPE_WASTE, {"service": "waste"}),
    LayerRule(("P-VENT", "P-VP", "P-VT"), ("VENT", "VP"), None, P.PIPE_VENT, {"service": "vent"}),
    LayerRule(("P-VALV", "P-VALVE"), ("VALVE",), P.VALVE),
    LayerRule(("P-MH", "P-MANHOLE"), ("MANHOLE",), P.MANHOLE),
    LayerRule(("P-GULLY", "P-GY"), ("GULLEY", "GULLY"), P.GULLEY),
    LayerRule(("P-FIXT", "P-SANR"), ("FIXTURE", "FIXT", "SANITARY")),
)

_MECHANICAL_RULES = (
    LayerRule(
        ("M-GRILLE-S", "M-GRILLE-SUP"),
        ("GRILLE+SUPPLY", "GRILLE+SUP", "GRILLE+SA"),
        M.GRILLE_SUPPLY,
    ),
    LayerRule(
        ("M-GRILLE-R", "M-GRILLE-RET"),
        ("GRILLE+RETURN", "GRILLE+RET", "GRILLE+RA"),
        M.GRILLE_RETURN,
    ),
    LayerRule(("M-GRILLE",), ("GRILLE", "GRILLES")),
    LayerRule(("M-DIFF", "M-DIFFUSER"), ("DIFFUSER", "DIFF"), M.DIFFUSER),
    LayerRule(("M-DUCT",), ("DUCT",), duct=True),
    LayerRule(("M-AHU",), ("AHU",), M.AHU),
    LayerRule(("M-FCU",), ("FCU",), M.FCU),
    LayerRule(("M-PUMP",), ("PUMP",), M.PUMP),
    LayerRule(("M-CHLR", "M-CHILLER"), ("CHILLER",), M.CHILLER),
    LayerRule(("M-CTWR",), ("COOLINGTOWER", "CTWR"), M.COOLING_TOWER),
    LayerRule(("M-EQUIP",), ("EQUIP", "EQUIPMENT")),
)

_FIRE_RULES = (
    LayerRule(("F-SPKR", "F-SPRK"), ("SPKR", "SPRINKLER", "SPRINKLERS"), F.SPRINKLER_HEAD),
    LayerRule(
        ("F-DETC", "F-DET"),
        ("DETECTOR", "DETC"),
        F.DETECTOR_SMOKE,
        conf_cap=CONF_KEYWORD,  # smoke vs heat is ambiguous without a block
    ),
    LayerRule(("F-PIPE",), ("PIPE", "PIPING"), None, F.PIPE_SPRINKLER),
    LayerRule(("F-HYDR", "F-HYD"), ("HYDRANT",), F.HYDRANT),
    LayerRule(("F-HOSE",), ("HOSE", "HOSEREEL"), F.HOSE_REEL),
    LayerRule(("F-EXTG", "F-EXT"), ("EXTINGUISHER",), F.EXTINGUISHER),
    LayerRule(("F-ALRM", "F-ALARM"), ("ALARM", "SOUNDER", "BELL"), F.ALARM_BELL),
    LayerRule(("F-CALL", "F-MCP"), ("CALLPOINT", "MCP"), F.CALL_POINT),
)

_ELECTRICAL_BLOCKS: tuple[BlockRule, ...] = (
    _b(r"DB|DBO|MDB|SMDB|SDB|LVP|PANEL|DIST[-_]?BOARD", E.DISTRIBUTION_BOARD),
    _b(r"MCB|MCCB|RCD|RCBO|ISO|ISOL|ISOLATOR|FUSE[-_]?SW", E.ISOLATOR),
    _b(r"BUSBAR|BUS[-_]?BAR|BUSDUCT|BB", E.BUSBAR),
    _b(r"TRAY|CABLE[-_]?TRAY|CTRAY|LADDER", E.CABLE_TRAY),
    _b(r"CONDUIT|CNDT|TRUNKING", E.CONDUIT),
    _b(r"LED|LGT|LTG|LIGHT|DL|DOWNLIGHT|LUM|LUMINAIRE|FLUOR", E.LIGHT_FITTING),
    _b(
        r"SOCKET|SKT|SO|SSO|OUTLET|RECEPT|13A|16A|PWR|TV[-_]?OUTLET|DATA[-_]?OUTLET",
        E.SOCKET_OUTLET,
    ),
    _b(r"SW|SWITCH|DIMMER|PIR", E.SWITCH),
    _b(r"MTR|MOTOR|MOT", E.MOTOR),
    _b(r"EARTH|EARTHING|EARTH[-_]?BAR|GND|EP|EBB", E.EARTHING_POINT),
)

_PLUMBING_BLOCKS: tuple[BlockRule, ...] = (
    _b(r"WC|WCP|TOILET|CLOSET|CISTERN", P.WC),
    _b(r"WHB|BASIN|LAV|LAVATORY|WB|SINK", P.BASIN),
    _b(r"SHWR|SHOWER|SHR", P.SHOWER),
    _b(r"BATH|BATHTUB|BT", P.BATH),
    _b(r"URINAL|URN|UR", P.URINAL),
    _b(r"MH|MANHOLE|INSPECTION[-_]?CHAMBER", P.MANHOLE),
    _b(r"GULLEY|GULLY|GY|FLOOR[-_]?DRAIN|FD", P.GULLEY),
    _b(r"VALVE|VLV|GV|BV|NRV|PRV|CV|FV|ISOV|CHECK[-_]?VALVE|BALL[-_]?VALVE", P.VALVE),
)

_MECHANICAL_BLOCKS: tuple[BlockRule, ...] = (
    _b(r"AHU|PAU", M.AHU),
    _b(r"FCU", M.FCU),
    _b(
        r"SG|SAG|SAGR|SUP[-_]?GRILLE|SUPPLY[-_]?GRILLE|GRILLE[-_]?(?:SUP|SUPPLY|SA)",
        M.GRILLE_SUPPLY,
    ),
    _b(
        r"RG|RAG|RET[-_]?GRILLE|RETURN[-_]?GRILLE|GRILLE[-_]?(?:RET|RETURN|RA)",
        M.GRILLE_RETURN,
    ),
    _b(r"DIFF|DIFFUSER|CDIFF|SDIFF", M.DIFFUSER),
    _b(r"PUMP|PMP|CHWP|HWP|CWP", M.PUMP),
    _b(r"CHILLER|CH", M.CHILLER),
    _b(r"CT|CLG[-_]?TWR|COOLING[-_]?TOWER", M.COOLING_TOWER),
)

_FIRE_BLOCKS: tuple[BlockRule, ...] = (
    _b(r"SPK|SPKR|SPR|SPRINKLER", F.SPRINKLER_HEAD),
    _b(r"DET[-_]?(?:SMOKE|SD)|SMOKE|SMK|SD", F.DETECTOR_SMOKE),
    _b(r"DET[-_]?(?:HEAT|HD)|HEAT|HD", F.DETECTOR_HEAT),
    _b(r"MCP|CALL[-_]?POINT|CP|BGL|BREAK[-_]?GLASS", F.CALL_POINT),
    _b(r"BELL|SOUNDER|ALARM|SND|HORN", F.ALARM_BELL),
    _b(r"HYD|HYDRANT|FH", F.HYDRANT),
    _b(r"HR|HOSE[-_]?REEL|HRL", F.HOSE_REEL),
    _b(r"EXT|EXTG|FE|EXTINGUISHER", F.EXTINGUISHER),
)


@dataclass(frozen=True, slots=True)
class _DisciplineSpec:
    id_prefix: str
    prefixes: tuple[str, ...]
    keywords: frozenset[str]
    rules: tuple[LayerRule, ...]
    blocks: tuple[BlockRule, ...]
    fallback_point: StrEnum
    fallback_line: StrEnum


_SPECS: dict[Discipline, _DisciplineSpec] = {
    Discipline.ELECTRICAL: _DisciplineSpec(
        "E",
        ("E-", "E_", "ELEC"),
        frozenset({"ELEC", "ELECTRICAL", "POWER", "LIGHT", "LIGHTING", "LTG", "COMM", "TRAY"}),
        _ELECTRICAL_RULES,
        _ELECTRICAL_BLOCKS,
        E.SOCKET_OUTLET,
        E.CONDUIT,
    ),
    Discipline.PLUMBING: _DisciplineSpec(
        "P",
        ("P-", "P_", "PLUMB"),
        frozenset({"PLUMB", "PLUMBING", "SANITARY", "DRAINAGE", "SOIL", "WASTE", "COLD", "HOT"}),
        _PLUMBING_RULES,
        _PLUMBING_BLOCKS,
        P.VALVE,
        P.PIPE_COLD,
    ),
    Discipline.MECHANICAL: _DisciplineSpec(
        "M",
        ("M-", "M_", "MECH", "HVAC"),
        frozenset({"MECH", "MECHANICAL", "HVAC", "DUCT", "AHU", "FCU", "DIFFUSER", "CHILLER"}),
        _MECHANICAL_RULES,
        _MECHANICAL_BLOCKS,
        M.FCU,
        M.DUCT_RECT,
    ),
    Discipline.FIRE: _DisciplineSpec(
        "F",
        ("F-", "F_", "FIRE"),
        frozenset({"FIRE", "SPRINKLER", "SPKR", "HYDRANT", "FP"}),
        _FIRE_RULES,
        _FIRE_BLOCKS,
        F.SPRINKLER_HEAD,
        F.PIPE_SPRINKLER,
    ),
}


# --------------------------------------------------------------------------- #
# Name helpers
# --------------------------------------------------------------------------- #
def _strip_xref(name: str) -> str:
    return re.split(r"[$|]", name.strip())[-1].strip()


def _norm_layer(layer: str) -> str:
    return _strip_xref(layer).upper()


def _layer_tokens(norm: str) -> set[str]:
    return {t for t in re.split(r"[-_.\s]+", norm) if t}


def detect_discipline(layer: str) -> tuple[Discipline, float] | None:
    """Resolve a layer name to (discipline, confidence) or None."""
    norm = _norm_layer(layer)
    if not norm:
        return None
    for disc, spec in _SPECS.items():
        if any(norm in r.exact for r in spec.rules):
            return disc, CONF_EXACT
    for disc, spec in _SPECS.items():
        if norm.startswith(spec.prefixes):
            return disc, CONF_KEYWORD
    tokens = _layer_tokens(norm)
    for disc, spec in _SPECS.items():
        if tokens & spec.keywords:
            return disc, CONF_KEYWORD
    return None


def _is_exact_layer(spec: _DisciplineSpec, layer: str) -> bool:
    norm = _norm_layer(layer)
    return any(norm in r.exact for r in spec.rules)


def _rule_usable(rule: LayerRule, kind: CADEntityKind) -> bool:
    if kind is CADEntityKind.INSERT:
        return rule.point is not None
    if kind is CADEntityKind.CIRCLE:
        return rule.point is not None or rule.duct
    return rule.line is not None or rule.duct


def _match_layer(
    spec: _DisciplineSpec, layer: str, kind: CADEntityKind
) -> tuple[LayerRule, float] | None:
    """Best layer rule: exact+usable > keyword+usable > exact > keyword."""
    norm = _norm_layer(layer)
    tokens = _layer_tokens(norm)
    exact = [r for r in spec.rules if norm in r.exact]
    keyword = [r for r in spec.rules if r.matches_keyword(tokens)]
    for hits, conf in ((exact, CONF_EXACT), (keyword, CONF_KEYWORD)):
        for rule in hits:
            if _rule_usable(rule, kind):
                return rule, conf
    for hits, conf in ((exact, CONF_EXACT), (keyword, CONF_KEYWORD)):
        if hits:
            return hits[0], conf
    return None


def _match_block(spec: _DisciplineSpec, block_name: str) -> tuple[StrEnum, dict[str, Any]] | None:
    name = _strip_xref(block_name)
    for pattern, entity_type, props in spec.blocks:
        if pattern.match(name):
            return entity_type, dict(props)
    return None


# --------------------------------------------------------------------------- #
# Pipe diameter parsing
# --------------------------------------------------------------------------- #
_DIA_RE = re.compile(
    r"(?:%%c|Ø|⌀|φ|DN|DIA\.?)\s*(\d+(?:\.\d+)?)"
    r"|(\d+(?:\.\d+)?)\s*(?:mm\s*)?(?:Ø|⌀|φ|DN|DIA\.?|mm)",
    re.IGNORECASE,
)
_MIN_DIA_MM, _MAX_DIA_MM = 6.0, 2000.0


def parse_pipe_diameter(text: str) -> float | None:
    """Extract a pipe diameter (mm) from annotations like 'Ø50', 'DN100', '25mm', '%%c32'."""
    cleaned = re.sub(r"\\[A-Za-z][^;\\]*;|[{}]", "", text.replace("\\P", " "))
    for m in _DIA_RE.finditer(cleaned):
        value = float(m.group(1) or m.group(2))
        if _MIN_DIA_MM <= value <= _MAX_DIA_MM:
            return value
    return None


# --------------------------------------------------------------------------- #
# Path geometry
# --------------------------------------------------------------------------- #
def _normalize_path(vertices: list[Point2D], closed: bool) -> tuple[list[Point2D], bool]:
    verts = list(vertices)
    if not closed and len(verts) >= 4 and verts[0].distance_to(verts[-1]) < 1e-6:
        return verts[:-1], True
    return verts, closed


def _segments(verts: list[Point2D], closed: bool) -> list[tuple[Point2D, Point2D]]:
    segs = list(zip(verts, verts[1:], strict=False))
    if closed and len(verts) > 2:
        segs.append((verts[-1], verts[0]))
    return segs


def _path_length(verts: list[Point2D], closed: bool) -> float:
    return sum(a.distance_to(b) for a, b in _segments(verts, closed))


def _path_anchor(verts: list[Point2D], closed: bool) -> Point2D:
    if closed:
        return Point2D(
            x=sum(v.x for v in verts) / len(verts), y=sum(v.y for v in verts) / len(verts)
        )
    total = _path_length(verts, False)
    if total <= 0:
        return verts[0]
    remaining = total / 2
    for a, b in _segments(verts, False):
        seg = a.distance_to(b)
        if remaining <= seg and seg > 0:
            t = remaining / seg
            return Point2D(x=a.x + (b.x - a.x) * t, y=a.y + (b.y - a.y) * t)
        remaining -= seg
    return verts[-1]


def _dist_point_segment(p: Point2D, a: Point2D, b: Point2D) -> float:
    dx, dy = b.x - a.x, b.y - a.y
    seg_sq = dx * dx + dy * dy
    if seg_sq == 0:
        return p.distance_to(a)
    t = max(0.0, min(1.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / seg_sq))
    return math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))


def _dist_to_path(p: Point2D, verts: list[Point2D], closed: bool) -> float:
    segs = _segments(verts, closed)
    if not segs:
        return p.distance_to(verts[0])
    return min(_dist_point_segment(p, a, b) for a, b in segs)


# --------------------------------------------------------------------------- #
# Classifier
# --------------------------------------------------------------------------- #
@dataclass(slots=True)
class _Result:
    entity_type: StrEnum
    confidence: float
    properties: dict[str, Any]
    position: Point2D
    path: list[Point2D] | None = None
    path_closed: bool = False


@dataclass(slots=True)
class _Annotation:
    position: Point2D
    text: str
    diameter_mm: float
    discipline: Discipline | None


_ENTITY_CLS: dict[Discipline, type[_MEPEntity]] = {
    Discipline.ELECTRICAL: ElectricalEntity,
    Discipline.PLUMBING: PlumbingEntity,
    Discipline.MECHANICAL: MechanicalEntity,
    Discipline.FIRE: FireEntity,
}
_POINT_KINDS = {CADEntityKind.INSERT, CADEntityKind.CIRCLE}


class MEPClassifier:
    """Classify raw CAD primitives into an ``MEPModel``."""

    def __init__(
        self,
        *,
        text_search_radius: float = 600.0,
        tray_min_width: float = 100.0,
        tray_max_width: float = 1200.0,
        duct_min_aspect: float = 2.0,
        round_max_aspect: float = 1.15,
        round_min_vertices: int = 8,
    ) -> None:
        self.text_search_radius = text_search_radius
        self.tray_min_width = tray_min_width
        self.tray_max_width = tray_max_width
        self.duct_min_aspect = duct_min_aspect
        self.round_max_aspect = round_max_aspect
        self.round_min_vertices = round_min_vertices

    # -- public ----------------------------------------------------------- #
    def classify(
        self,
        entities: Iterable[CADEntity | dict[str, Any]],
        *,
        discipline_hint: Discipline | None = None,
    ) -> MEPModel:
        buckets: dict[Discipline, list[_MEPEntity]] = {d: [] for d in Discipline}
        pending_pipes: list[tuple[Discipline, _MEPEntity, _Result]] = []
        annotations: list[_Annotation] = []
        unclassified = 0
        annotation_count = 0

        for raw in entities:
            ent = raw if isinstance(raw, CADEntity) else CADEntity.model_validate(raw)

            if ent.kind is CADEntityKind.TEXT:
                annotation_count += 1
                assert ent.text is not None and ent.position is not None
                dia = parse_pipe_diameter(ent.text)
                if dia is not None:
                    det = detect_discipline(ent.layer)
                    annotations.append(
                        _Annotation(ent.position, ent.text, dia, det[0] if det else None)
                    )
                continue

            disc = self._resolve_discipline(ent, discipline_hint)
            if disc is None:
                unclassified += 1
                continue

            res = self._classify_in(disc, ent)
            spec = _SPECS[disc]
            entity = _ENTITY_CLS[disc](
                id=f"{spec.id_prefix}-{len(buckets[disc]) + 1:04d}",
                entity_type=res.entity_type,
                position=res.position,
                layer=ent.layer,
                properties=res.properties,
                confidence=res.confidence,
            )
            buckets[disc].append(entity)
            if res.entity_type in _PIPE_TYPES and res.path:
                pending_pipes.append((disc, entity, res))

        self._attach_diameters(pending_pipes, annotations)

        return MEPModel(
            electrical=ElectricalModel(entities=buckets[Discipline.ELECTRICAL]),  # type: ignore[arg-type]
            plumbing=PlumbingModel(entities=buckets[Discipline.PLUMBING]),  # type: ignore[arg-type]
            mechanical=MechanicalModel(entities=buckets[Discipline.MECHANICAL]),  # type: ignore[arg-type]
            fire=FireModel(entities=buckets[Discipline.FIRE]),  # type: ignore[arg-type]
            unclassified_count=unclassified,
            annotation_count=annotation_count,
        )

    # -- discipline resolution --------------------------------------------- #
    @staticmethod
    def _resolve_discipline(ent: CADEntity, hint: Discipline | None) -> Discipline | None:
        det = detect_discipline(ent.layer)
        if det:
            return det[0]
        if ent.kind is CADEntityKind.INSERT and ent.block_name:
            order = list(Discipline)
            if hint:
                order.remove(hint)
                order.insert(0, hint)
            for disc in order:
                if _match_block(_SPECS[disc], ent.block_name):
                    return disc
        return hint

    # -- per-entity classification ------------------------------------------ #
    def _classify_in(self, disc: Discipline, ent: CADEntity) -> _Result:
        spec = _SPECS[disc]
        props: dict[str, Any] = dict(ent.properties)
        props["cad_kind"] = ent.kind.value
        if ent.block_name:
            props["block_name"] = ent.block_name

        hit = _match_layer(spec, ent.layer, ent.kind)
        rule, layer_conf = hit if hit else (None, 0.0)
        if rule:
            props.update(rule.props)

        # ---- block insert with recognised name --------------------------- #
        if ent.kind is CADEntityKind.INSERT and ent.block_name:
            bm = _match_block(spec, ent.block_name)
            if bm:
                etype, bprops = bm
                props.update(bprops)
                exact = _is_exact_layer(spec, ent.layer)
                props["match_basis"] = "layer+block" if exact else "block"
                return _Result(
                    etype,
                    CONF_EXACT if exact else CONF_KEYWORD,
                    props,
                    ent.position,  # type: ignore[arg-type]
                )

        # ---- point-like (INSERT without block match / CIRCLE) ------------ #
        if ent.kind in _POINT_KINDS:
            assert ent.position is not None
            if ent.radius:
                props["radius"] = ent.radius
            if rule is not None:
                etype: StrEnum | None = rule.point
                if etype is None and rule.duct and ent.kind is CADEntityKind.CIRCLE:
                    etype = M.DUCT_ROUND
                    props["diameter_mm"] = 2 * (ent.radius or 0.0)
                if etype is not None:
                    props["match_basis"] = (
                        "layer_exact" if layer_conf == CONF_EXACT else "layer_keyword"
                    )
                    return _Result(
                        etype, min(layer_conf, rule.conf_cap), props, ent.position
                    )
            props["match_basis"] = "fallback"
            return _Result(spec.fallback_point, CONF_FALLBACK, props, ent.position)

        # ---- line-like ---------------------------------------------------- #
        verts, closed = _normalize_path(ent.vertices, ent.closed)
        position = _path_anchor(verts, closed)
        props["length"] = _path_length(verts, closed)
        props["vertex_count"] = len(verts)

        if disc is Discipline.ELECTRICAL:
            etype, conf = self._electrical_line(ent, rule, layer_conf, props)
        elif disc is Discipline.MECHANICAL:
            etype, conf = self._mechanical_line(verts, closed, rule, layer_conf, props)
        else:
            if rule is not None and rule.line is not None:
                etype = rule.line
                conf = min(layer_conf, rule.conf_cap)
                props["match_basis"] = (
                    "layer_exact" if layer_conf == CONF_EXACT else "layer_keyword"
                )
            else:
                etype, conf = spec.fallback_line, CONF_FALLBACK
                props["match_basis"] = "fallback"
        return _Result(etype, conf, props, position, verts, closed)

    def _electrical_line(
        self,
        ent: CADEntity,
        rule: LayerRule | None,
        layer_conf: float,
        props: dict[str, Any],
    ) -> tuple[StrEnum, float]:
        line_rule = rule if rule is not None and rule.line is not None else None
        width = ent.width
        wide = width is not None and self.tray_min_width <= width <= self.tray_max_width
        strict = bool(line_rule and line_rule.strict_line)

        if line_rule is not None and line_rule.line is E.CABLE_TRAY:
            if width:
                props["tray_width_mm"] = width
            props["match_basis"] = "layer_exact" if layer_conf == CONF_EXACT else "layer_keyword"
            return E.CABLE_TRAY, min(layer_conf, line_rule.conf_cap)
        if wide and not strict:
            props["tray_width_mm"] = width
            props["match_basis"] = "width_inference"
            return E.CABLE_TRAY, CONF_KEYWORD
        if line_rule is not None:
            props["match_basis"] = "layer_exact" if layer_conf == CONF_EXACT else "layer_keyword"
            assert line_rule.line is not None
            return line_rule.line, min(layer_conf, line_rule.conf_cap)
        props["match_basis"] = "fallback"
        return E.CONDUIT, CONF_FALLBACK

    def _mechanical_line(
        self,
        verts: list[Point2D],
        closed: bool,
        rule: LayerRule | None,
        layer_conf: float,
        props: dict[str, Any],
    ) -> tuple[StrEnum, float]:
        etype, geo_cap, geo_props = self._duct_geometry(verts, closed)
        props.update(geo_props)
        if rule is not None and (rule.duct or rule.line is not None):
            base = min(layer_conf, rule.conf_cap)
            props["match_basis"] = "layer_exact" if layer_conf == CONF_EXACT else "layer_keyword"
        else:
            base = CONF_FALLBACK
            props["match_basis"] = "fallback"
        return etype, min(base, geo_cap)

    def _duct_geometry(
        self, verts: list[Point2D], closed: bool
    ) -> tuple[StrEnum, float, dict[str, Any]]:
        """Rect vs round duct from polyline shape. Returns (type, confidence cap, props)."""
        if not closed or len(verts) < 3:
            return M.DUCT_RECT, CONF_FALLBACK, {"inferred": "open_path"}

        n = len(verts)
        if n == 4:
            side_a = verts[0].distance_to(verts[1])
            side_b = verts[1].distance_to(verts[2])
            long_side, short_side = max(side_a, side_b), min(side_a, side_b)
        else:
            xs, ys = [v.x for v in verts], [v.y for v in verts]
            dims = (max(xs) - min(xs), max(ys) - min(ys))
            long_side, short_side = max(dims), min(dims)

        if short_side <= 1e-9:
            return M.DUCT_RECT, CONF_FALLBACK, {"inferred": "degenerate_shape"}
        aspect = long_side / short_side
        geo: dict[str, Any] = {"aspect_ratio": aspect}

        if n >= self.round_min_vertices and aspect <= self.round_max_aspect:
            geo["diameter_mm"] = (long_side + short_side) / 2
            return M.DUCT_ROUND, CONF_EXACT, geo
        geo.update(
            length_mm=long_side,
            width_mm=short_side,
            size=f"{long_side:g}x{short_side:g}",
        )
        if n == 4:
            cap = CONF_EXACT if aspect >= self.duct_min_aspect else CONF_KEYWORD
            return M.DUCT_RECT, cap, geo
        return M.DUCT_RECT, CONF_FALLBACK, geo

    # -- diameter annotation ------------------------------------------------ #
    def _attach_diameters(
        self,
        pipes: list[tuple[Discipline, _MEPEntity, _Result]],
        annotations: list[_Annotation],
    ) -> None:
        for disc, entity, res in pipes:
            assert res.path is not None
            best: tuple[float, _Annotation] | None = None
            for ann in annotations:
                if ann.discipline not in (None, disc):
                    continue
                dist = _dist_to_path(ann.position, res.path, res.path_closed)
                if dist <= self.text_search_radius and (best is None or dist < best[0]):
                    best = (dist, ann)
            if best is not None:
                dist, ann = best
                entity.properties.update(
                    diameter_mm=ann.diameter_mm,
                    diameter_source="annotation",
                    diameter_text=ann.text,
                    diameter_text_distance=dist,
                )


def classify_mep(
    entities: Iterable[CADEntity | dict[str, Any]],
    *,
    discipline_hint: Discipline | None = None,
    **options: Any,
) -> MEPModel:
    """Convenience wrapper: ``MEPClassifier(**options).classify(entities)``."""
    return MEPClassifier(**options).classify(entities, discipline_hint=discipline_hint)

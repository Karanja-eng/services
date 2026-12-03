"""Preliminary load generation for the analytical model.

Declares SW / DL / LL load cases, distributes DL and LL onto supporting beams
as UDLs using slab bays (axis-aligned rectangles of four columns), and returns
the EC0 combinations. Everything produced here is marked PRELIMINARY.

Units: kN, m. Member loads are signed in the gravity direction, so a downward
(-Z) load has a negative w. Loads are named "Fy" per the solver contract.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import Enum
from typing import TYPE_CHECKING, Any, Optional

from .structural_feed import AnalysisModel

if TYPE_CHECKING:  # pragma: no cover - typing only
    from .storey_detector import DetectedStorey

PRELIMINARY_NOTE = (
    "PRELIMINARY LOAD — AUTO-GENERATED FROM DRAWING. ENGINEER MUST VERIFY BEFORE USE IN DESIGN."
)
BAY_TOLERANCE_M = 0.05

# category -> (kN/m2, label)
_SDL_KN_M2 = {"residential": 1.5, "office": 1.0, "roof": 0.75, "corridor": 1.0, "default": 1.5}
_LL_KN_M2 = {"residential": 2.0, "office": 3.0, "corridor": 4.0, "roof": 0.6, "default": 2.5}
_EC1_CATEGORY = {
    "residential": "EC1 Cat A",
    "office": "EC1 Cat B",
    "corridor": "EC1 Cat C",
    "roof": "EC1 Cat H",
    "default": "default, no EC1 category",
}

_RESIDENTIAL = {
    "BEDROOM", "LIVING_ROOM", "DINING_ROOM", "KITCHEN", "BATHROOM", "WC", "TOILET",
    "STUDY", "UTILITY", "LAUNDRY",
}
_OFFICE = {"OFFICE", "MEETING_ROOM", "CONFERENCE_ROOM"}
_CORRIDOR = {"CORRIDOR", "LOBBY", "HALLWAY", "FOYER", "PASSAGE"}


# ---------------------------------------------------------------------------
# Data model
# ---------------------------------------------------------------------------


@dataclass
class DistributedLoad:
    element_id: str
    w_start: float  # kN/m at start
    w_end: float  # kN/m at end (same as start for UDL)
    direction: str  # "Fy" (gravity = negative Z)
    load_case: str


@dataclass
class LoadCase:
    name: str
    description: str
    loads: list[DistributedLoad]
    is_preliminary: bool  # always True for auto-generated loads
    area_load_kn_m2: Optional[float] = None  # governing intensity, for reference


@dataclass
class LoadCombination:
    name: str  # "ULS_1", "SLS_1"
    factors: dict[str, float]  # {"SW": 1.35, "DL": 1.35, "LL": 1.5}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _get(obj: Any, *names: str) -> Any:
    for name in names:
        try:
            value = obj.get(name) if isinstance(obj, dict) else getattr(obj, name, None)
        except Exception:  # noqa: BLE001
            value = None
        if value is not None:
            return value
    return None


def _norm(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        value = value.name
    return str(value).strip().split(".")[-1].upper().replace(" ", "_").replace("-", "_")


def _num(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _xy(value: Any) -> Optional[tuple[float, float]]:
    if value is None:
        return None
    if isinstance(value, dict):
        x, y = _num(value.get("x")), _num(value.get("y"))
    elif isinstance(value, (list, tuple)):
        x, y = (_num(value[0]), _num(value[1])) if len(value) >= 2 else (None, None)
    else:
        x, y = _num(getattr(value, "x", None)), _num(getattr(value, "y", None))
    return (x, y) if x is not None and y is not None else None


def _room_centroid(room: Any) -> Optional[tuple[float, float]]:
    direct = _xy(_get(room, "centroid", "centre", "center", "position"))
    if direct is not None:
        return direct
    vertices = _get(room, "polygon", "boundary", "vertices", "points")
    if vertices is None:
        return None
    try:
        points = [p for p in (_xy(v) for v in list(vertices)) if p is not None]
    except TypeError:
        return None
    if not points:
        return None
    return (sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points))


def _is_roof(storey: Any) -> bool:
    if storey is None:
        return False
    for flag in ("is_roof", "is_top_storey", "is_top"):
        if bool(_get(storey, flag)):
            return True
    return "ROOF" in _norm(_get(storey, "name"))


def _category(room_type: str) -> str:
    if room_type in _OFFICE:
        return "office"
    if room_type in _CORRIDOR:
        return "corridor"
    if room_type in _RESIDENTIAL:
        return "residential"
    return "default"


def _governing(categories: list[str]) -> str:
    if not categories:
        return "default"
    return max(categories, key=lambda c: (_LL_KN_M2[c], -list(_LL_KN_M2).index(c)))


# ---------------------------------------------------------------------------
# Bays
# ---------------------------------------------------------------------------


@dataclass
class _Bay:
    x0: float
    x1: float
    y0: float
    y1: float
    z: float

    @property
    def shorter_span(self) -> float:
        return min(self.x1 - self.x0, self.y1 - self.y0)

    def contains(self, x: float, y: float) -> bool:
        t = BAY_TOLERANCE_M
        return self.x0 - t <= x <= self.x1 + t and self.y0 - t <= y <= self.y1 + t


def _cluster(values: list[float]) -> list[float]:
    clusters: list[list[float]] = []
    for value in sorted(values):
        if clusters and value - clusters[-1][-1] <= BAY_TOLERANCE_M:
            clusters[-1].append(value)
        else:
            clusters.append([value])
    return [sum(c) / len(c) for c in clusters]


def _nearest_index(centres: list[float], value: float) -> Optional[int]:
    for i, centre in enumerate(centres):
        if abs(centre - value) <= BAY_TOLERANCE_M:
            return i
    return None


def _find_bays(model: AnalysisModel) -> list[_Bay]:
    """Rectangles whose four corners are column-top nodes at one level."""
    nodes = {n.id: n for n in model.nodes}
    levels: dict[float, list[tuple[float, float]]] = {}
    for element in model.elements:
        if element.element_type != "column":
            continue
        a, b = nodes.get(element.node_i), nodes.get(element.node_j)
        if a is None or b is None:
            continue
        top = a if a.z >= b.z else b
        levels.setdefault(round(top.z, 3), []).append((top.x, top.y))

    bays: list[_Bay] = []
    for z, points in sorted(levels.items()):
        xs = _cluster([p[0] for p in points])
        ys = _cluster([p[1] for p in points])
        present = set()
        for x, y in points:
            ix, iy = _nearest_index(xs, x), _nearest_index(ys, y)
            if ix is not None and iy is not None:
                present.add((ix, iy))
        for ix in range(len(xs) - 1):
            for iy in range(len(ys) - 1):
                corners = {(ix, iy), (ix + 1, iy), (ix, iy + 1), (ix + 1, iy + 1)}
                if corners <= present:
                    bays.append(_Bay(xs[ix], xs[ix + 1], ys[iy], ys[iy + 1], z))
    return bays


def _beam_on_edge(
    beam_pts: tuple[tuple[float, float, float], tuple[float, float, float]],
    bay: _Bay,
) -> bool:
    (xa, ya, za), (xb, yb, zb) = beam_pts
    t = BAY_TOLERANCE_M
    if abs(za - bay.z) > t or abs(zb - bay.z) > t:
        return False
    if abs(ya - yb) <= t:  # runs along X
        on_edge = abs(ya - bay.y0) <= t or abs(ya - bay.y1) <= t
        within = all(bay.x0 - t <= x <= bay.x1 + t for x in (xa, xb))
        return on_edge and within
    if abs(xa - xb) <= t:  # runs along Y
        on_edge = abs(xa - bay.x0) <= t or abs(xa - bay.x1) <= t
        within = all(bay.y0 - t <= y <= bay.y1 + t for y in (ya, yb))
        return on_edge and within
    return False


# ---------------------------------------------------------------------------
# Generator
# ---------------------------------------------------------------------------


def generate_default_loads(
    model: AnalysisModel,
    classified_rooms: list,
    storey: Optional["DetectedStorey"],
    design_standard: str = "EC1",
) -> tuple[list[LoadCase], list[LoadCombination]]:
    """Return (load cases, EC0 combinations); all cases are preliminary."""
    if _norm(design_standard) != "EC1":
        raise ValueError(f"Unsupported design standard '{design_standard}'; only 'EC1' is implemented.")

    roof = _is_roof(storey)
    rooms = list(classified_rooms or [])

    located: list[tuple[tuple[float, float], str]] = []
    unlocated: list[str] = []
    for room in rooms:
        category = "roof" if roof else _category(_norm(_get(room, "room_type")))
        centroid = _room_centroid(room)
        if centroid is None:
            unlocated.append(category)
        else:
            located.append((centroid, category))

    all_categories = [c for _, c in located] + unlocated
    if roof:
        all_categories = ["roof"]
    governing = _governing(all_categories)
    area_sdl, area_ll = _SDL_KN_M2[governing], _LL_KN_M2[governing]

    bays = _find_bays(model)
    nodes = {n.id: n for n in model.nodes}
    beams = []
    for element in model.elements:
        if element.element_type != "beam":
            continue
        a, b = nodes.get(element.node_i), nodes.get(element.node_j)
        if a is not None and b is not None:
            beams.append((element.id, ((a.x, a.y, a.z), (b.x, b.y, b.z))))

    dl_w: dict[str, float] = {}
    ll_w: dict[str, float] = {}
    for bay in bays:
        inside = [c for (x, y), c in located if bay.contains(x, y)]
        pool = inside if inside else unlocated
        category = "roof" if roof else _governing(pool)
        trib = bay.shorter_span / 2.0
        for beam_id, pts in beams:
            if _beam_on_edge(pts, bay):
                dl_w[beam_id] = dl_w.get(beam_id, 0.0) + _SDL_KN_M2[category] * trib
                ll_w[beam_id] = ll_w.get(beam_id, 0.0) + _LL_KN_M2[category] * trib

    def loads_for(case: str, accumulated: dict[str, float]) -> list[DistributedLoad]:
        return [
            DistributedLoad(
                element_id=beam_id,
                w_start=-round(w, 4),
                w_end=-round(w, 4),
                direction="Fy",
                load_case=case,
            )
            for beam_id, w in accumulated.items()
        ]

    if not bays:
        distribution = "No slab bays (rectangles of four columns) detected; no member loads generated."
    else:
        distribution = (
            f"{len(bays)} bay(s) detected; UDL on {len(dl_w)} supporting beam(s) over a tributary "
            "width of half the shorter span per adjoining bay."
        )

    label = _EC1_CATEGORY[governing]
    sw = LoadCase(
        name="SW",
        description=(
            "Self weight, calculated by the solver from section and material; "
            f"no member loads declared here. {PRELIMINARY_NOTE}"
        ),
        loads=[],
        is_preliminary=True,
    )
    dl = LoadCase(
        name="DL",
        description=(
            f"Superimposed dead load, governing {area_sdl} kN/m² ({governing}). "
            f"{distribution} {PRELIMINARY_NOTE}"
        ),
        loads=loads_for("DL", dl_w),
        is_preliminary=True,
        area_load_kn_m2=area_sdl,
    )
    ll = LoadCase(
        name="LL",
        description=(
            f"Imposed load, governing {area_ll} kN/m² ({label}). {distribution} {PRELIMINARY_NOTE}"
        ),
        loads=loads_for("LL", ll_w),
        is_preliminary=True,
        area_load_kn_m2=area_ll,
    )

    combinations = [
        LoadCombination("ULS_1", {"SW": 1.35, "DL": 1.35, "LL": 1.5}),
        LoadCombination("ULS_2", {"SW": 1.35, "DL": 1.35, "LL": 1.0}),
        LoadCombination("SLS_1", {"SW": 1.0, "DL": 1.0, "LL": 1.0}),
    ]
    return [sw, dl, ll], combinations

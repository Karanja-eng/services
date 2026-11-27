"""
Semantic classifier — rule-based labelling of drawing entities.
No AI / ML.  Uses layer names, block names, and geometric signatures.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Any

from .ingestion import RawEntity, RawSheet

# ---------------------------------------------------------------------------
# Layer / block name keyword tables
# ---------------------------------------------------------------------------

_STRUCTURAL_LAYER_KW = {"str", "structural", "beam",
                         "frame", "slab", "found", "footing", "rc", "rebar",
                         "s-", "s_", "s1", "s2", "s3"}
_COLUMN_LAYER_KW = {"column", "col", "pillar"}
_WALL_LAYER_KW = {"wall", "wl", "partition", "ext", "int", "arch", "a-",
                   "a_", "bldg", "build", "mur", "paroi"}
_GRID_LAYER_KW = {"grid", "grd", "axis", "ax", "ref", "centreline", "centerline"}
_HATCH_LAYER_KW = {"hatch", "fill", "pattern", "insulation", "ins", "poche"}
_DIMENSION_LAYER_KW = {"dim", "anno", "annotation", "text", "note", "label"}
_ELECTRICAL_LAYER_KW = {"elec", "electrical", "power", "lighting", "socket",
                          "circuit", "nfe", "e-", "e_"}
_PLUMBING_LAYER_KW = {"plumb", "plbg", "drainage", "water", "mep", "hvac",
                        "mechanical", "m-", "m_", "p-", "p_"}

_COLUMN_BLOCK_KW = {"col", "column", "pillar", "sqcol", "rcol"}
_DOOR_BLOCK_KW = {"door", "dor", "dr", "opening"}
_WINDOW_BLOCK_KW = {"window", "win", "wdw", "gl"}


# ---------------------------------------------------------------------------
# Data types
# ---------------------------------------------------------------------------

@dataclass
class Classification:
    semantic: str           # 'structural-wall' | 'partition' | 'grid-line' | 'hatch' |
                            # 'column' | 'beam' | 'door' | 'window' | 'dimension' |
                            # 'electrical' | 'plumbing' | 'text' | 'unknown'
    confidence: float       # 0–1
    evidence: list[str] = field(default_factory=list)


@dataclass
class ClassifiedEntity:
    entity: RawEntity
    classification: Classification


@dataclass
class ClassifiedSheet:
    name: str
    entities: list[ClassifiedEntity]
    summary: dict[str, int] = field(default_factory=dict)   # semantic → count
    warnings: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _layer_hits(layer: str, keywords: set[str]) -> list[str]:
    ln = layer.lower()
    return [kw for kw in keywords if kw in ln]


def _block_hits(name: str, keywords: set[str]) -> list[str]:
    nm = name.lower()
    return [kw for kw in keywords if kw in nm]


def _segment_length(g: dict) -> float:
    if "start" in g and "end" in g:
        s, e = g["start"], g["end"]
        return math.hypot(e[0] - s[0], e[1] - s[1])
    return 0.0


def _is_long_straight(g: dict, threshold: float = 5.0) -> bool:
    return _segment_length(g) > threshold


def _rect_signature(pts: list) -> bool:
    """True if pts form a rough rectangle (4 corners, right angles)."""
    if len(pts) != 4:
        return False
    for i in range(4):
        a, b, c = pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]
        v1 = (b[0] - a[0], b[1] - a[1])
        v2 = (c[0] - b[0], c[1] - b[1])
        dot = v1[0] * v2[0] + v1[1] * v2[1]
        mag1 = math.hypot(*v1) or 1
        mag2 = math.hypot(*v2) or 1
        if abs(dot / (mag1 * mag2)) > 0.2:   # not ⊥
            return False
    return True


# ---------------------------------------------------------------------------
# Main classifier
# ---------------------------------------------------------------------------

def classify_entity(ent: RawEntity) -> Classification:
    """
    Return a Classification for a single RawEntity.
    Evidence is a list of human-readable reasons.
    """
    t = ent.entity_type
    layer = ent.layer
    g = ent.geometry

    evidence: list[str] = []
    scores: dict[str, float] = {}

    def bump(semantic: str, amount: float, reason: str):
        scores[semantic] = scores.get(semantic, 0.0) + amount
        evidence.append(reason)

    # --- Layer-name matching ---
    if _layer_hits(layer, _COLUMN_LAYER_KW):
        bump("column", 0.6, f"layer '{layer}' matches column keywords")
    if _layer_hits(layer, _STRUCTURAL_LAYER_KW):
        bump("structural-wall", 0.4, f"layer '{layer}' matches structural keywords")
    if _layer_hits(layer, _WALL_LAYER_KW):
        bump("partition", 0.3, f"layer '{layer}' matches wall/partition keywords")
    if _layer_hits(layer, _GRID_LAYER_KW):
        bump("grid-line", 0.5, f"layer '{layer}' matches grid keywords")
    if _layer_hits(layer, _HATCH_LAYER_KW):
        bump("hatch", 0.5, f"layer '{layer}' matches hatch keywords")
    if _layer_hits(layer, _DIMENSION_LAYER_KW):
        bump("dimension", 0.4, f"layer '{layer}' matches annotation keywords")
    if _layer_hits(layer, _ELECTRICAL_LAYER_KW):
        bump("electrical", 0.5, f"layer '{layer}' matches electrical keywords")
    if _layer_hits(layer, _PLUMBING_LAYER_KW):
        bump("plumbing", 0.4, f"layer '{layer}' matches MEP keywords")

    # --- Entity-type specific rules ---
    if t == "LINE":
        L = _segment_length(g)
        if L > 10:
            bump("grid-line", 0.3, f"long LINE ({L:.1f} units) → grid candidate")
        elif L > 2:
            bump("structural-wall", 0.1, "medium LINE → wall candidate")

    elif t in ("LWPOLYLINE", "POLYLINE"):
        pts = g.get("points", [])
        closed = g.get("closed", False)
        if closed and _rect_signature(pts):
            bump("column", 0.5, "closed rectangular polyline → column candidate")
        elif closed:
            bump("structural-wall", 0.2, "closed polyline → room boundary candidate")

    elif t == "CIRCLE":
        r = g.get("radius", 0)
        if 0 < r <= 500:
            bump("column", 0.3, f"circle (r={r:.2f}) → round column candidate")

    elif t == "INSERT":
        name = g.get("name", "")
        if _block_hits(name, _COLUMN_BLOCK_KW):
            bump("column", 0.6, f"block '{name}' matches column keywords")
        if _block_hits(name, _DOOR_BLOCK_KW):
            bump("door", 0.7, f"block '{name}' matches door keywords")
        if _block_hits(name, _WINDOW_BLOCK_KW):
            bump("window", 0.6, f"block '{name}' matches window keywords")

    elif t in ("TEXT", "MTEXT"):
        bump("text", 0.8, "text entity")
        # check if it looks like a dimension value
        txt = g.get("text", "")
        if re.match(r"^\d+(\.\d+)?\s*(mm|m|cm|ft|in)?$", txt.strip(), re.IGNORECASE):
            bump("dimension", 0.3, f"text '{txt}' looks like a measurement")

    elif t == "DIMENSION":
        bump("dimension", 0.9, "DIMENSION entity type")

    elif t == "PDF_PATH":
        bump("structural-wall", 0.1, "PDF vector path")

    # --- Pick winner ---
    if not scores:
        return Classification("unknown", 0.0, evidence)

    best = max(scores, key=lambda k: scores[k])
    total = sum(scores.values()) or 1.0
    confidence = min(scores[best] / total, 1.0)

    # Disambiguation: if structural-wall and partition both present, pick higher
    if "structural-wall" in scores and "partition" in scores:
        if scores["structural-wall"] >= scores["partition"]:
            best = "structural-wall"
        else:
            best = "partition"

    return Classification(best, round(confidence, 3), evidence)


def classify_sheet(sheet: RawSheet) -> ClassifiedSheet:
    classified: list[ClassifiedEntity] = []
    summary: dict[str, int] = {}
    for ent in sheet.entities:
        c = classify_entity(ent)
        classified.append(ClassifiedEntity(ent, c))
        summary[c.semantic] = summary.get(c.semantic, 0) + 1
    warnings: list[str] = []
    if summary.get("unknown", 0) > len(sheet.entities) * 0.5:
        warnings.append("More than 50 % of entities are unclassified — "
                        "layer naming may be non-standard.")
    return ClassifiedSheet(sheet.name, classified, summary, warnings)

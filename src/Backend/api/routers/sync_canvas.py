"""POST /api/bim/sync-canvas: apply a MLightCAD entity delta to the canonical model.

Pipeline per request (single storey):
  1. apply the delta to the canonical model's storey
  2. re-run element_linker for that storey
  3. regenerate IFC for that storey only
  4. persist the canonical model, return affected views + BOM delta

Canonical storey shape used here:
    model["storeys"][storey_id]["elements"][entity_id] =
        {"id", "type", "layer", "geometry", "properties", "source": "canvas"}
Geometry is in metres (see CanvasEntity docs in useBIMAuthor.ts).

Only `_default_services` touches the real cad_ifc modules; adjust its four
adapters if your function names differ.
"""
from __future__ import annotations

import copy
import math
import threading
from dataclasses import dataclass
from typing import Any, Callable, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/api/bim", tags=["bim"])

# canvas / MLightCAD type string -> canonical element type
CANVAS_TYPE_MAP: dict[str, str] = {
    "wall": "wall",
    "opening_door": "door",
    "door": "door",
    "opening_window": "window",
    "window": "window",
    "column": "column",
    "beam": "beam",
    "slab": "slab",
    "room": "room",
    "dimension": "dimension",
    "text": "text",
}
ANNOTATION_TYPES = {"dimension", "text"}  # stored, but not linked and not in the BOM


# ----------------------------------------------------------------- schemas
class CanvasEntity(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    type: str
    layer: str | None = None
    geometry: dict[str, Any] = Field(default_factory=dict)
    properties: dict[str, Any] = Field(default_factory=dict)


class EntityDelta(BaseModel):
    op: Literal["add", "modify", "delete"]
    entity: CanvasEntity


class SyncCanvasRequest(BaseModel):
    project_id: str
    storey_id: str
    entities_delta: list[EntityDelta] = Field(min_length=1)


class SyncCanvasResponse(BaseModel):
    updated_views: list[str]
    bom_delta: dict[str, dict[str, float]]
    ignored_entity_ids: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------- services
@dataclass
class SyncServices:
    load_model: Callable[[str], dict]
    save_model: Callable[[str, dict], None]
    link_storey: Callable[[dict, str], None]
    regenerate_storey_ifc: Callable[[str, dict, str], list[str]]  # -> updated view ids


def _default_services() -> SyncServices:
    from cad_ifc import canonical, element_linker, ifc_generator  # lazy: keeps tests free of IFC deps

    return SyncServices(
        load_model=canonical.load_model,
        save_model=canonical.save_model,
        link_storey=element_linker.link_storey,
        regenerate_storey_ifc=ifc_generator.regenerate_storey,
    )


def get_services() -> SyncServices:
    return _default_services()


_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _project_lock(project_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(project_id, threading.Lock())


# ------------------------------------------------------------------ domain
def _polygon_area(vertices: list[list[float]]) -> float:
    if len(vertices) < 3:
        return 0.0
    s = 0.0
    for (x1, y1), (x2, y2) in zip(vertices, vertices[1:] + vertices[:1]):
        s += x1 * y2 - x2 * y1
    return abs(s) / 2.0


def _measure(el: dict) -> tuple[float, float]:
    """(length_m, area_m2) for one canonical element."""
    g = el.get("geometry") or {}
    length = float(g.get("length") or 0.0)
    area = float(g.get("area") or 0.0)
    if not length and g.get("start") and g.get("end"):
        (x1, y1), (x2, y2) = g["start"], g["end"]
        length = math.hypot(x2 - x1, y2 - y1)
    if not area and g.get("vertices"):
        area = _polygon_area(g["vertices"])
    return length, area


def _snapshot(storey: dict) -> dict[str, dict[str, float]]:
    out: dict[str, dict[str, float]] = {}
    for el in storey.get("elements", {}).values():
        if el["type"] in ANNOTATION_TYPES:
            continue
        length, area = _measure(el)
        row = out.setdefault(el["type"], {"count": 0.0, "length_m": 0.0, "area_m2": 0.0})
        row["count"] += 1
        row["length_m"] += length
        row["area_m2"] += area
    return out


def _bom_delta(before: dict, after: dict) -> dict[str, dict[str, float]]:
    delta: dict[str, dict[str, float]] = {}
    for t in set(before) | set(after):
        b = before.get(t, {})
        a = after.get(t, {})
        row = {k: round(a.get(k, 0.0) - b.get(k, 0.0), 6) for k in ("count", "length_m", "area_m2")}
        row = {k: v for k, v in row.items() if v != 0}
        if row:
            delta[t] = row
    return delta


def apply_delta_to_storey(storey: dict, deltas: list[EntityDelta]) -> list[str]:
    """Mutates `storey`. Returns ids of ignored entities (unknown type)."""
    elements: dict[str, dict] = storey.setdefault("elements", {})
    ignored: list[str] = []
    for d in deltas:
        e = d.entity
        if d.op == "delete":
            elements.pop(e.id, None)
            continue
        canonical_type = CANVAS_TYPE_MAP.get(e.type.lower())
        if canonical_type is None:
            ignored.append(e.id)
            continue
        # add and modify are both upserts so a missed add can't wedge live sync
        elements[e.id] = {
            "id": e.id,
            "type": canonical_type,
            "layer": e.layer,
            "geometry": e.geometry,
            "properties": e.properties,
            "source": "canvas",
        }
    return ignored


# ------------------------------------------------------------------- route
@router.post("/sync-canvas", response_model=SyncCanvasResponse)
def sync_canvas(req: SyncCanvasRequest, svc: SyncServices = Depends(get_services)) -> SyncCanvasResponse:
    with _project_lock(req.project_id):
        try:
            model = svc.load_model(req.project_id)
        except KeyError:
            raise HTTPException(status_code=404, detail=f"project '{req.project_id}' not found")

        storey = model.setdefault("storeys", {}).setdefault(req.storey_id, {"elements": {}})
        original = copy.deepcopy(storey)
        before = _snapshot(storey)

        try:
            ignored = apply_delta_to_storey(storey, req.entities_delta)
            svc.link_storey(model, req.storey_id)
            views = svc.regenerate_storey_ifc(req.project_id, model, req.storey_id)
        except Exception as exc:  # restore so canonical model and IFC stay consistent
            model["storeys"][req.storey_id] = original
            raise HTTPException(status_code=502, detail=f"BIM regeneration failed: {exc}") from exc

        svc.save_model(req.project_id, model)
        return SyncCanvasResponse(
            updated_views=list(views),
            bom_delta=_bom_delta(before, _snapshot(model["storeys"][req.storey_id])),
            ignored_entity_ids=ignored,
        )

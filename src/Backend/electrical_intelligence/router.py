"""
FastAPI router for deterministic Electrical Intelligence.
Adapts NFE Electrical Toolkit placement & rule concepts (Apache-2.0)
without Claude/MCP dependencies.
Mounted at /api/electrical/ in src/Backend/main.py.
"""
from __future__ import annotations

import math
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from drawing_intelligence.ingestion import ingest_drawing
from drawing_intelligence.router import _find_file
from drawing_intelligence.spatial import interpret_spatial

router = APIRouter(prefix="/api/electrical", tags=["electrical-intelligence"])


class RoomInput(BaseModel):
    id: str
    label: str = ""
    area: float = 0.0
    centroid: list[float] = Field(default_factory=lambda: [0.0, 0.0])
    boundary: list[list[float]] = Field(default_factory=list)


class PlaceDevicesRequest(BaseModel):
    file_id: str | None = None
    rooms: list[RoomInput] = Field(default_factory=list)
    rule_set_id: str = "bs7671-residential"
    socket_spacing_m: float = 3.5
    max_circuit_load_va: float = 3200.0


def _room_type_from_label(label: str) -> str:
    low = (label or "").lower()
    if any(k in low for k in ("bath", "wc", "toilet", "shower")):
        return "wet"
    if any(k in low for k in ("kitchen", "kit", "utility")):
        return "kitchen"
    if any(k in low for k in ("bed", "master")):
        return "bedroom"
    if any(k in low for k in ("corridor", "hall", "lobby", "stair")):
        return "circulation"
    return "living"


def _place_devices_for_rooms(
    rooms: list[dict[str, Any]],
    socket_spacing_m: float,
    max_circuit_load_va: float,
) -> dict[str, Any]:
    devices: list[dict[str, Any]] = []
    circuits: list[dict[str, Any]] = []
    warnings: list[str] = []

    circuit_idx = 1
    current_circuit_devices: list[str] = []
    current_load_va = 0.0

    def flush_circuit(kind: str):
        nonlocal circuit_idx, current_circuit_devices, current_load_va
        if not current_circuit_devices:
            return
        circuits.append({
            "id": f"CKT-{circuit_idx:02d}",
            "kind": kind,
            "device_ids": list(current_circuit_devices),
            "estimated_load_va": round(current_load_va, 1),
            "breaker_a": 20 if kind == "power" else 10,
        })
        circuit_idx += 1
        current_circuit_devices = []
        current_load_va = 0.0

    for room in rooms:
        rid = room["id"]
        label = room.get("label") or rid
        rtype = _room_type_from_label(label)
        cx, cy = room.get("centroid", [0.0, 0.0])[:2]
        area = float(room.get("area") or 0.0)
        boundary = room.get("boundary") or []

        # 1. Ceiling light point at centroid (BS 7671 / IEC 60364)
        light_id = f"LT-{rid}"
        devices.append({
            "id": light_id,
            "kind": "ip44_luminaire" if rtype == "wet" else "ceiling_luminaire",
            "room_id": rid,
            "room_label": label,
            "position": [round(cx, 3), round(cy, 3)],
            "load_va": 100.0,
            "rule": "centroid-luminaire",
        })

        # 2. Switch near first boundary vertex (door-side proxy)
        sw_pos = boundary[0][:2] if boundary else [cx - 0.5, cy - 0.5]
        devices.append({
            "id": f"SW-{rid}",
            "kind": "pull_cord_switch" if rtype == "wet" else "wall_switch_1gang",
            "room_id": rid,
            "room_label": label,
            "position": [round(sw_pos[0], 3), round(sw_pos[1], 3)],
            "load_va": 0.0,
            "rule": "entry-switch",
        })

        # 3. Socket outlets along perimeter (skip wet rooms except shaver)
        if rtype == "wet":
            warnings.append(f"Room '{label}' ({rid}) classified as wet zone — standard sockets omitted.")
            continue

        if len(boundary) >= 3:
            perim_pts = boundary + [boundary[0]]
            for i in range(len(boundary)):
                p1, p2 = perim_pts[i], perim_pts[i + 1]
                edge_len = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
                if edge_len < 1.2:
                    continue
                n_sockets = max(1, int(edge_len // max(socket_spacing_m, 1.5)))
                for k in range(1, n_sockets + 1):
                    t = k / (n_sockets + 1)
                    sx = p1[0] + t * (p2[0] - p1[0])
                    sy = p1[1] + t * (p2[1] - p1[1])
                    sock_id = f"SK-{rid}-{i}-{k}"
                    load = 300.0 if rtype != "kitchen" else 500.0
                    devices.append({
                        "id": sock_id,
                        "kind": "twin_socket_13a",
                        "room_id": rid,
                        "room_label": label,
                        "position": [round(sx, 3), round(sy, 3)],
                        "load_va": load,
                        "rule": f"perimeter-spacing-{socket_spacing_m}m",
                    })
                    if current_load_va + load > max_circuit_load_va:
                        flush_circuit("power")
                    current_circuit_devices.append(sock_id)
                    current_load_va += load
        elif area > 0:
            sock_id = f"SK-{rid}-0"
            devices.append({
                "id": sock_id,
                "kind": "twin_socket_13a",
                "room_id": rid,
                "room_label": label,
                "position": [round(cx + 0.5, 3), round(cy, 3)],
                "load_va": 300.0,
                "rule": "fallback-single-socket",
            })
            current_circuit_devices.append(sock_id)
            current_load_va += 300.0

    flush_circuit("power")

    # Group all lights into lighting circuits (max 1000 VA per 10A circuit)
    light_ids = [d["id"] for d in devices if "luminaire" in d["kind"]]
    for i in range(0, len(light_ids), 10):
        chunk = light_ids[i:i + 10]
        circuits.append({
            "id": f"CKT-{circuit_idx:02d}",
            "kind": "lighting",
            "device_ids": chunk,
            "estimated_load_va": round(len(chunk) * 100.0, 1),
            "breaker_a": 10,
        })
        circuit_idx += 1

    return {
        "devices": devices,
        "circuits": circuits,
        "summary": {
            "room_count": len(rooms),
            "device_count": len(devices),
            "circuit_count": len(circuits),
            "total_connected_va": round(sum(d["load_va"] for d in devices), 1),
        },
        "warnings": warnings,
    }


@router.post("/place-devices")
async def place_devices(req: PlaceDevicesRequest) -> dict[str, Any]:
    """
    Deterministic BS 7671 / IEC 60364 device placement from either a
    previously uploaded drawing (`file_id`) or explicit room polygons.
    """
    rooms_data: list[dict[str, Any]] = []
    if req.file_id:
        path = _find_file(req.file_id)
        doc = ingest_drawing(path)
        spatial_doc = interpret_spatial(doc)
        rooms_data = [
            {
                "id": r.id,
                "label": r.label,
                "area": r.area,
                "centroid": list(r.centroid),
                "boundary": [list(p) for p in r.boundary],
            }
            for r in spatial_doc.rooms
        ]
    elif req.rooms:
        rooms_data = [r.model_dump() for r in req.rooms]
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either 'file_id' or a non-empty 'rooms' list.",
        )

    result = _place_devices_for_rooms(
        rooms_data,
        socket_spacing_m=req.socket_spacing_m,
        max_circuit_load_va=req.max_circuit_load_va,
    )
    result["rule_set_id"] = req.rule_set_id
    return result

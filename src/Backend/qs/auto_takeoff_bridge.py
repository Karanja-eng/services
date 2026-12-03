"""Bridge between Fundi Pulse cad_intelligence results and existing QS takeoff calculators."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from cad_intelligence.classifiers.storey_detector import StoreyStack
from cad_intelligence.contracts.drawing_contract import FundiPulseResult, StructuralModel
from cad_intelligence.spatial.aperture_detector import Aperture, ApertureType
from cad_intelligence.spatial.room_classifier import Room


class SuperstructurePayload(BaseModel):
    ground_area_m2: float = 0.0
    upper_area_m2: float = 0.0
    roof_area_m2: float = 0.0
    storey_count: int = 1
    storeys: list[dict[str, Any]] = Field(default_factory=list)


class FinishesPayload(BaseModel):
    rooms: list[dict[str, Any]] = Field(default_factory=list)
    total_floor_area_m2: float = 0.0
    total_wall_area_m2: float = 0.0


class DoorsWindowsPayload(BaseModel):
    doors_by_type: dict[str, int] = Field(default_factory=dict)
    windows_by_type: dict[str, int] = Field(default_factory=dict)
    total_doors: int = 0
    total_windows: int = 0


class RCPayload(BaseModel):
    beams_count: int = 0
    columns_count: int = 0
    slabs_count: int = 0
    beam_concrete_m3: float = 0.0
    column_concrete_m3: float = 0.0
    slab_concrete_m3: float = 0.0


class BridgeEntry(BaseModel):
    calculator: str
    payload: dict[str, Any]
    status: str = "ready"


class BridgeResult(BaseModel):
    entries: list[BridgeEntry] = Field(default_factory=list)


def _classify_storey_level(label: str) -> str:
    low = label.strip().lower()
    if any(tok in low for tok in ("roof", "rf", "attic")):
        return "roof"
    if low in ("g", "0", "00", "gf", "ground") or "ground" in low:
        return "ground"
    return "upper"


class AutoTakeoffBridge:
    """Transforms FundiPulseResult spatial/structural data into QS calculator payloads."""

    def __init__(self, default_storey_height_m: float = 3.0) -> None:
        self.default_storey_height_m = default_storey_height_m

    def bridge_to_superstructure(
        self,
        rooms: list[Room],
        storeys: StoreyStack | None,
    ) -> SuperstructurePayload:
        storey_labels: dict[str, str] = {}
        if storeys is not None:
            for st in storeys.storeys:
                storey_labels[st.id] = st.label

        area_by_storey: dict[str, float] = {}
        for r in rooms:
            sid = r.storey_id or "G"
            area_by_storey[sid] = area_by_storey.get(sid, 0.0) + float(r.area_m2)

        ground_area = 0.0
        upper_area = 0.0
        roof_area = 0.0
        storey_rows: list[dict[str, Any]] = []

        for sid, area in area_by_storey.items():
            label = storey_labels.get(sid, sid)
            kind = _classify_storey_level(label)
            if kind == "ground":
                ground_area += area
            elif kind == "roof":
                roof_area += area
            else:
                upper_area += area
            storey_rows.append({"storey_id": sid, "label": label, "classification": kind, "area_m2": round(area, 2)})

        if roof_area == 0.0 and ground_area > 0.0:
            roof_area = round(ground_area * 1.15, 2)

        return SuperstructurePayload(
            ground_area_m2=round(ground_area, 2),
            upper_area_m2=round(upper_area, 2),
            roof_area_m2=round(roof_area, 2),
            storey_count=max(1, len(area_by_storey)),
            storeys=storey_rows,
        )

    def bridge_to_internal_finishes(
        self,
        rooms: list[Room],
        apertures: list[Aperture],
    ) -> FinishesPayload:
        aperture_area_by_room: dict[str, float] = {}
        for ap in apertures:
            w_m = float(ap.width_mm) / 1000.0
            h_m = float(ap.height_mm) / 1000.0 if ap.height_mm else 2.1
            area_m2 = w_m * h_m
            if ap.host_room_id:
                aperture_area_by_room[ap.host_room_id] = aperture_area_by_room.get(ap.host_room_id, 0.0) + area_m2

        room_rows: list[dict[str, Any]] = []
        total_floor = 0.0
        total_wall = 0.0
        for r in rooms:
            gross_wall = float(r.perimeter_m) * self.default_storey_height_m
            deduct = aperture_area_by_room.get(r.id, 0.0)
            net_wall = max(0.0, gross_wall - deduct)
            floor_a = float(r.area_m2)
            total_floor += floor_a
            total_wall += net_wall
            room_rows.append(
                {
                    "room_id": r.id,
                    "room_type": r.room_type.value if hasattr(r.room_type, "value") else str(r.room_type),
                    "floor_area": round(floor_a, 2),
                    "wall_area": round(net_wall, 2),
                }
            )

        return FinishesPayload(
            rooms=room_rows,
            total_floor_area_m2=round(total_floor, 2),
            total_wall_area_m2=round(total_wall, 2),
        )

    def bridge_to_doors_windows(self, apertures: list[Aperture]) -> DoorsWindowsPayload:
        doors_by_type: dict[str, int] = {}
        windows_by_type: dict[str, int] = {}
        total_doors = 0
        total_windows = 0

        for ap in apertures:
            atype = ap.aperture_type.value if hasattr(ap.aperture_type, "value") else str(ap.aperture_type)
            key = f"{int(round(ap.width_mm))}mm"
            if atype == ApertureType.DOOR.value or "DOOR" in atype.upper():
                doors_by_type[key] = doors_by_type.get(key, 0) + 1
                total_doors += 1
            elif atype == ApertureType.WINDOW.value or "WINDOW" in atype.upper():
                windows_by_type[key] = windows_by_type.get(key, 0) + 1
                total_windows += 1

        return DoorsWindowsPayload(
            doors_by_type=doors_by_type,
            windows_by_type=windows_by_type,
            total_doors=total_doors,
            total_windows=total_windows,
        )

    def bridge_to_rc_superstructure(self, structural_model: StructuralModel) -> RCPayload:
        beams = [e for e in structural_model.elements if str(e.get("element_type", "")).lower() == "beam"]
        cols = [e for e in structural_model.elements if str(e.get("element_type", "")).lower() == "column"]
        slabs = [e for e in structural_model.elements if str(e.get("element_type", "")).lower() == "slab"]

        beam_vol = round(len(beams) * 0.3 * 0.6 * 4.5, 3)
        col_vol = round(len(cols) * 0.3 * 0.3 * self.default_storey_height_m, 3)
        slab_vol = round(len(slabs) * 15.0 * 0.15, 3)

        return RCPayload(
            beams_count=len(beams),
            columns_count=len(cols),
            slabs_count=len(slabs),
            beam_concrete_m3=beam_vol,
            column_concrete_m3=col_vol,
            slab_concrete_m3=slab_vol,
        )

    def run_all_bridges(self, result: FundiPulseResult) -> BridgeResult:
        sup = self.bridge_to_superstructure(result.rooms, result.storey_stack)
        fin = self.bridge_to_internal_finishes(result.rooms, result.apertures)
        dw = self.bridge_to_doors_windows(result.apertures)
        rc = self.bridge_to_rc_superstructure(result.structural_model)

        entries = [
            BridgeEntry(calculator="superstructure", payload=sup.model_dump(), status="ready"),
            BridgeEntry(calculator="internal_finishes", payload=fin.model_dump(), status="ready"),
            BridgeEntry(calculator="doors_windows", payload=dw.model_dump(), status="ready"),
            BridgeEntry(calculator="rc_superstructure", payload=rc.model_dump(), status="ready"),
        ]
        return BridgeResult(entries=entries)

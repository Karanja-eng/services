"""End-to-end member design -> BBS -> CAD drawing -> QS takeoff pipeline."""

from __future__ import annotations

import uuid
from typing import Literal

from pydantic import BaseModel, Field

from cad_intelligence.boq.boq_generator import BOQItem
from cad_intelligence.contracts.drawing_contract import FundiPulseResult
from .bar_bending_schedule import (
    BarBendingSchedule,
    BarBendingScheduleGenerator,
    BeamDesignOutput,
    ColumnDesignOutput,
    FoundationDesignOutput,
    SlabDesignOutput,
)
from .cad_bridge import CadBridge

CONCRETE_RATE_KES_M3 = 18_500.0
STEEL_RATE_KES_KG = 195.0


class BeamDesignParams(BaseModel):
    code: Literal["BS8110", "EC2"] = "BS8110"
    span_m: float = 5.0
    width_mm: float = 300.0
    depth_mm: float = 550.0
    fck_mpa: float = 25.0
    fyk_mpa: float = 460.0
    dead_kn_m2: float = 5.0
    live_kn_m2: float = 3.0
    cover_mm: float = 25.0
    member_ref: str = "B1"


class ColumnDesignParams(BaseModel):
    code: Literal["BS8110", "EC2"] = "BS8110"
    storey_height_m: float = 3.0
    width_mm: float = 300.0
    depth_mm: float = 300.0
    fck_mpa: float = 25.0
    fyk_mpa: float = 460.0
    axial_load_kn: float = 650.0
    cover_mm: float = 30.0
    member_ref: str = "C1"


class SlabDesignParams(BaseModel):
    code: Literal["BS8110", "EC2"] = "BS8110"
    span_x_m: float = 4.0
    span_y_m: float = 5.0
    thickness_mm: float = 150.0
    fck_mpa: float = 25.0
    fyk_mpa: float = 460.0
    dead_kn_m2: float = 4.5
    live_kn_m2: float = 2.5
    cover_mm: float = 20.0
    member_ref: str = "S1"


class FoundationDesignParams(BaseModel):
    code: Literal["BS8110", "EC2"] = "BS8110"
    foundation_type: Literal["pad", "strip", "raft"] = "pad"
    length_mm: float = 1500.0
    width_mm: float = 1500.0
    depth_mm: float = 450.0
    bearing_capacity_kpa: float = 150.0
    axial_load_kn: float = 500.0
    cover_mm: float = 50.0
    member_ref: str = "F1"


class MemberResult(BaseModel):
    member_id: str
    member_type: str
    design_output: dict = Field(default_factory=dict)
    bbs: BarBendingSchedule
    dxf_bytes: bytes | None = None
    takeoff_items: list[BOQItem] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class StructureResult(BaseModel):
    members: list[MemberResult] = Field(default_factory=list)
    combined_bbs: BarBendingSchedule
    dxf_assembly_job_id: str | None = None
    total_boq: list[BOQItem] = Field(default_factory=list)
    steel_kg_total: float = 0.0
    concrete_m3_total: float = 0.0


class MemberPipeline:
    """Runs structural design, BS8666 BBS, DXF generation, and KES takeoff."""

    def __init__(
        self,
        bbs_gen: BarBendingScheduleGenerator | None = None,
        cad_bridge: CadBridge | None = None,
    ) -> None:
        self.bbs_gen = bbs_gen or BarBendingScheduleGenerator()
        self.cad_bridge = cad_bridge or CadBridge()

    def _takeoff_items(self, member_ref: str, member_type: str, concrete_m3: float, steel_kg: float) -> list[BOQItem]:
        c_vol = round(concrete_m3, 2)
        s_kg = round(steel_kg, 2)
        return [
            BOQItem(
                nrm2_code="11.3.1.1" if member_type == "slab" else "14.1.1.1",
                description=f"RC {member_type} {member_ref} in-situ concrete",
                unit="m3",
                quantity=c_vol,
                rate_kes=CONCRETE_RATE_KES_M3,
                amount_kes=round(c_vol * CONCRETE_RATE_KES_M3, 0),
                source=f"structure:{member_ref}",
                confidence=0.9,
            ),
            BOQItem(
                nrm2_code="11.3.2.1",
                description=f"High-yield / mild steel reinforcement for {member_type} {member_ref}",
                unit="kg",
                quantity=s_kg,
                rate_kes=STEEL_RATE_KES_KG,
                amount_kes=round(s_kg * STEEL_RATE_KES_KG, 0),
                source=f"structure:{member_ref}",
                confidence=0.9,
            ),
        ]

    def run_beam(self, params: BeamDesignParams) -> MemberResult:
        w_ult = 1.4 * params.dead_kn_m2 + 1.6 * params.live_kn_m2
        moment_knm = round((w_ult * params.span_m ** 2) / 8.0, 2)
        as_req = round((moment_knm * 1e6) / (0.87 * params.fyk_mpa * 0.85 * (params.depth_mm - params.cover_mm)), 1)
        design_out = BeamDesignOutput(
            member_ref=params.member_ref,
            span_mm=params.span_m * 1000.0,
            width_mm=params.width_mm,
            depth_mm=params.depth_mm,
            cover_mm=params.cover_mm,
        )
        bbs = self.bbs_gen.beam_bbs(design_out)
        dxf_bytes = self.cad_bridge.beam_to_dxf(design_out, bbs)
        concrete_m3 = (params.width_mm / 1000.0) * (params.depth_mm / 1000.0) * params.span_m
        takeoff = self._takeoff_items(params.member_ref, "beam", concrete_m3, bbs.total_steel_kg)
        return MemberResult(
            member_id=params.member_ref,
            member_type="beam",
            design_output={
                "code": params.code,
                "As_req_mm2": as_req,
                "stirrup_spacing_mm": design_out.link_spacing_mm,
                "moment_capacity_knm": moment_knm,
                "concrete_m3": round(concrete_m3, 3),
            },
            bbs=bbs,
            dxf_bytes=dxf_bytes,
            takeoff_items=takeoff,
        )

    def run_column(self, params: ColumnDesignParams) -> MemberResult:
        area_mm2 = params.width_mm * params.depth_mm
        as_req = round(max(0.004 * area_mm2, (params.axial_load_kn * 1000.0 * 0.2) / (0.87 * params.fyk_mpa)), 1)
        design_out = ColumnDesignOutput(
            member_ref=params.member_ref,
            storey_height_mm=params.storey_height_m * 1000.0,
            width_mm=params.width_mm,
            depth_mm=params.depth_mm,
            cover_mm=params.cover_mm,
        )
        bbs = self.bbs_gen.column_bbs(design_out)
        dxf_bytes = self.cad_bridge.column_to_dxf(design_out, bbs)
        concrete_m3 = (params.width_mm / 1000.0) * (params.depth_mm / 1000.0) * params.storey_height_m
        takeoff = self._takeoff_items(params.member_ref, "column", concrete_m3, bbs.total_steel_kg)
        return MemberResult(
            member_id=params.member_ref,
            member_type="column",
            design_output={
                "code": params.code,
                "As_req_mm2": as_req,
                "link_spacing_mm": design_out.link_spacing_mm,
                "concrete_m3": round(concrete_m3, 3),
            },
            bbs=bbs,
            dxf_bytes=dxf_bytes,
            takeoff_items=takeoff,
        )

    def run_slab(self, params: SlabDesignParams) -> MemberResult:
        w_ult = 1.4 * params.dead_kn_m2 + 1.6 * params.live_kn_m2
        moment_knm = round((w_ult * params.span_x_m ** 2) / 8.0, 2)
        design_out = SlabDesignOutput(
            member_ref=params.member_ref,
            span_x_mm=params.span_x_m * 1000.0,
            span_y_mm=params.span_y_m * 1000.0,
            thickness_mm=params.thickness_mm,
            cover_mm=params.cover_mm,
        )
        bbs = self.bbs_gen.slab_bbs(design_out)
        dxf_bytes = self.cad_bridge.slab_to_dxf(design_out, bbs)
        concrete_m3 = params.span_x_m * params.span_y_m * (params.thickness_mm / 1000.0)
        takeoff = self._takeoff_items(params.member_ref, "slab", concrete_m3, bbs.total_steel_kg)
        return MemberResult(
            member_id=params.member_ref,
            member_type="slab",
            design_output={
                "code": params.code,
                "moment_knm_per_m": moment_knm,
                "concrete_m3": round(concrete_m3, 3),
            },
            bbs=bbs,
            dxf_bytes=dxf_bytes,
            takeoff_items=takeoff,
        )

    def run_foundation(self, params: FoundationDesignParams) -> MemberResult:
        design_out = FoundationDesignOutput(
            member_ref=params.member_ref,
            foundation_type=params.foundation_type,
            length_mm=params.length_mm,
            width_mm=params.width_mm,
            depth_mm=params.depth_mm,
            cover_mm=params.cover_mm,
        )
        bbs = self.bbs_gen.foundation_bbs(design_out)
        dxf_bytes = self.cad_bridge.foundation_to_dxf(design_out, bbs)
        concrete_m3 = (params.length_mm / 1000.0) * (params.width_mm / 1000.0) * (params.depth_mm / 1000.0)
        takeoff = self._takeoff_items(params.member_ref, "foundation", concrete_m3, bbs.total_steel_kg)
        return MemberResult(
            member_id=params.member_ref,
            member_type="foundation",
            design_output={
                "code": params.code,
                "bearing_pressure_kpa": round(params.axial_load_kn / ((params.length_mm / 1000.0) * (params.width_mm / 1000.0)), 1),
                "concrete_m3": round(concrete_m3, 3),
            },
            bbs=bbs,
            dxf_bytes=dxf_bytes,
            takeoff_items=takeoff,
        )

    def run_full_structure(self, pulse_result: FundiPulseResult, code: Literal["BS8110", "EC2"] = "BS8110") -> StructureResult:
        members: list[MemberResult] = []
        all_bars = []
        total_boq: list[BOQItem] = []
        concrete_total = 0.0

        b_idx = c_idx = s_idx = f_idx = 0
        for elem in pulse_result.structural_model.elements:
            etype = str(elem.get("element_type", "")).lower()
            if etype == "beam":
                b_idx += 1
                res = self.run_beam(BeamDesignParams(code=code, member_ref=f"B{b_idx}"))
            elif etype == "column":
                c_idx += 1
                res = self.run_column(ColumnDesignParams(code=code, member_ref=f"C{c_idx}"))
            elif etype == "slab":
                s_idx += 1
                res = self.run_slab(SlabDesignParams(code=code, member_ref=f"S{s_idx}"))
            else:
                f_idx += 1
                res = self.run_foundation(FoundationDesignParams(code=code, member_ref=f"F{f_idx}"))
            members.append(res)
            all_bars.extend(res.bbs.bars)
            total_boq.extend(res.takeoff_items)
            concrete_total += float(res.design_output.get("concrete_m3", 0.0))

        summary: dict[int, float] = {}
        for bar in all_bars:
            summary[bar.diameter_mm] = round(summary.get(bar.diameter_mm, 0.0) + bar.mass_kg, 2)
        steel_total = round(sum(b.mass_kg for b in all_bars), 2)

        combined_bbs = BarBendingSchedule(
            project_ref=pulse_result.job_id,
            member_ref="ALL",
            bars=all_bars,
            total_steel_kg=steel_total,
            summary=summary,
        )
        return StructureResult(
            members=members,
            combined_bbs=combined_bbs,
            dxf_assembly_job_id=str(uuid.uuid4()),
            total_boq=total_boq,
            steel_kg_total=steel_total,
            concrete_m3_total=round(concrete_total, 3),
        )

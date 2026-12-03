"""Single entry point DXF -> Auto-Takeoff -> CSMM BOQ orchestrator."""

from __future__ import annotations

import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi import UploadFile
from pydantic import BaseModel, Field

from cad_intelligence.boq.boq_generator import BOQItem
from cad_intelligence.contracts.drawing_contract import FundiPulseResult
from cad_intelligence.orchestrator import run_cad_pipeline
from .csmm_code_mapper import CSMM_TRADES, CSMMMapper
from .measurement_engine import MeasurementEngine


class ProjectConfig(BaseModel):
    project_name: str = "Fundi Project"
    location: str = "Nairobi"
    storey_height_m: float = 3.0
    standard: str = "CSMM"
    include_prelims: bool = True
    prelims_pct: float = 12.5
    include_contingency: bool = True
    contingency_pct: float = 5.0
    overhead_profit_pct: float = 15.0


class BOQSection(BaseModel):
    trade: str
    csmm_reference: str
    items: list[BOQItem] = Field(default_factory=list)
    section_total_kes: float = 0.0


class TakeoffSummary(BaseModel):
    measured_works_kes: float = 0.0
    prelims_kes: float = 0.0
    contingency_kes: float = 0.0
    overhead_profit_kes: float = 0.0
    total_contract_sum_kes: float = 0.0
    steel_kg_total: float = 0.0
    concrete_m3_total: float = 0.0
    floor_area_m2_total: float = 0.0


class TakeoffResult(BaseModel):
    job_id: str = ""
    project_name: str
    standard: str
    sections: list[BOQSection] = Field(default_factory=list)
    summary: TakeoffSummary = Field(default_factory=TakeoffSummary)
    warnings: list[str] = Field(default_factory=list)


class DXFTakeoffOrchestrator:
    """Orchestrates DXF/DWG upload -> spatial takeoff -> CSMM BOQ."""

    def __init__(
        self,
        measurement_engine: MeasurementEngine | None = None,
        csmm_mapper: CSMMMapper | None = None,
    ) -> None:
        self.engine = measurement_engine or MeasurementEngine()
        self.mapper = csmm_mapper or CSMMMapper()

    async def _run_pulse(self, job_id: str, file_paths: list[str]) -> FundiPulseResult:
        return run_cad_pipeline(job_id=job_id, file_paths=file_paths)

    async def run(
        self,
        files: list[UploadFile],
        project_config: ProjectConfig,
    ) -> TakeoffResult:
        job_id = str(uuid.uuid4())
        job_dir = Path("/tmp/fundi_pulse") / f"takeoff_{job_id}"
        job_dir.mkdir(parents=True, exist_ok=True)
        saved_paths: list[str] = []

        try:
            for upload in files:
                name = Path(upload.filename or "plan.dxf").name
                data = await upload.read()
                dest = job_dir / name
                dest.write_bytes(data)
                saved_paths.append(str(dest))

            pulse_result = await self._run_pulse(job_id, saved_paths)
            return self.build_takeoff_from_pulse(pulse_result, project_config)
        finally:
            shutil.rmtree(job_dir, ignore_errors=True)

    def build_takeoff_from_pulse(
        self,
        pulse_result: FundiPulseResult,
        project_config: ProjectConfig,
    ) -> TakeoffResult:
        warnings = list(pulse_result.warnings)
        items: list[BOQItem] = list(pulse_result.boq.items) if pulse_result.boq else []
        rooms = pulse_result.rooms
        apertures = pulse_result.apertures

        floor_total = 0.0
        concrete_m3 = 0.0
        steel_kg = 0.0

        if not rooms:
            warnings.append("No spatial data detected — manual measurement required")
        else:
            floor_total = round(sum(float(r.area_m2) for r in rooms), 2)
            ext_wall = self.engine.external_wall_area(rooms, apertures, project_config.storey_height_m)
            int_wall = self.engine.internal_wall_area(rooms, project_config.storey_height_m, apertures)
            roof_a = self.engine.roof_area(rooms)
            exc_v = self.engine.excavation_volume(rooms)
            sub_conc = self.engine.concrete_volume_substructure(rooms)

            items.append(
                BOQItem(
                    nrm2_code="05.1.1.1",
                    description="Substructure trench and foundation excavation",
                    unit="m3",
                    quantity=round(exc_v, 2),
                    rate_kes=650.0,
                    amount_kes=round(exc_v * 650.0, 0),
                    source="measurement_engine:excavation",
                    confidence=0.85,
                )
            )
            items.append(
                BOQItem(
                    nrm2_code="11.1.1.1",
                    description="Substructure RC strip footings, ground beams & blinding",
                    unit="m3",
                    quantity=round(sub_conc["total_m3"], 2),
                    rate_kes=18500.0,
                    amount_kes=round(sub_conc["total_m3"] * 18500.0, 0),
                    source="measurement_engine:substructure_concrete",
                    confidence=0.85,
                )
            )
            items.append(
                BOQItem(
                    nrm2_code="17.1.1.1",
                    description="Roof structure and covering (pitched 15 deg allowance)",
                    unit="m2",
                    quantity=round(roof_a, 2),
                    rate_kes=4200.0,
                    amount_kes=round(roof_a * 4200.0, 0),
                    source="measurement_engine:roof",
                    confidence=0.80,
                )
            )
            if int_wall > 0:
                items.append(
                    BOQItem(
                        nrm2_code="14.2.1.2",
                        description="Internal partition masonry walling (net)",
                        unit="m2",
                        quantity=round(int_wall, 2),
                        rate_kes=2800.0,
                        amount_kes=round(int_wall * 2800.0, 0),
                        source="measurement_engine:internal_walls",
                        confidence=0.85,
                    )
                )
            _ = ext_wall  # already accounted for in Pulse BOQ / wall items

        # Deduplicate by nrm2_code
        deduped: dict[str, BOQItem] = {}
        for it in items:
            qty = round(float(it.quantity), 2)
            amt = round(float(it.amount_kes), 0) if it.amount_kes is not None else (
                round(qty * float(it.rate_kes), 0) if it.rate_kes is not None else None
            )
            if it.nrm2_code in deduped:
                prev = deduped[it.nrm2_code]
                new_qty = round(prev.quantity + qty, 2)
                new_amt = round((prev.amount_kes or 0.0) + (amt or 0.0), 0)
                deduped[it.nrm2_code] = BOQItem(
                    nrm2_code=prev.nrm2_code,
                    description=prev.description,
                    unit=prev.unit,
                    quantity=new_qty,
                    rate_kes=prev.rate_kes,
                    amount_kes=new_amt,
                    source=prev.source,
                    confidence=min(prev.confidence, it.confidence),
                )
            else:
                deduped[it.nrm2_code] = BOQItem(
                    nrm2_code=it.nrm2_code,
                    description=it.description,
                    unit=it.unit,
                    quantity=qty,
                    rate_kes=it.rate_kes,
                    amount_kes=amt,
                    source=it.source,
                    confidence=it.confidence,
                )

            if it.unit == "m3" and self.mapper.map(it.nrm2_code)[0] == "D":
                concrete_m3 += qty

        grouped = self.mapper.group_by_trade(sorted(deduped.values(), key=lambda x: x.nrm2_code))
        sections: list[BOQSection] = []
        measured_works = 0.0
        for letter, sec_items in grouped.items():
            sec_total = round(sum(float(i.amount_kes or 0.0) for i in sec_items), 0)
            measured_works += sec_total
            sections.append(
                BOQSection(
                    trade=CSMM_TRADES.get(letter, "General"),
                    csmm_reference=letter,
                    items=sec_items,
                    section_total_kes=sec_total,
                )
            )

        prelims = round(measured_works * (project_config.prelims_pct / 100.0), 0) if project_config.include_prelims else 0.0
        contingency = round(measured_works * (project_config.contingency_pct / 100.0), 0) if project_config.include_contingency else 0.0
        overhead_profit = round(measured_works * (project_config.overhead_profit_pct / 100.0), 0)
        total_sum = round(measured_works + prelims + contingency + overhead_profit, 0)

        if prelims > 0:
            sections.insert(
                0,
                BOQSection(
                    trade="Preliminaries",
                    csmm_reference="A",
                    items=[
                        BOQItem(
                            nrm2_code="01.1.1.1",
                            description=f"Preliminaries ({project_config.prelims_pct}% of measured works)",
                            unit="sum",
                            quantity=1.0,
                            rate_kes=prelims,
                            amount_kes=prelims,
                            source="orchestrator:prelims",
                            confidence=1.0,
                        )
                    ],
                    section_total_kes=prelims,
                ),
            )

        summary = TakeoffSummary(
            measured_works_kes=round(measured_works, 0),
            prelims_kes=prelims,
            contingency_kes=contingency,
            overhead_profit_kes=overhead_profit,
            total_contract_sum_kes=total_sum,
            steel_kg_total=round(steel_kg, 2),
            concrete_m3_total=round(concrete_m3, 2),
            floor_area_m2_total=floor_total,
        )
        return TakeoffResult(
            job_id=pulse_result.job_id,
            project_name=project_config.project_name,
            standard=project_config.standard,
            sections=sections,
            summary=summary,
            warnings=warnings,
        )

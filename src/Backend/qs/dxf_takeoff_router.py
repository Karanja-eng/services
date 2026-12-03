"""FastAPI router for DXF auto-takeoff, BOQ PDF/CSV export, and KES rates management."""

from __future__ import annotations

import csv
import io
import json
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet

from cad_intelligence.boq.boq_generator import RATES_KES
from .dxf_takeoff_orchestrator import DXFTakeoffOrchestrator, ProjectConfig, TakeoffResult

router = APIRouter()

RATES_FILE = Path(__file__).resolve().parents[1] / "rates.json"
_TAKEOFF_JOBS: dict[str, TakeoffResult] = {}


def _load_rates() -> dict[str, float | None]:
    rates: dict[str, float | None] = dict(RATES_KES)
    if RATES_FILE.exists():
        try:
            saved = json.loads(RATES_FILE.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                rates.update(saved)
        except Exception:
            pass
    return rates


class RateUpdateItem(BaseModel):
    nrm2_code: str
    rate_kes: float


@router.post("/auto-takeoff")
async def auto_takeoff(
    files: list[UploadFile] = File(...),
    project_config: str = Form(default="{}"),
) -> Any:
    """Run DXF -> spatial takeoff -> CSMM BOQ."""
    try:
        cfg_data = json.loads(project_config) if project_config else {}
        cfg = ProjectConfig(**cfg_data)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid project_config: {exc}") from exc

    orchestrator = DXFTakeoffOrchestrator()
    t0 = time.perf_counter()
    result = await orchestrator.run(files, cfg)
    elapsed = time.perf_counter() - t0
    _TAKEOFF_JOBS[result.job_id] = result
    if elapsed > 5.0:
        return {"job_id": result.job_id, "status": "processing"}
    return result


@router.get("/auto-takeoff/{job_id}")
async def get_auto_takeoff(job_id: str) -> TakeoffResult:
    res = _TAKEOFF_JOBS.get(job_id)
    if res is None:
        raise HTTPException(status_code=404, detail=f"Takeoff job '{job_id}' not found")
    return res


@router.get("/auto-takeoff/{job_id}/pdf")
async def get_auto_takeoff_pdf(job_id: str) -> StreamingResponse:
    res = _TAKEOFF_JOBS.get(job_id)
    if res is None:
        raise HTTPException(status_code=404, detail=f"Takeoff job '{job_id}' not found")

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4)
    styles = getSampleStyleSheet()
    elements: list[Any] = [
        Paragraph(f"Bill of Quantities — {res.project_name} ({res.standard})", styles["Title"]),
        Spacer(1, 12),
    ]
    rows = [["Ref", "Description", "Unit", "Qty", "Rate (KES)", "Amount (KES)"]]
    for sec in res.sections:
        rows.append([sec.csmm_reference, sec.trade.upper(), "", "", "", f"{sec.section_total_kes:,.0f}"])
        for it in sec.items:
            rows.append([
                it.nrm2_code,
                it.description[:60],
                str(it.unit),
                f"{it.quantity:.2f}",
                f"{it.rate_kes:,.0f}" if it.rate_kes is not None else "-",
                f"{it.amount_kes:,.0f}" if it.amount_kes is not None else "-",
            ])
    rows.append(["", "TOTAL CONTRACT SUM (KES)", "", "", "", f"{res.summary.total_contract_sum_kes:,.0f}"])

    tbl = Table(rows, repeatRows=1)
    tbl.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f2937")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
            ("FONTSIZE", (0, 0), (-1, -1), 8),
        ])
    )
    elements.append(tbl)
    doc.build(elements)
    buf.seek(0)
    safe_name = res.project_name.replace(" ", "_")
    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=BOQ_{safe_name}.pdf"},
    )


@router.get("/auto-takeoff/{job_id}/csv")
async def get_auto_takeoff_csv(job_id: str) -> StreamingResponse:
    res = _TAKEOFF_JOBS.get(job_id)
    if res is None:
        raise HTTPException(status_code=404, detail=f"Takeoff job '{job_id}' not found")

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Ref", "Description", "Unit", "Qty", "Rate (KES)", "Amount (KES)"])
    for sec in res.sections:
        writer.writerow([sec.csmm_reference, sec.trade, "", "", "", f"{sec.section_total_kes:.0f}"])
        for it in sec.items:
            writer.writerow([
                it.nrm2_code,
                it.description,
                it.unit,
                f"{it.quantity:.2f}",
                f"{it.rate_kes:.0f}" if it.rate_kes is not None else "",
                f"{it.amount_kes:.0f}" if it.amount_kes is not None else "",
            ])
    writer.writerow(["", "TOTAL CONTRACT SUM (KES)", "", "", "", f"{res.summary.total_contract_sum_kes:.0f}"])
    output.seek(0)
    safe_name = res.project_name.replace(" ", "_")
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=BOQ_{safe_name}.csv"},
    )


@router.post("/rates/update")
async def update_rates(updates: list[RateUpdateItem]) -> dict[str, Any]:
    rates = _load_rates()
    for u in updates:
        rates[u.nrm2_code] = u.rate_kes
    RATES_FILE.write_text(json.dumps(rates, indent=2), encoding="utf-8")
    return {"updated": len(updates), "rates": rates}


@router.get("/rates")
async def get_rates() -> dict[str, Any]:
    return {"currency": "KES", "rates": _load_rates()}

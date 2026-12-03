"""End-to-end synchronous orchestrator for the Fundi Pulse cad_intelligence pipeline."""

from __future__ import annotations

from dataclasses import asdict
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable

from .boq.boq_generator import BOQGenerator
from .classifiers.mep_classifier import classify_mep_entities, result_to_dict
from .classifiers.sheet_classifier import SheetClassification, classify_sheet
from .classifiers.storey_detector import StoreyStack, detect_storeys
from .contracts.drawing_contract import FundiPulseResult, RawSheet, StructuralModel
from .ingestion.dwg_adapter import convert_dwg_to_dxf
from .ingestion.dxf_reader import ingest_file
from .linker.multi_sheet_linker import link_across_sheets
from .spatial.aperture_detector import Aperture, detect_apertures
from .spatial.room_classifier import Room, classify_rooms
from .spatial.spatial import interpret_sheet
from .structural.structural_feed import build_analytical_model

ProgressCallback = Callable[[str, float], None]


def _noop_progress(step: str, pct: float) -> None:
    return None


def _flatten_sheet(sheet: RawSheet) -> SimpleNamespace:
    """Adapt RawSheet/RawEntity (nested geometry/properties) for spatial/MEP classifiers."""
    flat_entities: list[dict[str, Any]] = []
    for ent in sheet.entities:
        item: dict[str, Any] = {
            "id": str(ent.id),
            "entity_type": ent.entity_type,
            "type": ent.entity_type,
            "layer": ent.layer,
            "source_ref": ent.source_ref,
        }
        item.update(ent.geometry)
        item.update(ent.properties)
        if "insertion" in ent.geometry and "position" not in item:
            item["position"] = ent.geometry["insertion"]
            item["insert"] = ent.geometry["insertion"]
        flat_entities.append(item)
    return SimpleNamespace(
        id=sheet.id,
        sheet_id=str(sheet.id),
        source_doc_id=sheet.source_doc_id,
        sheet_name=sheet.sheet_name,
        units=sheet.units,
        scale=sheet.scale,
        entities=flat_entities,
    )


def run_cad_pipeline(
    job_id: str,
    file_paths: list[str],
    progress_callback: ProgressCallback | None = None,
) -> FundiPulseResult:
    """Execute all 10 Fundi Pulse CAD intelligence steps synchronously."""
    cb = progress_callback or _noop_progress
    warnings: list[str] = []

    # 1. Ingest files (0%)
    cb("ingesting files", 0.0)
    raw_sheets: list[RawSheet] = []
    for raw_path in file_paths:
        p = Path(raw_path)
        if p.suffix.lower() == ".dwg":
            p = convert_dwg_to_dxf(p, out_dir=p.parent)
        ingest_res = ingest_file(p)
        warnings.extend(ingest_res.warnings)
        if ingest_res.errors:
            warnings.extend(ingest_res.errors)
        raw_sheets.extend(ingest_res.sheets)

    # 2. Classify sheets (15%)
    cb("classifying sheets", 15.0)
    sheet_classifications: list[SheetClassification] = [
        classify_sheet(sheet) for sheet in raw_sheets
    ]

    # 3. Detect storeys (30%)
    cb("detecting storeys", 30.0)
    storey_stack: StoreyStack = (
        detect_storeys(raw_sheets)
        if raw_sheets
        else StoreyStack(storeys=[], detection_method="undetected")
    )

    # Map each sheet index to a storey_id
    sheet_storey_map: dict[int, str] = {}
    for st in storey_stack.storeys:
        sheet_storey_map[st.source_sheet_index] = st.id

    # 4. Classify rooms (45%)
    cb("classifying rooms", 45.0)
    flat_sheets = [_flatten_sheet(sheet) for sheet in raw_sheets]
    all_rooms: list[Room] = []
    for idx, fsheet in enumerate(flat_sheets):
        sid = sheet_storey_map.get(idx, "G")
        rooms = classify_rooms(fsheet, storey_id=sid)
        all_rooms.extend(rooms)

    # 5. Detect apertures (55%)
    cb("detecting apertures", 55.0)
    all_apertures: list[Aperture] = []
    for fsheet in flat_sheets:
        apertures = detect_apertures(fsheet, rooms=all_rooms)
        all_apertures.extend(apertures)

    # 6. Classify MEP (65%)
    cb("classifying MEP", 65.0)
    combined_mep_entities: list[dict[str, Any]] = []
    mep_by_discipline: dict[str, list[dict[str, Any]]] = {}
    for fsheet in flat_sheets:
        mep_res = classify_mep_entities(fsheet, classified_rooms=all_rooms)
        mep_dict = result_to_dict(mep_res)
        combined_mep_entities.extend(mep_dict.get("entities", []))
        for disc, items in mep_dict.get("by_discipline", {}).items():
            mep_by_discipline.setdefault(disc, []).extend(items)
        warnings.extend(mep_res.warnings)
    mep_payload: dict[str, Any] = {
        "entities": combined_mep_entities,
        "by_discipline": mep_by_discipline,
        "total": len(combined_mep_entities),
    }

    # 7. Generate BOQ (75%)
    cb("generating BOQ", 75.0)
    boq_gen = BOQGenerator()
    boq = boq_gen.generate(
        project_id=job_id,
        rooms=all_rooms,
        apertures=all_apertures,
        mep_model=mep_payload,
        storey_stack=storey_stack,
    )

    # 8. Build structural model (85%)
    cb("building structural model", 85.0)
    spatial_results = [interpret_sheet(sheet) for sheet in raw_sheets]
    canonical_objects: list[dict[str, Any]] = []
    detected_grids: list[dict[str, Any]] = []
    proposals_by_sheet: dict[str, list[dict[str, Any]]] = {}
    sheet_identifications: dict[str, dict[str, Any]] = {}

    for idx, (sheet, sp, sc) in enumerate(zip(raw_sheets, spatial_results, sheet_classifications)):
        sid_str = str(sheet.id)
        sheet_storey = sheet_storey_map.get(idx, "G")
        sheet_identifications[sid_str] = {
            "discipline": sc.sheet_type.value,
            "storey": sheet_storey,
        }
        sheet_props: list[dict[str, Any]] = []
        for c_idx, col in enumerate(sp.column_footprints):
            pos = {"x": col.centroid[0], "y": col.centroid[1]}
            prop = {
                "proposal_id": str(col.id),
                "canonical_id": str(col.id),
                "element_type": "column",
                "confidence": 0.85,
                "position_m": pos,
                "position": pos,
                "storey": sheet_storey,
            }
            canonical_objects.append(prop)
            sheet_props.append(prop)
        proposals_by_sheet[sid_str] = sheet_props
        for g in sp.grid_lines:
            detected_grids.append(
                {
                    "label": g.label or "G",
                    "orientation": g.orientation,
                    "position_m": g.start[0] if g.orientation == "vertical" else g.start[1],
                }
            )

    detected_storeys_list = [
        {"name": st.label, "elevation_m": st.elevation_m if st.elevation_m is not None else 0.0}
        for st in storey_stack.storeys
    ]
    analysis_model = build_analytical_model(
        canonical_objects=canonical_objects,
        detected_storeys=detected_storeys_list,
        detected_grids=detected_grids,
    )
    structural_summary = StructuralModel(
        model_id=analysis_model.model_id,
        members_count=len(analysis_model.elements),
        nodes_count=len(analysis_model.nodes),
        supports_count=len(analysis_model.supports),
        max_moment=0.0,
        warnings=list(analysis_model.warnings),
        errors=list(analysis_model.errors),
        nodes=[asdict(n) for n in analysis_model.nodes],
        elements=[asdict(e) for e in analysis_model.elements],
        supports=[asdict(s) for s in analysis_model.supports],
        canonical_map=dict(analysis_model.canonical_map),
    )

    # 9. Link cross-sheet elements (95%)
    cb("linking cross-sheet elements", 95.0)
    links = link_across_sheets(
        proposals_by_sheet=proposals_by_sheet,
        sheet_identifications=sheet_identifications,
        detected_storeys=detected_storeys_list,
        detected_grids=detected_grids,
    )
    cross_sheet_links = [asdict(lnk) for lnk in links]

    # 10. Complete (100%)
    cb("complete", 100.0)
    return FundiPulseResult(
        job_id=job_id,
        file_count=len(file_paths),
        sheets=sheet_classifications,
        storey_stack=storey_stack,
        rooms=all_rooms,
        apertures=all_apertures,
        mep=mep_payload,
        boq=boq,
        structural_model=structural_summary,
        cross_sheet_links=cross_sheet_links,
        warnings=warnings,
    )

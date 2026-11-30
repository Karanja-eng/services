"""
Roof Template Detailing Engine — Canonical integration of files (18).

Provides 26 structural timber, steel truss, roof covering, eave, and flat roof templates.
"""
from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

from .primitives import new_doc
from .pitched import (
    t01_lean_to, t02_couple, t03_closed_couple,
    t04_collar_beam, t05_double_purlin, t06_trussed_rafter,
)
from .steel_truss import (
    s01_king_post, s02_queen_post, s03_howe,
    s04_pratt, s05_fink, s06_fan,
    s07_north_light, s08_bowstring,
)
from .coverings import (
    c01_plain_tile, c02_single_lap_tile, c03_slate,
    c04_sheet_roofing, c05_profiled_sheet, c06_built_up_felt,
)
from .eaves_and_flat import (
    e01_open_eaves, e02_closed_eaves, e03_flush_eaves,
    e04_sprocket_eaves, f01_warm_deck, f02_gambrel,
    k01_birds_mouth,
)


@dataclass
class RoofParams:
    """Parameters for roof template generation."""
    template_id: str = "T05"            # e.g. T01-T06, S01-S08, C01-C06, E01-E04, F01-F02, K01
    span_mm: Optional[float] = None     # Override span if supported
    pitch_deg: Optional[float] = None   # Override pitch if supported
    drg_no: Optional[str] = None        # Drawing sheet identifier


def _val(p: Dict[str, Any], key: str, default: Any) -> Any:
    v = p.get(key)
    return default if v is None else v


def _build_roof_registry() -> Dict[str, Dict[str, Any]]:
    return {
        # Pitched Timber Roofs
        "T01": {
            "series": "Pitched Timber",
            "title": "Lean-to Roof (span <= 2400mm)",
            "fn": lambda m, o, y, p: t01_lean_to(m, o, y, span=_val(p, "span_mm", 2400.0), drg_no=_val(p, "drg_no", "T01")),
        },
        "T02": {
            "series": "Pitched Timber",
            "title": "Couple Roof (span <= 3600mm)",
            "fn": lambda m, o, y, p: t02_couple(m, o, y, span=_val(p, "span_mm", 3600.0), drg_no=_val(p, "drg_no", "T02")),
        },
        "T03": {
            "series": "Pitched Timber",
            "title": "Closed Couple Roof (span <= 4800mm)",
            "fn": lambda m, o, y, p: t03_closed_couple(m, o, y, span=_val(p, "span_mm", 4800.0), drg_no=_val(p, "drg_no", "T03")),
        },
        "T04": {
            "series": "Pitched Timber",
            "title": "Collar Beam Roof (span <= 5500mm)",
            "fn": lambda m, o, y, p: t04_collar_beam(m, o, y, span=_val(p, "span_mm", 5500.0), drg_no=_val(p, "drg_no", "T04")),
        },
        "T05": {
            "series": "Pitched Timber",
            "title": "Double / Purlin Roof (span <= 7200mm)",
            "fn": lambda m, o, y, p: t05_double_purlin(m, o, y, span=_val(p, "span_mm", 7200.0), drg_no=_val(p, "drg_no", "T05")),
        },
        "T06": {
            "series": "Pitched Timber",
            "title": "Trussed Rafter Fink (span <= 11000mm)",
            "fn": lambda m, o, y, p: t06_trussed_rafter(m, o, y, span=_val(p, "span_mm", 9000.0), drg_no=_val(p, "drg_no", "T06")),
        },
        # Steel Trusses
        "S01": {
            "series": "Steel Trusses",
            "title": "King Post Steel Truss (span <= 8m)",
            "fn": lambda m, o, y, p: s01_king_post(m, o, y, span=_val(p, "span_mm", 7500.0), drg_no=_val(p, "drg_no", "S01")),
        },
        "S02": {
            "series": "Steel Trusses",
            "title": "Queen Post Steel Truss (span <= 10m)",
            "fn": lambda m, o, y, p: s02_queen_post(m, o, y, span=_val(p, "span_mm", 9000.0), drg_no=_val(p, "drg_no", "S02")),
        },
        "S03a": {
            "series": "Steel Trusses",
            "title": "Howe Steel Truss 15m (8-panel)",
            "fn": lambda m, o, y, p: s03_howe(m, o, y, span=_val(p, "span_mm", 15000.0), n_panels=4, drg_no=_val(p, "drg_no", "S03a")),
        },
        "S03b": {
            "series": "Steel Trusses",
            "title": "Howe Steel Truss 20m (16-panel)",
            "fn": lambda m, o, y, p: s03_howe(m, o, y, span=_val(p, "span_mm", 20000.0), n_panels=8, drg_no=_val(p, "drg_no", "S03b")),
        },
        "S04": {
            "series": "Steel Trusses",
            "title": "Pratt Steel Truss 25m",
            "fn": lambda m, o, y, p: s04_pratt(m, o, y, span=_val(p, "span_mm", 25000.0), n_panels=6, drg_no=_val(p, "drg_no", "S04")),
        },
        "S05": {
            "series": "Steel Trusses",
            "title": "Fink French Steel Truss (span <= 10m)",
            "fn": lambda m, o, y, p: s05_fink(m, o, y, span=_val(p, "span_mm", 9000.0), drg_no=_val(p, "drg_no", "S05")),
        },
        "S06": {
            "series": "Steel Trusses",
            "title": "Fan Steel Truss 10-15m",
            "fn": lambda m, o, y, p: s06_fan(m, o, y, span=_val(p, "span_mm", 12000.0), drg_no=_val(p, "drg_no", "S06")),
        },
        "S07": {
            "series": "Steel Trusses",
            "title": "North Light Steel Truss 8-10m",
            "fn": lambda m, o, y, p: s07_north_light(m, o, y, span=_val(p, "span_mm", 9000.0), drg_no=_val(p, "drg_no", "S07")),
        },
        "S08": {
            "series": "Steel Trusses",
            "title": "Bowstring Steel Truss (up to 75m)",
            "fn": lambda m, o, y, p: s08_bowstring(m, o, y, span=_val(p, "span_mm", 18000.0), drg_no=_val(p, "drg_no", "S08")),
        },
        # Coverings
        "C01": {
            "series": "Coverings",
            "title": "Plain Tile 265x165 Double-lap",
            "fn": lambda m, o, y, p: c01_plain_tile(m, o, y, pitch_deg=_val(p, "pitch_deg", 40.0), drg_no=_val(p, "drg_no", "C01")),
        },
        "C02r": {
            "series": "Coverings",
            "title": "Single-lap Tile (Roll)",
            "fn": lambda m, o, y, p: c02_single_lap_tile(m, o, y, "roll", _val(p, "pitch_deg", 30.0), drg_no=_val(p, "drg_no", "C02r")),
        },
        "C02t": {
            "series": "Coverings",
            "title": "Single-lap Tile (Trough)",
            "fn": lambda m, o, y, p: c02_single_lap_tile(m, o, y, "trough", _val(p, "pitch_deg", 15.0), drg_no=_val(p, "drg_no", "C02t")),
        },
        "C03h": {
            "series": "Coverings",
            "title": "Slate Head-nailed",
            "fn": lambda m, o, y, p: c03_slate(m, o, y, "head", _val(p, "pitch_deg", 30.0), drg_no=_val(p, "drg_no", "C03h")),
        },
        "C03c": {
            "series": "Coverings",
            "title": "Slate Centre-nailed",
            "fn": lambda m, o, y, p: c03_slate(m, o, y, "centre", _val(p, "pitch_deg", 30.0), drg_no=_val(p, "drg_no", "C03c")),
        },
        "C04g": {
            "series": "Coverings",
            "title": "GI Corrugated Sheet 15 deg",
            "fn": lambda m, o, y, p: c04_sheet_roofing(m, o, y, "GI", _val(p, "pitch_deg", 15.0), drg_no=_val(p, "drg_no", "C04g")),
        },
        "C04a": {
            "series": "Coverings",
            "title": "AC Sheet 10 deg",
            "fn": lambda m, o, y, p: c04_sheet_roofing(m, o, y, "AC", _val(p, "pitch_deg", 10.0), drg_no=_val(p, "drg_no", "C04a")),
        },
        "C05": {
            "series": "Coverings",
            "title": "Profiled Metal Sheet 15 deg",
            "fn": lambda m, o, y, p: c05_profiled_sheet(m, o, y, _val(p, "pitch_deg", 15.0), drg_no=_val(p, "drg_no", "C05")),
        },
        "C06": {
            "series": "Coverings",
            "title": "Built-up Felt Cold Deck Eave",
            "fn": lambda m, o, y, p: c06_built_up_felt(m, o, y, drg_no=_val(p, "drg_no", "C06")),
        },
        # Eaves
        "E01": {
            "series": "Eave Types",
            "title": "Open Eaves Detail",
            "fn": lambda m, o, y, p: e01_open_eaves(m, o, y, _val(p, "pitch_deg", 35.0), drg_no=_val(p, "drg_no", "E01")),
        },
        "E02": {
            "series": "Eave Types",
            "title": "Closed Eaves (Fascia + Soffit)",
            "fn": lambda m, o, y, p: e02_closed_eaves(m, o, y, _val(p, "pitch_deg", 35.0), drg_no=_val(p, "drg_no", "E02")),
        },
        "E03": {
            "series": "Eave Types",
            "title": "Flush Eaves Detail",
            "fn": lambda m, o, y, p: e03_flush_eaves(m, o, y, _val(p, "pitch_deg", 35.0), drg_no=_val(p, "drg_no", "E03")),
        },
        "E04": {
            "series": "Eave Types",
            "title": "Sprocket Eaves (40 deg / 25 deg)",
            "fn": lambda m, o, y, p: e04_sprocket_eaves(m, o, y, 40.0, 25.0, drg_no=_val(p, "drg_no", "E04")),
        },
        # Flat & Special
        "F01": {
            "series": "Flat Roof",
            "title": "Warm Deck Flat Roof Eave Detail",
            "fn": lambda m, o, y, p: f01_warm_deck(m, o, y, drg_no=_val(p, "drg_no", "F01")),
        },
        "F02": {
            "series": "Special Forms",
            "title": "Gambrel / Mansard Roof Section (6000mm)",
            "fn": lambda m, o, y, p: f02_gambrel(m, o, y, span=_val(p, "span_mm", 6000.0), drg_no=_val(p, "drg_no", "F02")),
        },
        # Connections
        "K01": {
            "series": "Connections",
            "title": "Birds-mouth Rafter to Wall Plate Joint",
            "fn": lambda m, o, y, p: k01_birds_mouth(m, o, y, _val(p, "pitch_deg", 35.0), drg_no=_val(p, "drg_no", "K01")),
        },
    }


ROOF_REGISTRY = _build_roof_registry()


def list_roof_templates() -> List[Dict[str, str]]:
    """Return list of available roof template IDs, titles, and series."""
    return [
        {"id": tid, "series": data["series"], "title": data["title"]}
        for tid, data in sorted(ROOF_REGISTRY.items())
    ]


def generate_roof_dxf(
    output_path: str = "outputs/roof_detail.dxf",
    template_id: str = "T05",
    params: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Generate a roof template DXF file.

    Parameters
    ----------
    output_path : str
        Target DXF file path.
    template_id : str
        Roof template code (e.g. 'T01' to 'T06', 'S01' to 'S08', 'C01' to 'C06',
        'E01' to 'E04', 'F01', 'F02', 'K01'). Defaults to 'T05'.
    params : dict, optional
        Custom overrides such as span_mm, pitch_deg, drg_no.

    Returns
    -------
    str : Path to the saved DXF file.
    """
    if template_id not in ROOF_REGISTRY:
        raise ValueError(
            f"Unknown roof template '{template_id}'. "
            f"Supported: {sorted(ROOF_REGISTRY.keys())}"
        )

    p = params or {}
    entry = ROOF_REGISTRY[template_id]
    doc, msp = new_doc(template_id)
    entry["fn"](msp, 0.0, 0.0, p)

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    doc.saveas(output_path)
    return output_path

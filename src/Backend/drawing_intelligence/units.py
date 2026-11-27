"""Multi-signal drawing unit detection (adapted from nfe-electrical-toolkit, Apache-2.0).

Uses multiple independent geometric signals (declared $INSUNITS, plot scale,
symbol sizes, label heights, plan extents) rather than trusting a single value.
"""
from __future__ import annotations

import statistics
from dataclasses import asdict, dataclass, field
from typing import List, Optional, Tuple

INSUNITS = {0: "unitless", 1: "in", 2: "ft", 4: "mm", 5: "cm", 6: "m"}
INSUNITS_CODE = {"mm": 4, "cm": 5, "m": 6}
TO_M = {"mm": 0.001, "cm": 0.01, "m": 1.0}

_RANGES = {
    "plot_scale_1_to_n": (10.0, 1000.0),
    "symbol_size_m": (0.05, 2.0),
    "label_height_m": (0.04, 1.0),
    "plan_extent_m": (3.0, 600.0),
}
MIN_SIGNALS_TO_OVERRULE = 3


@dataclass
class UnitsReport:
    declared_code: int
    declared: str
    detected: str
    to_m: float
    declared_ok: bool
    confidence: float
    needs_calibration: bool = False
    signals: List[dict] = field(default_factory=list)
    note: str = ""

    def as_dict(self) -> dict:
        return asdict(self)


def detect_units(
    declared_code: int,
    plan_scale: Optional[float] = None,
    paper_unit_mm: Optional[float] = None,
    symbol_sizes: Optional[List[float]] = None,
    label_heights: Optional[List[float]] = None,
    plan_window: Optional[Tuple[float, float, float, float]] = None,
) -> UnitsReport:
    """Vote between mm, cm and m using independent geometric signals."""
    signals = []

    def add(name: str, raw: Optional[float], convert) -> None:
        if raw is None or raw <= 0:
            return
        lo, hi = _RANGES[name]
        votes = [u for u, f in TO_M.items() if lo <= convert(raw, f) <= hi]
        signals.append({"signal": name, "raw_value": round(raw, 6), "plausible_units": votes})

    if plan_scale and paper_unit_mm:
        add("plot_scale_1_to_n", plan_scale, lambda v, f: v * f * 1000.0 / paper_unit_mm)
    if symbol_sizes:
        add("symbol_size_m", statistics.median(symbol_sizes), lambda v, f: v * f)
    if label_heights:
        add("label_height_m", statistics.median(label_heights), lambda v, f: v * f)
    if plan_window:
        extent = max(plan_window[2] - plan_window[0], plan_window[3] - plan_window[1])
        add("plan_extent_m", extent, lambda v, f: v * f)

    declared = INSUNITS.get(declared_code, f"code {declared_code}")
    tally = {u: sum(u in s["plausible_units"] for s in signals) for u in TO_M}
    best = max(tally.values()) if tally else 0
    tied = [u for u, n in tally.items() if n == best]
    detected = declared if declared in tied else ("m" if "m" in tied else tied[0])

    note = ""
    needs_calibration = False
    if declared in TO_M and detected != declared and len(signals) < MIN_SIGNALS_TO_OVERRULE:
        note = (
            f"Only {len(signals)} geometry signal(s) voted for {detected}; "
            f"too few to overrule declared {declared}. Calibration recommended."
        )
        detected = declared
        needs_calibration = True
    elif declared not in TO_M:
        needs_calibration = len(signals) < 2
        if needs_calibration:
            note = f"Declared unit is {declared}; please confirm scale calibration."

    confidence = round(tally[detected] / len(signals), 2) if signals else 0.0
    return UnitsReport(
        declared_code=declared_code,
        declared=declared,
        detected=detected,
        to_m=TO_M.get(detected, 1.0),
        declared_ok=(declared == detected),
        confidence=confidence,
        needs_calibration=needs_calibration,
        signals=signals,
        note=note,
    )

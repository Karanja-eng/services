"""BIM model checker: pure function from a BIMModel to a CheckModelResponse."""
from __future__ import annotations

import math

from api.schemas.model_check import BIMModel, CheckerRules, CheckModelResponse, CheckType

from .common import Report
from .compliance import (
    check_accessibility, check_rooms, check_setbacks, check_stairs, check_structure,
)
from .geometry import check_clashes

CLASH_TYPES = {CheckType.HARD, CheckType.SOFT, CheckType.DUPLICATE, CheckType.MEP}
MAX_SCORE_WITH_GAPS = 84  # never "green" with errors or unchecked rules


def run_model_check(model: BIMModel, rules: CheckerRules | None = None) -> CheckModelResponse:
    rules = rules or CheckerRules()
    report = Report()
    check_clashes(model.elements, rules, report)
    check_structure(model, rules, report)
    check_rooms(model, rules, report)
    check_stairs(model, rules, report)
    check_accessibility(model, rules, report)
    check_setbacks(model, rules, report)

    errors = [f for f in report.findings if f.severity == "error"]
    warnings = [f for f in report.findings if f.severity == "warning"]
    score = _score(report, bool(errors))
    hard = sum(f.type == CheckType.HARD for f in report.findings)
    other = len(errors) - hard
    parts = [_count(hard, "hard clash", "hard clashes")]
    if other:
        parts.append(_count(other, "other error", "other errors"))
    parts.append(_count(len(warnings), "warning", "warnings"))
    parts.append(f"compliance {score}%")

    return CheckModelResponse(
        total_clashes=sum(f.type in CLASH_TYPES for f in report.findings),
        errors=errors,
        warnings=warnings,
        compliance_score=score,
        summary=", ".join(parts),
        not_checked=report.not_checked,
    )


def _count(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _score(report: Report, has_errors: bool) -> int:
    """Share of evaluated subjects that pass; a warning-only subject counts half."""
    if not report.evaluated:
        return 0
    penalty = sum(1.0 if s == "error" else 0.5 for s in report.status.values())
    score = math.floor(100 * (1 - penalty / len(report.evaluated)))
    if has_errors or report.not_checked:
        score = min(score, MAX_SCORE_WITH_GAPS)
    return max(score, 0)

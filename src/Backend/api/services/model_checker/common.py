from __future__ import annotations

import hashlib
from dataclasses import dataclass, field

from shapely.geometry import Polygon

from api.schemas.model_check import BoundingBox, CheckType, ClashResult


def box(polygons: list[Polygon], z_min: float, z_max: float) -> BoundingBox:
    bounds = [p.bounds for p in polygons]
    return BoundingBox(
        min=(min(b[0] for b in bounds), min(b[1] for b in bounds), z_min),
        max=(max(b[2] for b in bounds), max(b[3] for b in bounds), z_max),
    )


@dataclass
class Report:
    """Collects findings plus the set of subjects evaluated, which drives the score."""

    findings: list[ClashResult] = field(default_factory=list)
    evaluated: set[str] = field(default_factory=set)
    status: dict[str, str] = field(default_factory=dict)
    not_checked: list[str] = field(default_factory=list)

    def add(
        self,
        kind: CheckType,
        rule: str,
        severity: str,
        message: str,
        a: str | None,
        b: str | None = None,
        *,
        subjects: tuple[str, ...],
        volume_m3: float = 0,
        bbox: BoundingBox | None = None,
    ) -> None:
        key = "|".join([kind.value, rule, a or "", b or ""])
        self.findings.append(
            ClashResult(
                clash_id=f"CLH-{hashlib.sha1(key.encode()).hexdigest()[:10]}",
                type=kind,
                rule=rule,
                entity_a=a,
                entity_b=b,
                overlap_volume_m3=round(volume_m3, 6),
                severity=severity,
                message=message,
                bbox=bbox,
            )
        )
        for subject in subjects:
            self.evaluated.add(subject)
            if self.status.get(subject) != "error":
                self.status[subject] = severity

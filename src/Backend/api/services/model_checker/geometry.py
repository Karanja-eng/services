"""Checks 1 and 4: geometric and MEP clashes between prismatic elements."""
from __future__ import annotations

import math

from shapely import STRtree
from shapely.geometry import Polygon, box as plan_box

from api.schemas.model_check import Category as C, CheckerRules, CheckType, Element

from .common import Report, box

LINEAR_TOL_MM = 1.0
AREA_TOL_MM2 = 100.0

MEP = {C.DUCT, C.PIPE, C.CONDUIT}
FRAME = {C.COLUMN, C.BEAM}
STRUCTURE = {C.COLUMN, C.BEAM, C.SLAB, C.FOUNDATION}
# Pairs that legitimately share a joint volume.
JOINTS = [
    {C.COLUMN, C.BEAM}, {C.COLUMN, C.SLAB}, {C.COLUMN, C.FOUNDATION},
    {C.BEAM, C.SLAB}, {C.BEAM}, {C.WALL}, {C.WALL, C.SLAB}, {C.WALL, C.FOUNDATION},
]
JOINT_MAX_FRACTION = 0.5  # more than half of the smaller element is not a joint


def check_clashes(elements: list[Element], rules: CheckerRules, report: Report) -> None:
    report.evaluated.update(e.id for e in elements)
    if not elements:
        report.not_checked.append("Clashes: model has no elements")
        return

    elements = sorted(elements, key=lambda e: e.id)
    polygons = [Polygon(e.footprint) for e in elements]
    tree = STRtree(polygons)
    reach = max(rules.soft_clearance_mm, rules.duct_structure_clearance_mm)

    for i, a in enumerate(elements):
        x0, y0, x1, y1 = polygons[i].bounds
        # Broad phase: plan bounding boxes (R-tree), then the Z interval.
        for j in sorted(tree.query(plan_box(x0 - reach, y0 - reach, x1 + reach, y1 + reach))):
            if j <= i:
                continue
            b = elements[j]
            z_gap = max(a.base_z_mm - (b.base_z_mm + b.height_mm),
                        b.base_z_mm - (a.base_z_mm + a.height_mm))
            if z_gap >= reach or a.host_id == b.id or b.host_id == a.id:
                continue
            _check_pair(a, polygons[i], b, polygons[j], z_gap, rules, report)


def _check_pair(a: Element, pa: Polygon, b: Element, pb: Polygon, z_gap: float,
                rules: CheckerRules, report: Report) -> None:
    categories = {a.category, b.category}
    z_overlap = -z_gap
    area = pa.intersection(pb).area if z_overlap > LINEAR_TOL_MM and pa.intersects(pb) else 0.0
    overlapping = area > AREA_TOL_MM2
    volume = area * z_overlap / 1e9 if overlapping else 0.0

    zs = (min(a.base_z_mm, b.base_z_mm),
          max(a.base_z_mm + a.height_mm, b.base_z_mm + b.height_mm))
    if overlapping:
        zone = box([pa.intersection(pb)], max(a.base_z_mm, b.base_z_mm),
                   min(a.base_z_mm + a.height_mm, b.base_z_mm + b.height_mm))
    else:
        zone = box([pa, pb], *zs)

    def add(kind: CheckType, rule: str, severity: str, message: str) -> None:
        report.add(kind, rule, severity, message, a.id, b.id,
                   subjects=(a.id, b.id), volume_m3=volume, bbox=zone)

    label = f"{a.category.value} {a.id} and {b.category.value} {b.id}"

    duplicate = (
        a.category == b.category
        and abs(a.base_z_mm - b.base_z_mm) <= LINEAR_TOL_MM
        and abs(a.height_mm - b.height_mm) <= LINEAR_TOL_MM
        and pa.hausdorff_distance(pb) <= LINEAR_TOL_MM
    )
    if duplicate:
        add(CheckType.DUPLICATE, "duplicate", "warning",
            f"Duplicate: {label} are identical at the same position")
        if a.category in MEP:
            return

    mep = [e for e in (a, b) if e.category in MEP]
    others = [e for e in (a, b) if e.category not in MEP]

    if overlapping:
        if len(mep) == 1:
            service, host = mep[0], others[0]
            if host.category in {C.WALL, C.SLAB} and host.id in service.penetrates:
                return
            if host.category in STRUCTURE:
                add(CheckType.MEP, f"{service.category.value}_through_{host.category.value}",
                    "error",
                    f"{service.category.value.title()} {service.id} passes through "
                    f"{host.category.value} {host.id}")
                return
        smaller = min(pa.area * a.height_mm, pb.area * b.height_mm) / 1e9
        if categories in JOINTS and not duplicate and volume <= JOINT_MAX_FRACTION * smaller:
            return
        add(CheckType.HARD, "solid_overlap", "error",
            f"Hard clash: {label} overlap by {volume:.4f} m3")
        return

    # Clearance applies to services near the frame or near each other; solids may touch.
    if not mep or (others and others[0].category not in FRAME | {C.SLAB, C.FOUNDATION}):
        return
    gap = math.hypot(pa.distance(pb), max(z_gap, 0.0))
    duct_near_structure = bool(others) and mep[0].category == C.DUCT
    near_frame = bool(others) and others[0].category in FRAME

    if gap < rules.soft_clearance_mm and (not others or near_frame):
        add(CheckType.SOFT, "soft_clearance", "warning",
            f"{label} are {gap:.0f} mm apart (clearance {rules.soft_clearance_mm:.0f} mm)")
    elif duct_near_structure and gap < rules.duct_structure_clearance_mm:
        add(CheckType.MEP, "duct_clearance", "warning",
            f"{label} are {gap:.0f} mm apart "
            f"(duct clearance {rules.duct_structure_clearance_mm:.0f} mm)")

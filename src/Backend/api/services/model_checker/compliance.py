"""Checks 2 and 3: BS8110 screening and building-code rules."""
from __future__ import annotations

from shapely.geometry import Polygon
from shapely.ops import unary_union

from api.schemas.model_check import (
    BIMModel, Category as C, CheckerRules, CheckType, Element, StructuralDesign,
)

from .common import Report, box

EPS = 1e-6
NOT_DESIGNED = "REQUIRES STRUCTURAL DESIGN"


def _element_box(element: Element):
    return box([Polygon(element.footprint)], element.base_z_mm,
               element.base_z_mm + element.height_mm)


def check_structure(model: BIMModel, rules: CheckerRules, report: Report) -> None:
    for e in model.elements:
        if e.category not in {C.COLUMN, C.BEAM, C.SLAB, C.FOUNDATION}:
            continue
        report.evaluated.add(e.id)
        design = e.design or StructuralDesign()
        zone = _element_box(e)

        def add(rule: str, severity: str, message: str) -> None:
            report.add(CheckType.STRUCTURAL, rule, severity, message, e.id,
                       subjects=(e.id,), bbox=zone)

        missing: list[str] = []

        if e.category == C.COLUMN:
            corners = list(Polygon(e.footprint).minimum_rotated_rectangle.exterior.coords)
            h = min(((corners[i][0] - corners[i + 1][0]) ** 2
                     + (corners[i][1] - corners[i + 1][1]) ** 2) ** 0.5 for i in (0, 1))
            factor = 1.2 if design.braced is False else 1.0
            le = design.effective_length_mm or factor * e.height_mm
            limit = rules.slenderness_unbraced if design.braced is False else rules.slenderness_braced
            ratio = le / h
            if ratio > limit + EPS:
                add("column_slenderness", "error",
                    f"Column {e.id} le/h = {ratio:.1f} exceeds BS8110 short-column limit "
                    f"{limit:g}: slender, design for additional moments (cl. 3.8.3)")
            if design.braced is None:
                missing.append("bracing condition")

        if e.category == C.BEAM:
            if design.span_mm and design.effective_depth_mm and design.support:
                limit = {"cantilever": rules.span_depth_cantilever,
                         "simply_supported": rules.span_depth_simply_supported,
                         "continuous": rules.span_depth_continuous}[design.support]
                if design.span_mm > 10_000 and design.support != "cantilever":
                    limit *= 10_000 / design.span_mm  # cl. 3.4.6.4
                ratio = design.span_mm / design.effective_depth_mm
                if ratio > limit + EPS:
                    add("beam_span_depth", "warning",
                        f"Beam {e.id} span/d = {ratio:.1f} exceeds BS8110 span/depth "
                        f"{limit:.3g} ({design.support.replace('_', ' ')}, basic ratio "
                        f"before modification factors)")
            else:
                missing.append("span, effective depth or support condition")

        foundation = e.category == C.FOUNDATION
        if design.cover_mm is None or (not foundation and design.exposure is None):
            missing.append("cover or exposure")
        else:
            if foundation:
                required = rules.cover_foundation_mm
            elif design.exposure == "external":
                required = rules.cover_external_mm
            else:
                required = rules.cover_internal_mm
            if design.cast_against == "earth":
                required = max(required, rules.cover_against_earth_mm)
            elif design.cast_against == "blinding":
                required = max(required, rules.cover_against_blinding_mm)
            if design.cover_mm < required - EPS:
                add("rebar_cover", "error",
                    f"{e.category.value.title()} {e.id} cover {design.cover_mm:g} mm is below "
                    f"{required:g} mm minimum")

        if missing:
            add("not_designed", "warning",
                f"{NOT_DESIGNED}: {e.category.value} {e.id} is missing {', '.join(missing)}")


def _room_kind(room_type: str) -> str | None:
    words = room_type.lower().replace("_", " ").replace("-", " ").split()
    if "bedroom" in words:
        return "bedroom"
    if "kitchen" in words:
        return "kitchen"
    if "living" in words or "lounge" in words:
        return "living"
    if "dining" in words or "study" in words:
        return "habitable"
    return None


def check_rooms(model: BIMModel, rules: CheckerRules, report: Report) -> None:
    if not model.rooms:
        report.not_checked.append("Room areas and ceiling heights: no rooms in model")
    minimums = {"bedroom": rules.min_area_bedroom_m2, "living": rules.min_area_living_m2,
                "kitchen": rules.min_area_kitchen_m2}
    for room in model.rooms:
        kind = _room_kind(room.room_type)
        if kind is None:
            continue
        report.evaluated.add(room.id)
        polygon = Polygon(room.polygon)
        height = room.ceiling_height_mm
        zone = box([polygon], room.base_z_mm, room.base_z_mm + (height or rules.min_ceiling_mm))
        name = f"{room.room_type.replace('_', ' ').capitalize()} {room.name or room.id}"
        area = polygon.area / 1e6
        if kind in minimums and area < minimums[kind] - EPS:
            report.add(CheckType.BUILDING_CODE, "room_area", "error",
                       f"{name} area {area:.2f} m² is below {minimums[kind]:g}m² minimum",
                       room.id, subjects=(room.id,), bbox=zone)
        if height is None:
            report.not_checked.append(f"Ceiling height: {name} has none")
        elif height < rules.min_ceiling_mm - EPS:
            report.add(CheckType.BUILDING_CODE, "ceiling_height", "error",
                       f"{name} ceiling height {height / 1000:.2f} m is below "
                       f"{rules.min_ceiling_mm / 1000:g} m minimum",
                       room.id, subjects=(room.id,), bbox=zone)


def check_stairs(model: BIMModel, rules: CheckerRules, report: Report) -> None:
    if not model.stairs:
        report.not_checked.append("Stairs: none in model")
    for stair in model.stairs:
        report.evaluated.add(stair.id)
        zone = box([Polygon([(stair.position[0] + dx, stair.position[1] + dy)
                             for dx, dy in ((-1000, -1000), (1000, -1000), (1000, 1000), (-1000, 1000))])],
                   stair.position[2], stair.position[2] + 3000)
        tests = [
            ("stair_riser", stair.riser_mm > rules.max_riser_mm + EPS,
             f"riser {stair.riser_mm:g} mm exceeds {rules.max_riser_mm:g} mm maximum"),
            ("stair_going", stair.going_mm < rules.min_going_mm - EPS,
             f"going {stair.going_mm:g} mm is below {rules.min_going_mm:g} mm minimum"),
            ("stair_width", stair.width_mm < rules.min_stair_width_mm - EPS,
             f"width {stair.width_mm:g} mm is below {rules.min_stair_width_mm:g} mm minimum"),
        ]
        for rule, failed, text in tests:
            if failed:
                report.add(CheckType.BUILDING_CODE, rule, "error", f"Stair {stair.id} {text}",
                           stair.id, subjects=(stair.id,), bbox=zone)


def check_accessibility(model: BIMModel, rules: CheckerRules, report: Report) -> None:
    if not model.entrances:
        report.not_checked.append("Accessible entrance: no entrances in model")
        return
    report.evaluated.add("accessibility")
    for entrance in model.entrances:
        level = (entrance.threshold_height_mm is not None
                 and entrance.threshold_height_mm <= rules.max_level_threshold_mm)
        ramp = (entrance.ramp_gradient is not None
                and entrance.ramp_gradient <= rules.max_ramp_gradient + EPS)
        if level or ramp:
            return
    report.add(CheckType.BUILDING_CODE, "accessible_entrance", "error",
               "No accessible entrance: provide a level threshold or a compliant ramp",
               None, subjects=("accessibility",))


def check_setbacks(model: BIMModel, rules: CheckerRules, report: Report) -> None:
    from shapely.geometry import LineString

    building = [
        e for e in model.elements
        if e.category in {C.WALL, C.COLUMN, C.BEAM, C.SLAB}
        and not e.is_boundary_wall and e.base_z_mm + e.height_mm > 0
    ]
    if model.site is None or not building:
        report.not_checked.append("Setbacks: site boundary or building elements missing")
        return
    footprint = unary_union([Polygon(e.footprint) for e in building])
    plot = Polygon([edge.start for edge in model.site.edges])
    zone = box([footprint], min(e.base_z_mm for e in building),
               max(e.base_z_mm + e.height_mm for e in building))

    report.evaluated.add("plot_boundary")
    if footprint.difference(plot.buffer(1)).area > 100:
        report.add(CheckType.BUILDING_CODE, "outside_plot", "error",
                   "Building extends beyond the plot boundary", None,
                   subjects=("plot_boundary",), bbox=zone)

    required = {"front": rules.setback_front_mm, "side": rules.setback_side_mm,
                "rear": rules.setback_rear_mm}
    for kind in required:
        if all(edge.kind != kind for edge in model.site.edges):
            report.not_checked.append(f"Setbacks: no {kind} boundary edge")
    for index, edge in enumerate(model.site.edges, 1):
        subject = f"setback:{edge.kind}:{index}"
        report.evaluated.add(subject)
        distance = footprint.distance(LineString([edge.start, edge.end]))
        if distance < required[edge.kind] - 1:
            report.add(CheckType.BUILDING_CODE, f"setback_{edge.kind}_{index}", "error",
                       f"{edge.kind.title()} setback {distance / 1000:.2f} m is below "
                       f"{required[edge.kind] / 1000:g} m minimum",
                       None, subjects=(subject,), bbox=zone)

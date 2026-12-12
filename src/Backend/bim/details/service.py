"""Framework-free logic behind the two routes."""
from . import geometry, rules
from .models import (AnnotateDetailRequest, AnnotateDetailResponse, CreateDetailRequest,
                     CreateDetailResponse, Dimension, Note)
from .repository import DetailRepository


class NotFound(LookupError):
    pass


class EmptyRegion(ValueError):
    pass


def create_detail(req: CreateDetailRequest, repo: DetailRepository) -> CreateDetailResponse:
    source = repo.get_view_entities(req.project_id, req.source_view_id)
    if source is None:
        raise NotFound("source view not found")
    cropped = geometry.extract(source, req.region)
    if not cropped:
        raise EmptyRegion("no entities inside the region")

    r, scale = req.region, req.scale
    box = geometry.extent(cropped, r)

    def paper(x: float, y: float) -> tuple[float, float]:
        return ((x - r.min_x) / scale, (y - r.min_y) / scale)

    def on_crop(value: float, limit: float) -> bool:
        return abs(value - limit) < 1e-6

    dimensions: list[Dimension] = []
    if box.max_x > box.min_x:
        dimensions.append(Dimension(
            start=paper(box.min_x, box.min_y), end=paper(box.max_x, box.min_y),
            value_mm=round(box.max_x - box.min_x),
            cut_by_region=on_crop(box.min_x, r.min_x) or on_crop(box.max_x, r.max_x)))
    if box.max_y > box.min_y:
        dimensions.append(Dimension(
            start=paper(box.min_x, box.min_y), end=paper(box.min_x, box.max_y),
            value_mm=round(box.max_y - box.min_y),
            cut_by_region=on_crop(box.min_y, r.min_y) or on_crop(box.max_y, r.max_y)))

    entities = geometry.to_paper(cropped, r, scale)
    materials: dict[str, Note] = {}
    for e in entities:
        if e.material_type:
            label = e.material_type.replace("_", " ").strip().upper()
            materials.setdefault(label, Note(point=rules.anchor(e), text=label))

    suggested, _ = rules.annotate(entities)
    labels = list(dict.fromkeys([*materials, *(n.text for n in suggested)]))

    detail_id, number = repo.save_detail(req.project_id, req.source_view_id, r, scale)
    return CreateDetailResponse(
        detail_id=detail_id, number=number, entities=entities, dimensions=dimensions,
        leader_notes=list(materials.values()), label_suggestions=labels)


def annotate_detail(req: AnnotateDetailRequest, repo: DetailRepository) -> AnnotateDetailResponse:
    if not repo.detail_exists(req.detail_id):
        raise NotFound("detail not found")
    notes, warnings = rules.annotate(req.entities)
    return AnnotateDetailResponse(annotations=notes, warnings=warnings)

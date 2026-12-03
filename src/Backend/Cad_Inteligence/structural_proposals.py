"""Layer B proposal assembler: spatial interpretation + classifications -> StructuralProposal list.

Where ``is_structural`` lives
-----------------------------
``StructuralProposal`` has no ``is_structural`` field (its field set is unchanged). It is carried in two places:

* ``proposal.geometry["is_structural"]`` -> ``True`` / ``False`` / ``None`` (None = unknown, needs review)
* one evidence line ``"is_structural=True"`` (or ``False`` / ``None``).

Every geometry dict also carries ``"units": "m"`` (all spatial output is metres).

Status policy
-------------
Proposals start ``PENDING``. ``INSUFFICIENT`` when confidence < 0.3, ``NEEDS_REVIEW`` for columns below 0.7,
for walls whose classification is mixed/unknown, and for slabs that are not confirmed structural. FOUNDATION
proposals are always ``MANUAL_REQUIRED``. Nothing here ever sets ``ACCEPTED``.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Mapping
from uuid import UUID, uuid4

import structlog

from .classifier import ClassificationResult, entity_bbox_m, resolve_sheet_factor
from .confidence import INSUFFICIENT_THRESHOLD, ConfidenceCalibrator
from .contracts import ProposalStatus, RawSheet, SpatialInterpretation, StructuralProposal

log = structlog.get_logger(__name__)

COLUMN_REVIEW_THRESHOLD = 0.70
GEOMETRY_ONLY_WALL_CONFIDENCE = 0.35
GEOMETRY_ONLY_COLUMN_CONFIDENCE = 0.40
IMPLAUSIBLE_COLUMN_CONFIDENCE = 0.20
GEOMETRY_ONLY_GRID_CONFIDENCE = 0.40
GEOMETRY_ONLY_SLAB_CONFIDENCE = 0.35
MIXED_CONFIDENCE_CAP = 0.45
CONFLICT_CONFIDENCE = 0.30
FOUNDATION_ENTITY_TYPES_WITH_OUTLINE = {"LWPOLYLINE", "CIRCLE", "INSERT", "HATCH"}


@dataclass
class ProposalAssembly:
    proposals: list[StructuralProposal] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


@dataclass
class _Aggregate:
    kind: str                      # structural | non_structural | unconfirmed | mixed
    is_structural: bool | None
    confidence: float
    evidence: list[str]
    warnings: list[str]
    signals: list[str]


def _as_uuid(value: UUID | str) -> UUID:
    return value if isinstance(value, UUID) else UUID(str(value))


def _dedup(items: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for i in items:
        if i not in seen:
            seen.add(i)
            out.append(i)
    return out


def _aggregate(
    entity_ids: list[UUID],
    expected: str,
    classifications: Mapping[UUID, ClassificationResult],
    fallback_confidence: float,
) -> _Aggregate:
    found = [classifications[i] for i in entity_ids if i in classifications]
    missing = len(entity_ids) - len(found)
    evidence: list[str] = []
    warnings: list[str] = []
    for r in found:
        evidence.extend(r.evidence)
        warnings.extend(r.warnings)
    signals = sorted({r.primary_signal for r in found if r.entity_type != "UNKNOWN"})
    if missing:
        warnings.append(f"{missing} of {len(entity_ids)} source entities have no classification result")

    foreign = [r for r in found if r.entity_type not in (expected, "UNKNOWN")]
    all_expected = bool(found) and missing == 0 and all(r.entity_type == expected for r in found)

    if foreign:
        kinds = sorted({r.entity_type for r in foreign})
        evidence.append(f"source entities classified as {', '.join(k.lower() for k in kinds)}, not {expected.lower()}")
        warnings.append(f"conflicting classifications for {expected.lower()} proposal: {', '.join(kinds)}")
        return _Aggregate("mixed", None, CONFLICT_CONFIDENCE, evidence, warnings, signals + ["conflict:classification"])

    if all_expected and all(r.is_structural is True for r in found):
        return _Aggregate("structural", True, min(r.confidence for r in found), evidence, warnings, signals)
    if all_expected and all(r.is_structural is False for r in found):
        return _Aggregate("non_structural", False, min(r.confidence for r in found), evidence, warnings, signals)

    structural_flags = {r.is_structural for r in found if r.entity_type == expected and r.is_structural is not None}
    if len(structural_flags) > 1:
        evidence.append("source entities disagree on structural status")
        warnings.append("mixed structural / non-structural classifications")
        conf = min([MIXED_CONFIDENCE_CAP] + [r.confidence for r in found if r.entity_type == expected])
        return _Aggregate("mixed", None, conf, evidence, warnings, signals + ["conflict:classification"])

    known = [r.confidence for r in found if r.entity_type == expected]
    conf = max(fallback_confidence, sum(known) / len(known)) if known else fallback_confidence
    conf = min(conf, MIXED_CONFIDENCE_CAP) if not all_expected or any(r.is_structural is None for r in found) else conf
    evidence.append("classification unknown or unconfirmed: geometry-only finding, structural status not established")
    return _Aggregate("unconfirmed", None, conf, evidence, warnings, signals)


def _status(proposal_type: str, confidence: float, needs_review: bool) -> ProposalStatus:
    if proposal_type == "FOUNDATION":
        return ProposalStatus.MANUAL_REQUIRED
    if confidence < INSUFFICIENT_THRESHOLD:
        return ProposalStatus.INSUFFICIENT
    if needs_review:
        return ProposalStatus.NEEDS_REVIEW
    return ProposalStatus.PENDING


def _make(
    proposal_type: str,
    agg: _Aggregate,
    entity_ids: list[UUID],
    geometry: dict,
    *,
    needs_review: bool,
    extra_evidence: list[str] | None = None,
    calibrator: ConfidenceCalibrator | None = None,
) -> StructuralProposal:
    confidence = agg.confidence
    evidence = list(agg.evidence) + list(extra_evidence or [])
    if calibrator is not None and agg.kind == "structural":
        confidence = calibrator.calibrate(confidence, len(evidence), agg.signals, classification_type=proposal_type)
        calibrator.record(proposal_type, confidence, agg.signals)
    confidence = round(min(max(confidence, 0.0), 1.0), 4)
    evidence = _dedup(evidence + [f"is_structural={agg.is_structural}"])
    geometry = {**geometry, "units": "m", "is_structural": agg.is_structural}
    if proposal_type == "FOUNDATION":
        evidence.append("foundations are never auto-accepted; engineer confirmation required")
    return StructuralProposal(
        proposal_id=uuid4(),
        proposal_type=proposal_type,
        confidence=confidence,
        evidence=evidence,
        source_refs=list(dict.fromkeys(entity_ids)),
        geometry=geometry,
        status=_status(proposal_type, confidence, needs_review),
        engineer_note=None,
        created_at=datetime.now(timezone.utc),
        reviewed_at=None,
        reviewed_by=None,
    )


def assemble_proposals_detailed(
    interpretation: SpatialInterpretation,
    classifications: Mapping[UUID, ClassificationResult],
    *,
    sheet: RawSheet | None = None,
    calibrator: ConfidenceCalibrator | None = None,
) -> ProposalAssembly:
    """Assemble Layer B proposals and collect warnings. Never raises for data problems."""
    cls: dict[UUID, ClassificationResult] = {_as_uuid(k): v for k, v in classifications.items()}
    out = ProposalAssembly(warnings=list(interpretation.warnings))
    proposals = out.proposals

    def _add(proposal: StructuralProposal, agg: _Aggregate, label: str) -> None:
        proposals.append(proposal)
        out.warnings.extend(f"{label}: {w}" for w in dict.fromkeys(agg.warnings))

    # ---- foundations from classification (spatial has no foundation detector) ----------
    foundation_ids: set[UUID] = set()
    factor: float | None = None
    entities_by_id = {}
    if sheet is not None:
        factor, unit_w = resolve_sheet_factor(sheet)
        out.warnings.extend(unit_w)
        entities_by_id = {e.id: e for e in sheet.entities}
    skipped_open = 0
    for eid, res in cls.items():
        if res.entity_type != "FOUNDATION" or res.primary_signal == "text":
            continue
        ent = entities_by_id.get(eid)
        if ent is not None and ent.entity_type not in FOUNDATION_ENTITY_TYPES_WITH_OUTLINE:
            skipped_open += 1
            foundation_ids.add(eid)
            continue
        foundation_ids.add(eid)
        geom: dict = {}
        bbox = entity_bbox_m(ent, factor) if ent is not None else None
        if bbox:
            geom = {"bbox": bbox, "centroid": [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
                    "width_m": bbox[2] - bbox[0], "depth_m": bbox[3] - bbox[1]}
        else:
            out.warnings.append(f"foundation entity {eid} has no measurable geometry")
        agg = _aggregate([eid], "FOUNDATION", cls, 0.30)
        _add(_make("FOUNDATION", agg, [eid], geom, needs_review=True, calibrator=calibrator), agg, f"foundation entity {eid}")
    if skipped_open:
        out.warnings.append(f"{skipped_open} foundation-layer open entities (lines/arcs) not turned into proposals; only closed outlines are")

    # ---- wall pairs ----------------------------------------------------------------------
    for wp in interpretation.wall_pairs:
        ids = [_as_uuid(i) for i in wp.entity_ids]
        agg = _aggregate(ids, "WALL", cls, GEOMETRY_ONLY_WALL_CONFIDENCE)
        geom = {"spatial_id": str(wp.id), "midline": wp.midline, "thickness_m": wp.thickness_m,
                "length_m": wp.length_m, "angle_deg": wp.angle_deg, "overlap_ratio": wp.overlap_ratio}
        extra = {"structural": ["wall pair classified as structural wall"],
                 "non_structural": ["wall pair classified as non-structural (partition) wall"]}.get(agg.kind, ["wall pair needs review: mixed or unknown classification"])
        _add(_make("WALL", agg, ids, geom, needs_review=agg.kind in ("mixed", "unconfirmed"), extra_evidence=extra, calibrator=calibrator), agg, f"wall pair {wp.id}")

    # ---- columns -------------------------------------------------------------------------
    for cf in interpretation.column_footprints:
        ids = [_as_uuid(i) for i in cf.entity_ids]
        if ids and all(i in foundation_ids for i in ids):
            out.warnings.append(f"column footprint {cf.id} sits on a foundation layer; represented as a foundation proposal only")
            continue
        plausible = 0.10 <= min(cf.width_m, cf.depth_m) and max(cf.width_m, cf.depth_m) <= 1.50 and cf.aspect_ratio <= 4.0
        fallback = GEOMETRY_ONLY_COLUMN_CONFIDENCE if plausible else IMPLAUSIBLE_COLUMN_CONFIDENCE
        agg = _aggregate(ids, "COLUMN", cls, fallback)
        geom = {"spatial_id": str(cf.id), "centroid": cf.centroid, "bbox": cf.bbox, "width_m": cf.width_m,
                "depth_m": cf.depth_m, "estimated_size_m": [cf.width_m, cf.depth_m], "aspect_ratio": cf.aspect_ratio,
                "rotation_deg": cf.rotation_deg, "footprint_source": cf.source}
        _add(_make("COLUMN", agg, ids, geom, needs_review=agg.confidence < COLUMN_REVIEW_THRESHOLD, calibrator=calibrator), agg, f"column footprint {cf.id}")

    # ---- grid lines ----------------------------------------------------------------------
    for gl in interpretation.grid_lines:
        ids = [_as_uuid(i) for i in gl.entity_ids]
        label_ids = [_as_uuid(gl.label_entity_id)] if gl.label_entity_id else []
        agg = _aggregate(ids, "GRID", cls, GEOMETRY_ONLY_GRID_CONFIDENCE)
        if gl.label and agg.kind == "structural":
            agg = _Aggregate(agg.kind, agg.is_structural, min(0.95, agg.confidence + 0.05), agg.evidence + [f"grid label '{gl.label}' found"], agg.warnings, agg.signals)
        elif gl.label:
            agg.evidence.append(f"grid label '{gl.label}' found")
        geom = {"spatial_id": str(gl.id), "orientation": gl.orientation, "position_m": gl.position_m,
                "start_m": gl.start_m, "end_m": gl.end_m, "label": gl.label}
        _add(_make("GRID", agg, ids + label_ids, geom, needs_review=False, calibrator=calibrator), agg, f"grid line {gl.id}")

    # ---- slabs (only when a structural wall or column exists) -----------------------------
    has_structural_support = any(p.proposal_type in ("WALL", "COLUMN") and p.geometry.get("is_structural") is True for p in proposals)
    for sb in interpretation.slab_boundaries:
        if not has_structural_support:
            out.warnings.append(f"slab boundary {sb.id} not proposed: no structural wall or column was identified")
            continue
        ids = [_as_uuid(i) for i in sb.entity_ids]
        agg = _aggregate(ids, "SLAB", cls, GEOMETRY_ONLY_SLAB_CONFIDENCE)
        geom = {"spatial_id": str(sb.id), "polygon": sb.polygon, "area_m2": sb.area_m2, "level": sb.level}
        _add(_make("SLAB", agg, ids, geom, needs_review=agg.is_structural is not True, calibrator=calibrator), agg, f"slab boundary {sb.id}")

    for p in proposals:
        log.debug("proposal.assembled", type=p.proposal_type, confidence=p.confidence, status=p.status.value)
    return out


def assemble_proposals(
    interpretation: SpatialInterpretation,
    classifications: Mapping[UUID, ClassificationResult],
    *,
    sheet: RawSheet | None = None,
    calibrator: ConfidenceCalibrator | None = None,
) -> list[StructuralProposal]:
    """Thin wrapper returning just the proposal list (warnings via ``assemble_proposals_detailed``)."""
    return assemble_proposals_detailed(interpretation, classifications, sheet=sheet, calibrator=calibrator).proposals

"""Confidence calibration and review-status policy for Drawing Intelligence.

Policy decisions:

* ``confidence_to_review_status`` is **advisory**. It never returns ``ACCEPTED``.
  A proposal whose confidence clears its auto-accept threshold is reported as
  ``PENDING`` ("no extra review flag; eligible for an explicit accept action").
  Eligibility for bulk acceptance is answered by :func:`is_auto_accept_eligible`.
  Nothing in this module (or in the proposal assembler) can promote a proposal into Layer C.
* Foundations are always ``MANUAL_REQUIRED`` regardless of confidence.
"""
from __future__ import annotations

import math
import threading
from dataclasses import dataclass, field

import structlog

from .contracts import ProposalStatus

log = structlog.get_logger(__name__)

# Auto-accept thresholds per proposal type (confidence is 0..1, unitless).
AUTO_ACCEPT_THRESHOLDS: dict[str, float] = {
    "COLUMN": 0.85,
    "BEAM": 0.75,
    "WALL": 0.75,
    "SLAB": 0.75,   # not specified by the brief; treated like walls/beams
    "GRID": 0.65,
}
DEFAULT_AUTO_ACCEPT_THRESHOLD = 0.85   # unknown types use the strictest non-foundation threshold
INSUFFICIENT_THRESHOLD = 0.30
FOUNDATION_TYPE = "FOUNDATION"

AGREEMENT_LIKELIHOOD_RATIO = 2.5
EXTRA_EVIDENCE_LIKELIHOOD_RATIO = 1.15
MAX_EXTRA_EVIDENCE_STEPS = 4
CONFLICT_LIKELIHOOD_RATIO = 3.0
CONFLICT_PREFIXES = ("conflict:", "!")

_EPS = 0.01


def _norm_type(proposal_type: str) -> str:
    return (proposal_type or "").strip().upper()


def auto_accept_threshold(proposal_type: str) -> float:
    """Auto-accept threshold for a type. Foundations return ``math.inf`` (never auto-accepted)."""
    t = _norm_type(proposal_type)
    if t == FOUNDATION_TYPE:
        return math.inf
    return AUTO_ACCEPT_THRESHOLDS.get(t, DEFAULT_AUTO_ACCEPT_THRESHOLD)


def is_auto_accept_eligible(confidence: float, proposal_type: str) -> bool:
    """True when ``confidence`` clears the type's threshold. Always False for foundations."""
    t = _norm_type(proposal_type)
    if t == FOUNDATION_TYPE:
        return False
    return confidence >= auto_accept_threshold(t)


def confidence_to_review_status(confidence: float, proposal_type: str) -> ProposalStatus:
    """Advisory review status for a proposal.

    * FOUNDATION -> ``MANUAL_REQUIRED`` always (even at confidence 1.0 or 0.0).
    * confidence < 0.3 -> ``INSUFFICIENT``.
    * below the type's auto-accept threshold -> ``NEEDS_REVIEW``.
    * at/above the threshold -> ``PENDING`` (never ``ACCEPTED``; see module docstring).
    """
    t = _norm_type(proposal_type)
    if t == FOUNDATION_TYPE:
        return ProposalStatus.MANUAL_REQUIRED
    if confidence < INSUFFICIENT_THRESHOLD:
        return ProposalStatus.INSUFFICIENT
    if confidence < auto_accept_threshold(t):
        return ProposalStatus.NEEDS_REVIEW
    return ProposalStatus.PENDING


def _odds(p: float) -> float:
    p = min(max(p, _EPS), 1.0 - _EPS)
    return p / (1.0 - p)


def _from_odds(o: float) -> float:
    return o / (1.0 + o)


def _is_conflict(signal: str) -> bool:
    s = signal.strip().lower()
    return any(s.startswith(prefix) for prefix in CONFLICT_PREFIXES)


@dataclass
class TypeStatistics:
    """Per-classification-type running statistics for one session."""

    observations: int = 0
    confidence_sum: float = 0.0
    conflicts: int = 0
    multi_signal: int = 0
    accepted: int = 0
    rejected: int = 0

    @property
    def mean_confidence(self) -> float:
        return self.confidence_sum / self.observations if self.observations else 0.0

    @property
    def acceptance_rate(self) -> float | None:
        reviewed = self.accepted + self.rejected
        return self.accepted / reviewed if reviewed else None


@dataclass
class ConfidenceCalibrator:
    """Session-level confidence calibrator.

    ``signal_types`` strings: ``"layer_name"``, ``"block_name"``, ``"geometry"``, ``"text"``. A signal that
    *disagrees* with the classification is passed with the prefix ``"conflict:"`` (or ``"!"``).

    * Each additional *distinct* agreeing signal type multiplies the odds of correctness by 2.5.
    * Each evidence item beyond the distinct signals multiplies odds by 1.15 (up to four steps).
    * Each conflicting signal divides the odds by 3.
    * With >= 10 reviewed outcomes for ``classification_type`` the result is shrunk toward that type's
      observed acceptance rate (weight up to 0.3).
    """

    min_reviews_for_shrinkage: int = 10
    max_shrinkage_weight: float = 0.3
    _stats: dict[str, TypeStatistics] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def _get(self, classification_type: str) -> TypeStatistics:
        return self._stats.setdefault(_norm_type(classification_type), TypeStatistics())

    def record(self, classification_type: str, confidence: float, signal_types: list[str] | None = None) -> None:
        signals = signal_types or []
        with self._lock:
            s = self._get(classification_type)
            s.observations += 1
            s.confidence_sum += confidence
            if any(_is_conflict(x) for x in signals):
                s.conflicts += 1
            if len({x for x in signals if not _is_conflict(x)}) >= 2:
                s.multi_signal += 1

    def record_outcome(self, classification_type: str, accepted: bool) -> None:
        """Record an engineer review outcome for a type."""
        with self._lock:
            s = self._get(classification_type)
            if accepted:
                s.accepted += 1
            else:
                s.rejected += 1

    def statistics(self, classification_type: str) -> TypeStatistics:
        with self._lock:
            s = self._stats.get(_norm_type(classification_type))
            return TypeStatistics(**vars(s)) if s else TypeStatistics()

    def calibrate(
        self,
        raw_confidence: float,
        evidence_count: int,
        signal_types: list[str],
        *,
        classification_type: str | None = None,
    ) -> float:
        """Return a calibrated confidence in [0.01, 0.99]."""
        raw = min(max(float(raw_confidence), _EPS), 1.0 - _EPS)
        agreeing = {s.strip().lower() for s in signal_types if not _is_conflict(s)}
        conflicts = [s for s in signal_types if _is_conflict(s)]

        odds = _odds(raw)
        n_agree = len(agreeing)
        if n_agree > 1:
            odds *= AGREEMENT_LIKELIHOOD_RATIO ** (n_agree - 1)
        extra = min(max(int(evidence_count) - max(n_agree, 1), 0), MAX_EXTRA_EVIDENCE_STEPS)
        if extra:
            odds *= EXTRA_EVIDENCE_LIKELIHOOD_RATIO ** extra
        if conflicts:
            odds /= CONFLICT_LIKELIHOOD_RATIO ** len(conflicts)
        p = _from_odds(odds)

        if classification_type:
            stats = self.statistics(classification_type)
            reviewed = stats.accepted + stats.rejected
            rate = stats.acceptance_rate
            if rate is not None and reviewed >= self.min_reviews_for_shrinkage:
                w = self.max_shrinkage_weight * min(reviewed, 100) / 100.0
                p = (1.0 - w) * p + w * rate

        return round(min(max(p, _EPS), 1.0 - _EPS), 6)

    @staticmethod
    def explain(confidence: float) -> str:
        """Human-readable explanation of a confidence value for UI display."""
        pct = f"{confidence * 100:.0f}%"
        if confidence >= 0.85:
            return f"{pct}: strong evidence. Multiple signals agree; still subject to engineer review."
        if confidence >= 0.70:
            return f"{pct}: good evidence from a recognised convention (e.g. layer name); geometry may not be fully confirmed."
        if confidence >= 0.50:
            return f"{pct}: moderate evidence. Review the highlighted evidence before accepting."
        if confidence >= INSUFFICIENT_THRESHOLD:
            return f"{pct}: weak evidence, mostly geometry. Engineer review required."
        return f"{pct}: insufficient evidence to propose this element. Manual identification required."

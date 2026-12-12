"""CRIT-01 guard: the produced member must carry the requested label."""
from collections.abc import Mapping
from typing import Any


class LabelMismatchError(AssertionError):
    """Raised explicitly, so the check still runs under `python -O`."""


def verify_label(generated_label: str | None, params: Mapping[str, Any]) -> None:
    expected = params["label"]
    if generated_label != expected:
        raise LabelMismatchError(
            f"Label mismatch: requested {expected!r}, generated {generated_label!r}"
        )

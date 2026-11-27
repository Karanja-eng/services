"""
Phase-2 stub: parametric editing interface.
parameters_observed (bbox_w/h statistics, dimension_texts_sample) are
stored in the raw JSON column. When parametric editing is implemented,
this module will interpret those fields to drive DXF dimension edits.

TODO (Phase 2):
  - Parse parameters_observed from raw JSON
  - Build a parameter schema (name, unit, range) from bbox stats
  - Apply user-supplied parameter values to a cloned DXF via ezdxf
  - Return modified DXF path
"""
from typing import Any


class ParametricEditor:
    """Stub — not implemented."""

    def __init__(self, template_raw: dict):
        self.params_observed = template_raw.get("parameters_observed", {})

    def get_parameter_schema(self) -> list[dict[str, Any]]:
        """Return empty list until Phase 2."""
        return []

    def apply(self, dxf_path: str, values: dict[str, float]) -> str:
        """TODO Phase 2: apply dimension values and return new DXF path."""
        raise NotImplementedError("Parametric editing not yet implemented.")

"""Paper-space to model-space text sizing."""
import math


def model_text_height(paper_height_mm: float, drawing_scale: float) -> float:
    """Return the model-space height (mm) for text that must plot at paper_height_mm.

    drawing_scale is the denominator: 50 for 1:50. Apply exactly once.
    """
    for name, value in (("paper_height_mm", paper_height_mm), ("drawing_scale", drawing_scale)):
        if not math.isfinite(value) or value <= 0:
            raise ValueError(f"{name} must be a positive finite number, got {value!r}")
    return paper_height_mm * drawing_scale

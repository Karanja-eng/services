"""
Strip Footing Detailing Generator.

Implements strip footing + masonry wall section.
Parametric model derived from footing_sections_v2.py reference implementation.

Supports:
  - Single strip footing section with configurable width / depth / blinding
  - Masonry wall above DPM with configurable thickness
  - U-bar or closed link reinforcement
  - BRC fabric slab above hardcore
  - Cover and clear-spacing validation
  - ConfigError on invalid configurations
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

from ..core.reinforcement import BarAreaCalculator
from ..drawing.dxf import DXFDocument
from ..drawing.annotations import AnnotationRenderer
from ..drawing.dimensions import DimensionRenderer


class ConfigError(Exception):
    """Strip footing configuration cannot be drawn correctly."""


@dataclass
class StripFootingParams:
    """
    Input parameters for a strip footing + masonry wall section.

    All dimensions in millimetres.
    cover, bar_d, link_d match footing_sections_v2.py Params defaults.
    """
    name: str = "SF-01"
    foot_w: float = 800.0        # footing total width
    foot_d: float = 250.0        # footing depth
    blind_t: float = 50.0        # blinding thickness
    slab_t: float = 150.0        # oversite slab thickness
    hc_h: float = 300.0          # hardcore height
    wall_t: float = 270.0        # masonry wall thickness (ASSUMED when not dimensioned)
    wall_x0: Optional[float] = None  # None → wall centred on footing
    cover: float = 40.0          # nominal cover to outer face of link (foundations)
    bar_d: float = 12.0          # longitudinal bar diameter
    link_d: float = 12.0         # link/U-bar diameter
    n_bars: int = 4              # bars per layer
    link_type: str = "U"         # "U" (open top, legs up) | "CLOSED"
    link_mark: str = "01"
    link_spacing: float = 200.0
    bar_mark: str = "02"
    agg_size: float = 20.0       # max aggregate size for spacing check
    brc_ref: str = "A142"        # BRC fabric reference in oversite slab

    def __post_init__(self):
        errors = []
        if self.foot_w <= 0:
            errors.append(f"foot_w must be > 0, got {self.foot_w}")
        if self.foot_d <= 0:
            errors.append(f"foot_d must be > 0, got {self.foot_d}")
        if self.wall_t >= self.foot_w:
            errors.append(f"wall_t ({self.wall_t}) must be < foot_w ({self.foot_w})")
        if self.cover < 25.0:
            errors.append(f"cover {self.cover}mm < 25mm minimum for concrete in contact with ground")
        min_clear = max(self.bar_d, self.agg_size + 5.0)
        inner_w = self.foot_w - 2.0 * (self.cover + self.link_d)
        if self.n_bars > 1:
            gap = (inner_w - self.n_bars * self.bar_d) / (self.n_bars - 1)
            if gap < min_clear:
                errors.append(
                    f"Bar clear spacing {gap:.1f}mm < {min_clear:.0f}mm minimum "
                    f"({self.n_bars} bars D{self.bar_d:.0f} in {inner_w:.0f}mm inner width)"
                )
        if errors:
            raise ConfigError("StripFootingParams validation failed:\n  " + "\n  ".join(errors))

    @property
    def wall_x_left(self) -> float:
        if self.wall_x0 is not None:
            return self.wall_x0
        return (self.foot_w - self.wall_t) / 2.0

    @property
    def wall_x_right(self) -> float:
        return self.wall_x_left + self.wall_t

    @property
    def link_label(self) -> str:
        return f"D{self.link_d:.0f}-{self.link_mark}-{self.link_spacing:.0f}"

    @property
    def bar_label(self) -> str:
        return f"{self.n_bars} D{self.bar_d:.0f}-{self.bar_mark}"

    @property
    def min_clear_spacing(self) -> float:
        return max(self.bar_d, self.agg_size + 5.0)


@dataclass
class StripFootingModel:
    """Geometry model for a strip footing section."""
    params: StripFootingParams
    # Derived geometry (all at Y=0 = DPM/oversite slab top, X=0 = left edge of footing)
    # Below Y=0 is negative (foundation); above is wall
    bar_x_positions: List[float] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)

    @classmethod
    def create_model(cls, p: StripFootingParams) -> StripFootingModel:
        warnings = []
        # Bar positions inside footing width
        inner_w = p.foot_w - 2.0 * (p.cover + p.link_d)
        r = p.bar_d / 2.0
        if p.n_bars == 1:
            xs = [p.foot_w / 2.0]
        else:
            gap = (inner_w - p.n_bars * p.bar_d) / (p.n_bars - 1)
            x0 = p.cover + p.link_d + r
            xs = [x0 + i * (p.bar_d + gap) for i in range(p.n_bars)]

        if p.link_type not in ("U", "CLOSED"):
            warnings.append(f"link_type '{p.link_type}' not recognised; defaulting to 'U'")

        return cls(params=p, bar_x_positions=xs, warnings=warnings)


class StripFootingDrawingRenderer:
    """Renders strip footing + masonry wall section to DXF."""

    @staticmethod
    def render_section(
        model: StripFootingModel,
        dxf: DXFDocument,
        origin: Tuple[float, float] = (0.0, 0.0),
    ) -> None:
        """
        Draw strip footing section.
        Origin = left edge of footing at DPM/oversite slab top (Y=0).
        Below Y=0 is negative (foundation depth).
        """
        p = model.params
        ox, oy = origin

        foot_w, foot_d = p.foot_w, p.foot_d
        blind_t, slab_t, hc_h = p.blind_t, p.slab_t, p.hc_h
        wall_x0 = p.wall_x_left
        wall_x1 = p.wall_x_right
        wall_t_draw = 300.0   # height of wall drawn above DPM
        cover = p.cover

        # ── Footing concrete outline + hatch ──
        foot_pts = [
            (ox,          oy - foot_d),
            (ox + foot_w, oy - foot_d),
            (ox + foot_w, oy),
            (ox,          oy),
        ]
        dxf.add_polyline(foot_pts + [(ox, oy - foot_d)], layer="CONCRETE")
        dxf.add_hatch(foot_pts, pattern="ANSI31", scale=1.5, layer="HATCH")

        # ── Blinding ──
        blind_pts = [
            (ox,          oy - foot_d - blind_t),
            (ox + foot_w, oy - foot_d - blind_t),
            (ox + foot_w, oy - foot_d),
            (ox,          oy - foot_d),
        ]
        dxf.add_polyline(blind_pts + [(ox, oy - foot_d - blind_t)], layer="CONCRETE")
        dxf.add_hatch(blind_pts, pattern="ANSI37", scale=1.0, layer="HATCH")

        # ── Oversite slab (above footing / at DPM level) ──
        slab_pts = [
            (ox,          oy),
            (ox + foot_w, oy),
            (ox + foot_w, oy + slab_t),
            (ox,          oy + slab_t),
        ]
        dxf.add_polyline(slab_pts + [(ox, oy)], layer="CONCRETE")
        dxf.add_hatch(slab_pts, pattern="ANSI31", scale=1.5, layer="HATCH")

        # ── DPM line (at Y=0) ──
        dxf.add_line((ox, oy), (ox + foot_w, oy), layer="CENTRELINES", linetype="DASHED")

        # ── Masonry wall above DPM ──
        wall_pts = [
            (ox + wall_x0, oy + slab_t),
            (ox + wall_x1, oy + slab_t),
            (ox + wall_x1, oy + slab_t + wall_t_draw),
            (ox + wall_x0, oy + slab_t + wall_t_draw),
        ]
        dxf.add_polyline(wall_pts + [(ox + wall_x0, oy + slab_t)], layer="CONCRETE")
        dxf.add_hatch(wall_pts, pattern="ANSI37", scale=0.8, layer="HATCH")

        # ── Longitudinal bars in footing ──
        bar_r = p.bar_d / 2.0
        bar_y = oy - foot_d + cover + p.link_d + bar_r
        for bx in model.bar_x_positions:
            dxf.add_circle((ox + bx, bar_y), radius=bar_r, layer="REBAR_BOT")

        # ── U-bar / link ──
        lx0 = cover + p.link_d / 2.0
        lx1 = foot_w - cover - p.link_d / 2.0
        ly_bot = oy - foot_d + cover + p.link_d / 2.0
        if p.link_type == "U":
            # U-bar: two vertical legs + bottom horizontal
            dxf.add_polyline([
                (ox + lx0, oy - foot_d * 0.3),  # top of left leg (inside footing, below DPM)
                (ox + lx0, ly_bot),
                (ox + lx1, ly_bot),
                (ox + lx1, oy - foot_d * 0.3),
            ], layer="REBAR_LINKS")
        else:
            # Closed link
            dxf.add_polyline([
                (ox + lx0, ly_bot),
                (ox + lx1, ly_bot),
                (ox + lx1, oy - cover - p.link_d / 2.0),
                (ox + lx0, oy - cover - p.link_d / 2.0),
            ], layer="REBAR_LINKS", is_closed=True)

        # ── BRC fabric in slab ──
        brc_y = oy + slab_t - 50.0  # 50mm below slab top
        dxf.add_line((ox + 20.0, brc_y), (ox + foot_w - 20.0, brc_y), layer="FABRIC")

        # ── Annotations ──
        right_x = ox + foot_w + 80.0
        dxf.add_text(p.bar_label, (right_x, bar_y), height=2.5, layer="ANNOTATIONS")
        dxf.add_line((ox + foot_w * 0.7, bar_y), (right_x - 5.0, bar_y), layer="ANNOTATIONS")
        dxf.add_text(p.link_label, (right_x, bar_y + 30.0), height=2.5, layer="ANNOTATIONS")
        dxf.add_text(f"{p.brc_ref} BRC", (right_x, brc_y), height=2.5, layer="ANNOTATIONS")
        if model.warnings:
            for i, w in enumerate(model.warnings):
                dxf.add_text(f"[WARN] {w}", (ox, oy - foot_d - blind_t - 60.0 - i * 15.0), height=2.0, layer="ANNOTATIONS")

        # ── Dimensions ──
        DimensionRenderer.render_linear_dimension_h(
            dxf, (ox, oy - foot_d - blind_t - 80.0), (ox + foot_w, oy - foot_d - blind_t - 80.0),
            offset=-30.0, text=f"{foot_w:.0f}"
        )
        DimensionRenderer.render_aligned_dimension(
            dxf, (ox - 80.0, oy - foot_d), (ox - 80.0, oy),
            offset=-30.0, text=f"{foot_d:.0f}"
        )

        dxf.add_text(f"STRIP FOOTING SECTION — {p.name}", (ox, oy - foot_d - blind_t - 130.0), height=3.5, layer="ANNOTATIONS")

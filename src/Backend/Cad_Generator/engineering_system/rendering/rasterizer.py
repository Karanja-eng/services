"""
DXF Rasterizer using ezdxf's built-in drawing backend (Matplotlib + SVG).

Supports:
- DXF to PNG (file & in-memory bytes)
- DXF to SVG (file & string)
- Batch rendering
- Automatic drawing extents computation and tight cropping
"""
from __future__ import annotations

import io
import os
from typing import Dict, Iterable, List, Optional, Union

import ezdxf
from ezdxf import bbox as ezdxf_bbox
from ezdxf.document import Drawing
from ezdxf.addons.drawing import Frontend, RenderContext
from ezdxf.addons.drawing.config import Configuration, BackgroundPolicy, ColorPolicy
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf.addons.drawing.svg import SVGBackend
from ezdxf.addons.drawing.layout import Page, Units, Margins

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt


def _load_doc(dxf_source: Union[str, Drawing]) -> Drawing:
    if isinstance(dxf_source, Drawing):
        return dxf_source
    return ezdxf.readfile(str(dxf_source))


class DXFRasterizer:
    """Renders DXF documents to PNG or SVG using ezdxf.addons.drawing."""

    @staticmethod
    def _build_config(bg: str = "#FFFFFF") -> Configuration:
        is_light = bg.upper() in ("#FFFFFF", "WHITE", "#FFF")
        return Configuration(
            background_policy=BackgroundPolicy.WHITE if is_light else BackgroundPolicy.BLACK,
            color_policy=ColorPolicy.BLACK if is_light else ColorPolicy.WHITE,
        )

    @classmethod
    def dxf_to_png_bytes(
        cls,
        dxf_source: Union[str, Drawing],
        dpi: int = 150,
        bg: str = "#FFFFFF",
        margin_frac: float = 0.04,
    ) -> bytes:
        """Render a DXF file or Drawing to in-memory PNG bytes with tight extents cropping."""
        doc = _load_doc(dxf_source)
        msp = doc.modelspace()

        fig = plt.figure(figsize=(10, 7), dpi=dpi)
        ax = fig.add_axes([0, 0, 1, 1])
        ax.set_facecolor(bg)
        fig.patch.set_facecolor(bg)
        try:
            ctx = RenderContext(doc)
            out = MatplotlibBackend(ax)
            cfg = cls._build_config(bg=bg)
            Frontend(ctx, out, config=cfg).draw_layout(msp, finalize=True)

            # Auto-crop to drawing extents
            ext = ezdxf_bbox.extents(msp)
            if ext.has_data:
                w = max(ext.size.x, 1.0)
                h = max(ext.size.y, 1.0)
                pad_x = w * margin_frac
                pad_y = h * margin_frac
                ax.set_xlim(ext.extmin.x - pad_x, ext.extmax.x + pad_x)
                ax.set_ylim(ext.extmin.y - pad_y, ext.extmax.y + pad_y)
            ax.set_aspect("equal", adjustable="box")
            ax.axis("off")

            buf = io.BytesIO()
            fig.savefig(buf, format="png", dpi=dpi, facecolor=bg, bbox_inches="tight", pad_inches=0.05)
            return buf.getvalue()
        finally:
            plt.close(fig)

    @classmethod
    def dxf_to_png(
        cls,
        dxf_source: Union[str, Drawing],
        out_png_path: str,
        dpi: int = 150,
        bg: str = "#FFFFFF",
    ) -> str:
        """Render a DXF file or Drawing to a PNG file on disk."""
        png_bytes = cls.dxf_to_png_bytes(dxf_source, dpi=dpi, bg=bg)
        parent = os.path.dirname(os.path.abspath(out_png_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(out_png_path, "wb") as f:
            f.write(png_bytes)
        return out_png_path

    @classmethod
    def dxf_to_svg_string(
        cls,
        dxf_source: Union[str, Drawing],
        bg: str = "#FFFFFF",
        width_mm: float = 297.0,
        height_mm: float = 210.0,
    ) -> str:
        """Render a DXF file or Drawing to an SVG string."""
        doc = _load_doc(dxf_source)
        msp = doc.modelspace()
        ctx = RenderContext(doc)
        backend = SVGBackend()
        cfg = cls._build_config(bg=bg)
        Frontend(ctx, backend, config=cfg).draw_layout(msp, finalize=True)
        page = Page(width_mm, height_mm, Units.mm, Margins.all(5))
        return backend.get_string(page)

    @classmethod
    def dxf_to_svg(
        cls,
        dxf_source: Union[str, Drawing],
        out_svg_path: str,
        bg: str = "#FFFFFF",
    ) -> str:
        """Render a DXF file or Drawing to an SVG file on disk."""
        svg_str = cls.dxf_to_svg_string(dxf_source, bg=bg)
        parent = os.path.dirname(os.path.abspath(out_svg_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(out_svg_path, "w", encoding="utf-8") as f:
            f.write(svg_str)
        return out_svg_path

    @classmethod
    def batch_render(
        cls,
        dxf_paths: Iterable[str],
        out_dir: str,
        fmt: str = "png",
        dpi: int = 150,
        bg: str = "#FFFFFF",
    ) -> Dict[str, str]:
        """Batch-render multiple DXF files to PNG or SVG in ``out_dir``."""
        os.makedirs(out_dir, exist_ok=True)
        fmt_clean = fmt.lower().lstrip(".")
        if fmt_clean not in ("png", "svg"):
            raise ValueError(f"Unsupported render format '{fmt}'. Expected 'png' or 'svg'.")
        outputs: Dict[str, str] = {}
        for path in dxf_paths:
            stem = os.path.splitext(os.path.basename(path))[0]
            out_path = os.path.join(out_dir, f"{stem}.{fmt_clean}")
            if fmt_clean == "png":
                cls.dxf_to_png(path, out_path, dpi=dpi, bg=bg)
            else:
                cls.dxf_to_svg(path, out_path, bg=bg)
            outputs[path] = out_path
        return outputs


dxf_to_png = DXFRasterizer.dxf_to_png
dxf_to_png_bytes = DXFRasterizer.dxf_to_png_bytes
dxf_to_svg = DXFRasterizer.dxf_to_svg
dxf_to_svg_string = DXFRasterizer.dxf_to_svg_string
batch_render = DXFRasterizer.batch_render

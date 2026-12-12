"""DXF -> SVG renderer for the Fundi Studio BIM mobile view.

Only Floor Plan content is emitted: walls, openings, columns, dimensions and
room labels. 3D entities and rendering layers are skipped.

Coordinates are written exactly as they appear in the DXF. DXF is Y-up and SVG
is Y-down, so all geometry sits inside <g transform="scale(1,-1)"> and the
viewBox is expressed in the flipped space. Text is counter-flipped locally.
"""
from __future__ import annotations

import math
import re
from html import escape
from typing import Iterable, Optional

import ezdxf
from ezdxf.entities import DXFGraphic

INCLUDE_LAYER = re.compile(
    r"(wall|opening|door|window|column|col\b|dim|room|space|label|text|grid)", re.I
)
EXCLUDE_LAYER = re.compile(
    r"(3d|render|material|texture|light|camera|viewport|defpoints|hatch_fill|furniture_3d)",
    re.I,
)
SKIP_TYPES = {"3DFACE", "MESH", "3DSOLID", "BODY", "REGION", "SURFACE", "POLYLINE3D", "LIGHT"}

LAYER_STYLE = [
    (re.compile(r"wall", re.I), ("#1b1b1b", 2.0)),
    (re.compile(r"column|col\b", re.I), ("#7a1f1f", 1.6)),
    (re.compile(r"door|window|opening", re.I), ("#0b5cad", 1.2)),
    (re.compile(r"dim", re.I), ("#2e7d32", 0.8)),
    (re.compile(r"grid", re.I), ("#999999", 0.5)),
]


def layer_allowed(name: str) -> bool:
    return bool(INCLUDE_LAYER.search(name)) and not EXCLUDE_LAYER.search(name)


def _style(layer: str) -> tuple[str, float]:
    for rx, st in LAYER_STYLE:
        if rx.search(layer):
            return st
    return ("#333333", 1.0)


def _n(v: float) -> str:
    s = f"{v:.3f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


class _Bounds:
    def __init__(self) -> None:
        self.x0 = self.y0 = math.inf
        self.x1 = self.y1 = -math.inf

    def add(self, x: float, y: float) -> None:
        self.x0, self.x1 = min(self.x0, x), max(self.x1, x)
        self.y0, self.y1 = min(self.y0, y), max(self.y1, y)

    @property
    def empty(self) -> bool:
        return self.x0 > self.x1


def _arc_path(cx, cy, r, a0, a1) -> str:
    a0r, a1r = math.radians(a0), math.radians(a1)
    if a1 <= a0:
        a1r += 2 * math.pi
    sx, sy = cx + r * math.cos(a0r), cy + r * math.sin(a0r)
    ex, ey = cx + r * math.cos(a1r), cy + r * math.sin(a1r)
    large = 1 if (a1r - a0r) > math.pi else 0
    # DXF arcs are CCW in Y-up space; inside scale(1,-1) group sweep-flag 1 is CCW.
    return f"M{_n(sx)} {_n(sy)}A{_n(r)} {_n(r)} 0 {large} 1 {_n(ex)} {_n(ey)}"


def _text(x, y, h, content, color, b: _Bounds, rot=0.0, anchor="start") -> str:
    b.add(x, y)
    b.add(x + len(content) * h * 0.6, y + h)
    rot_attr = f" rotate({_n(-rot)})" if rot else ""
    return (
        f'<text transform="translate({_n(x)} {_n(y)}) scale(1,-1){rot_attr}" '
        f'font-size="{_n(h)}" fill="{color}" text-anchor="{anchor}" '
        f'font-family="sans-serif">{escape(content)}</text>'
    )


def _render_entity(e: DXFGraphic, b: _Bounds, depth: int = 0) -> Iterable[str]:
    t = e.dxftype()
    if t in SKIP_TYPES:
        return
    layer = e.dxf.layer
    # Entities inside blocks inherit the INSERT's layer when on layer "0".
    color, w = _style(layer)
    attrs = f'stroke="{color}" stroke-width="{_n(w)}" fill="none" vector-effect="non-scaling-stroke" data-layer="{escape(layer)}"'

    if t == "LINE":
        (x1, y1, _), (x2, y2, _) = e.dxf.start, e.dxf.end
        b.add(x1, y1); b.add(x2, y2)
        yield f'<line x1="{_n(x1)}" y1="{_n(y1)}" x2="{_n(x2)}" y2="{_n(y2)}" {attrs}/>'
    elif t == "LWPOLYLINE":
        pts = [(p[0], p[1]) for p in e.get_points("xy")]
        if len(pts) < 2:
            return
        for x, y in pts:
            b.add(x, y)
        tag = "polygon" if e.closed else "polyline"
        yield f'<{tag} points="{" ".join(f"{_n(x)},{_n(y)}" for x, y in pts)}" {attrs}/>'
    elif t == "CIRCLE":
        cx, cy, _ = e.dxf.center
        r = e.dxf.radius
        b.add(cx - r, cy - r); b.add(cx + r, cy + r)
        yield f'<circle cx="{_n(cx)}" cy="{_n(cy)}" r="{_n(r)}" {attrs}/>'
    elif t == "ARC":
        cx, cy, _ = e.dxf.center
        r = e.dxf.radius
        b.add(cx - r, cy - r); b.add(cx + r, cy + r)
        yield f'<path d="{_arc_path(cx, cy, r, e.dxf.start_angle, e.dxf.end_angle)}" {attrs}/>'
    elif t == "TEXT":
        x, y, _ = e.dxf.insert
        yield _text(x, y, e.dxf.height or 250, e.dxf.text, "#111", b, e.dxf.get("rotation", 0))
    elif t == "MTEXT":
        x, y, _ = e.dxf.insert
        yield _text(x, y, e.dxf.get("char_height", 250), e.plain_text().replace("\n", " "), "#111", b)
    elif t == "DIMENSION":
        yield from _render_dimension(e, b, attrs)
    elif t == "INSERT" and depth < 3:
        try:
            for ve in e.virtual_entities():
                if ve.dxf.layer == "0":
                    ve.dxf.layer = layer
                yield from _render_entity(ve, b, depth + 1)
        except Exception:
            return


def _render_dimension(e, b: _Bounds, attrs: str) -> Iterable[str]:
    try:
        p1, p2 = e.dxf.defpoint2, e.dxf.defpoint3
    except Exception:
        return
    (x1, y1, _), (x2, y2, _) = p1, p2
    b.add(x1, y1); b.add(x2, y2)
    yield f'<line x1="{_n(x1)}" y1="{_n(y1)}" x2="{_n(x2)}" y2="{_n(y2)}" {attrs}/>'
    label = e.dxf.get("text", "") or ""
    if not label or label == "<>":
        label = f"{round(math.hypot(x2 - x1, y2 - y1))}"
    yield _text((x1 + x2) / 2, (y1 + y2) / 2, 200, label, "#2e7d32", b, anchor="middle")


def dxf_to_svg(doc, *, max_entities: int = 200_000) -> str:
    """Render the modelspace of an ezdxf document to an SVG string."""
    allowed = {l.dxf.name for l in doc.layers if layer_allowed(l.dxf.name)}
    frozen = {l.dxf.name for l in doc.layers if l.is_frozen() or l.is_off()}
    b = _Bounds()
    parts: list[str] = []
    for i, e in enumerate(doc.modelspace()):
        if i >= max_entities:
            break
        if e.dxf.layer not in allowed or e.dxf.layer in frozen:
            continue
        parts.extend(_render_entity(e, b))

    if b.empty:
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>'
    pad = max(b.x1 - b.x0, b.y1 - b.y0) * 0.02 + 1
    vx, vy = b.x0 - pad, -(b.y1 + pad)
    vw, vh = (b.x1 - b.x0) + 2 * pad, (b.y1 - b.y0) + 2 * pad
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{_n(vx)} {_n(vy)} {_n(vw)} {_n(vh)}" '
        f'preserveAspectRatio="xMidYMid meet" data-width="{_n(vw)}" data-height="{_n(vh)}">'
        f'<g transform="scale(1,-1)">{"".join(parts)}</g></svg>'
    )


def load_dxf(path: str, storey_id: Optional[str] = None):
    return ezdxf.readfile(path)

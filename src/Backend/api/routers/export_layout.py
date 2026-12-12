"""POST /api/bim/export-layout : composite sheet views into an exact-scale PDF or DXF.

Sheet coordinates from the client are mm with a TOP-left origin; they are flipped here.
Views are rendered straight to vectors (no SVG step), so scale and lineweight stay exact.
"""
from __future__ import annotations

import io
from dataclasses import dataclass, field
from typing import Literal, Protocol

import ezdxf
from ezdxf import path as ezpath, units
from ezdxf.document import Drawing
from ezdxf.render import hatching
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

SHEETS = {"A0": (1189, 841), "A1": (841, 594), "A2": (594, 420)}
MARGIN, BINDING = 10, 25
TB_W, TB_H = 180, 50
LABEL_H = 10
FONT, CAP = "Helvetica", 0.718
DEFAULT_LW = 25  # 1/100 mm


class Frame(BaseModel):
    viewId: str
    viewType: Literal["floorPlan", "section", "elevation", "detail"]
    name: str
    scale: int = Field(gt=0)
    x: float
    y: float
    w: float = Field(gt=0)
    h: float = Field(gt=0)


class Layout(BaseModel):
    size: Literal["A0", "A1", "A2"]
    number: int
    title: str
    date: str
    revision: str
    frames: list[Frame]


class Project(BaseModel):
    name: str
    client: str
    location: str
    drawnBy: str = ""
    checkedBy: str = ""
    approvedBy: str = ""
    ncaRegistrationNumber: str = ""


class LayoutSource(Protocol):
    """Implement against the real database and view generators.

    Both getters must raise KeyError when not found AND when the caller may not access it.
    view_dxf must call generate-elevation / cut-section / floor-plan according to viewType.
    """

    def project(self, project_id: str) -> Project: ...
    def layout(self, project_id: str, layout_id: str) -> Layout: ...
    def view_dxf(self, project_id: str, frame: Frame) -> Drawing: ...


def get_layout_source() -> LayoutSource:
    raise HTTPException(501, "LayoutSource is not wired up")


@dataclass
class Line:
    points: list[tuple[float, float]]
    layer: str
    lw: int
    dash: str = "CONTINUOUS"


@dataclass
class Fill:
    loops: list[list[tuple[float, float]]]
    layer: str


@dataclass
class Text:
    value: str
    x: float
    y: float
    height: float
    angle: float
    align: str  # LEFT | CENTER | RIGHT
    valign: str  # BASELINE | MIDDLE | TOP | BOTTOM
    layer: str


@dataclass
class View:
    frame: Frame
    prims: list = field(default_factory=list)  # coordinates in real-world mm
    bbox: tuple[float, float, float, float] = (0, 0, 0, 0)

    def origin(self, page_h: float) -> tuple[float, float]:
        """Paper position (bottom-left origin) of model point (0, 0), centring the view."""
        f, s = self.frame, self.frame.scale
        x0, y0, x1, y1 = self.bbox
        cx = f.x + f.w / 2
        cy = page_h - (f.y + (f.h - LABEL_H) / 2)
        return cx - (x0 + x1) / 2 / s, cy - (y0 + y1) / 2 / s


def _walk(entities, doc: Drawing, k: float, parent=None):
    """Flatten DXF entities into primitives. parent = (layer, lineweight, linetype) of a block."""
    for e in entities:
        kind = e.dxftype()
        layer = e.dxf.layer
        if parent and layer == "0":
            layer = parent[0]
        rec = doc.layers.get(layer) if layer in doc.layers else None
        if rec is not None and (rec.is_off() or rec.is_frozen() or not rec.dxf.get("plot", 1)):
            continue
        if e.dxf.get("invisible", 0):
            continue

        lw = e.dxf.get("lineweight", -1)
        if lw == -2:
            lw = parent[1] if parent else DEFAULT_LW
        if lw == -1:
            lw = rec.dxf.get("lineweight", -3) if rec is not None else -3
        if lw < 0:
            lw = DEFAULT_LW
        lt = e.dxf.get("linetype", "BYLAYER").upper()
        if lt == "BYBLOCK":
            lt = parent[2] if parent else "CONTINUOUS"
        if lt == "BYLAYER":
            lt = rec.dxf.get("linetype", "CONTINUOUS").upper() if rec is not None else "CONTINUOUS"

        def pt(v):
            return (v.x * k, v.y * k)

        if kind in ("INSERT", "DIMENSION", "LEADER", "MULTILEADER"):
            yield from _walk(e.virtual_entities(), doc, k, (layer, lw, lt))
            if kind == "INSERT":
                yield from _walk(e.attribs, doc, k, (layer, lw, lt))
        elif kind in ("LINE", "LWPOLYLINE", "POLYLINE", "CIRCLE", "ARC", "ELLIPSE", "SPLINE"):
            p = ezpath.make_path(e)
            for sub in p.sub_paths():
                pts = [pt(v) for v in sub.flattening(0.1 / k)]
                if len(pts) > 1:
                    yield Line(pts, layer, lw, lt)
        elif kind == "HATCH":
            if e.dxf.solid_fill:
                loops = [[pt(v) for v in p.flattening(0.1 / k)] for p in ezpath.from_hatch(e)]
                yield Fill(loops, layer)
            else:
                for start, end in hatching.hatch_entity(e):
                    yield Line([pt(start), pt(end)], layer, lw)
        elif kind in ("SOLID", "TRACE"):
            yield Fill([[pt(v) for v in e.wcs_vertices()]], layer)
        elif kind in ("TEXT", "ATTRIB"):
            if kind == "ATTRIB" and e.is_invisible:
                continue
            align, p1, _ = e.get_placement()
            name = align.name
            h = "CENTER" if "CENTER" in name or name == "MIDDLE" else "RIGHT" if "RIGHT" in name else "LEFT"
            v = "TOP" if name.startswith("TOP") else "MIDDLE" if "MIDDLE" in name else \
                "BOTTOM" if name.startswith("BOTTOM") else "BASELINE"
            yield Text(e.plain_text(), *pt(p1), e.dxf.height * k, e.dxf.get("rotation", 0), h, v, layer)
        elif kind == "MTEXT":
            ap = e.dxf.get("attachment_point", 1)
            h = ("LEFT", "CENTER", "RIGHT")[(ap - 1) % 3]
            row = (ap - 1) // 3
            lines = e.plain_text().split("\n")
            height = e.dxf.char_height * k
            step = height * 1.67
            angle = e.get_rotation()
            up = ezdxf.math.Vec2.from_deg_angle(angle + 90)
            x, y = pt(e.dxf.insert)
            shift = (0, step * (len(lines) - 1) / 2, step * (len(lines) - 1))[row]
            for i, line in enumerate(lines):
                o = shift - i * step
                yield Text(line, x + up.x * o, y + up.y * o, height, angle, h,
                           ("TOP", "MIDDLE", "BOTTOM")[row], layer)
        elif kind != "POINT":
            # Never drop linework silently from a construction drawing.
            raise ValueError(f"unsupported DXF entity {kind} on layer {layer}")


def _bbox(prims):
    xs, ys = [], []
    for p in prims:
        if isinstance(p, Line):
            pts = p.points
        elif isinstance(p, Fill):
            pts = [q for loop in p.loops for q in loop]
        else:
            w = stringWidth(p.value, FONT, p.height / CAP)
            left = {"LEFT": 0, "CENTER": -w / 2, "RIGHT": -w}[p.align]
            base = {"BASELINE": 0, "BOTTOM": 0, "MIDDLE": -p.height / 2, "TOP": -p.height}[p.valign]
            o = ezdxf.math.Vec2(p.x, p.y)
            pts = [o + ezdxf.math.Vec2(dx, dy).rotate_deg(p.angle)
                   for dx in (left, left + w) for dy in (base, base + p.height)]
        for x, y in pts:
            xs.append(x)
            ys.append(y)
    if not xs:
        raise ValueError("view has nothing to plot")
    return min(xs), min(ys), max(xs), max(ys)


def load_view(frame: Frame, doc: Drawing) -> View:
    code = doc.header.get("$INSUNITS", 0)
    k = units.conversion_factor(code, units.MM) if code else 1.0  # unitless = mm
    prims = list(_walk(doc.modelspace(), doc, k))
    view = View(frame, prims, _bbox(prims))
    x0, y0, x1, y1 = view.bbox
    w, h = (x1 - x0) / frame.scale, (y1 - y0) / frame.scale
    if w > frame.w + 0.01 or h > frame.h - LABEL_H + 0.01:
        # Scale-to-fit is off, and clipping would lose work: refuse instead.
        raise ValueError(f"'{frame.name}' needs {w:.0f} x {h:.0f} mm at 1:{frame.scale}; "
                         f"frame allows {frame.w:.0f} x {frame.h - LABEL_H:.0f} mm")
    return view


def sheet_furniture(layout: Layout, project: Project):
    """Border, title block and view captions in paper mm, bottom-left origin."""
    W, H = SHEETS[layout.size]
    out: list = []

    def rect(x, y, w, h, lw):
        out.append(Line([(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)], "SHEET", lw))

    def text(value, x, y, height, max_w, align="LEFT"):
        width = stringWidth(value, FONT, height / CAP)
        if width > max_w:  # shrink long names to stay inside their cell
            height *= max_w / width
        out.append(Text(value, x, y, height, 0, align, "BASELINE", "SHEET"))

    rect(BINDING, MARGIN, W - BINDING - MARGIN, H - 2 * MARGIN, 70)
    scales = {f.scale for f in layout.frames}
    scale = "-" if not scales else f"1:{scales.pop()}" if len(scales) == 1 else "AS SHOWN"
    cells = [
        ("PROJECT TITLE", project.name), ("DRAWING TITLE", layout.title),
        ("CLIENT NAME", project.client), ("PROJECT LOCATION", project.location),
        ("DRAWING NUMBER", f"{layout.number:02d}"), ("SCALE", scale),
        ("DATE", layout.date), ("REVISION", layout.revision),
        ("DRAWN BY", project.drawnBy), ("CHECKED BY", project.checkedBy),
        ("APPROVED BY", project.approvedBy),
        ("NCA REGISTRATION NUMBER", project.ncaRegistrationNumber),
    ]
    x0, y_top = W - MARGIN - TB_W, MARGIN + TB_H
    cw, ch = TB_W / 2, TB_H / 6
    for i, (label, value) in enumerate(cells):
        x, y = x0 + (i % 2) * cw, y_top - (i // 2 + 1) * ch
        rect(x, y, cw, ch, 25)
        text(label, x + 1.5, y + ch - 2.6, 1.5, cw - 3)
        text(value, x + 1.5, y + 1.4, 2.5, cw - 3)
    rect(x0, MARGIN, TB_W, TB_H, 50)
    for f in layout.frames:
        text(f"{f.name.upper()} 1:{f.scale}", f.x + f.w / 2, H - f.y - f.h + 3, 3.5, f.w, "CENTER")
    return out


def _dash(name: str) -> list[float]:
    if "CENTER" in name or "DASHDOT" in name:
        return [8, 2, 1, 2]
    if "HIDDEN" in name or "DASH" in name:
        return [3, 1.5]
    if "DOT" in name:
        return [0.5, 1.5]
    return []


def _draw(c: canvas.Canvas, prims, s: float, ox: float, oy: float):
    def P(x, y):
        return (ox + x / s) * mm, (oy + y / s) * mm

    for p in prims:
        if isinstance(p, Text):
            c.saveState()
            c.translate(*P(p.x, p.y))
            c.rotate(p.angle)
            h = p.height / s
            c.setFont(FONT, h / CAP * mm)
            dy = {"BASELINE": 0, "BOTTOM": 0, "MIDDLE": -h / 2, "TOP": -h}[p.valign] * mm
            {"LEFT": c.drawString, "CENTER": c.drawCentredString, "RIGHT": c.drawRightString}[p.align](0, dy, p.value)
            c.restoreState()
            continue
        path = c.beginPath()
        for pts in (p.loops if isinstance(p, Fill) else [p.points]):
            path.moveTo(*P(*pts[0]))
            for q in pts[1:]:
                path.lineTo(*P(*q))
            if isinstance(p, Fill):
                path.close()
        if isinstance(p, Fill):
            c.drawPath(path, stroke=0, fill=1)  # even-odd keeps holes
        else:
            c.setLineWidth(p.lw / 100 * mm)
            c.setDash([d * mm for d in _dash(p.dash)])
            c.drawPath(path, stroke=1, fill=0)


def render_pdf(layout: Layout, project: Project, views: list[View]) -> bytes:
    W, H = SHEETS[layout.size]
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(W * mm, H * mm))
    c.setStrokeGray(0)
    c.setFillGray(0)
    c.setTitle(f"Drawing {layout.number:02d} - {layout.title}")
    for v in views:
        _draw(c, v.prims, v.frame.scale, *v.origin(H))
    _draw(c, sheet_furniture(layout, project), 1, 0, 0)
    c.showPage()
    c.save()
    return buf.getvalue()


def _emit(space, doc: Drawing, prims):
    for p in prims:
        if p.layer not in doc.layers:
            doc.layers.add(p.layer, color=7)  # black on white paper
        attr = {"layer": p.layer, "color": 7}
        if isinstance(p, Line):
            dash = _dash(p.dash)
            lt = "CENTER" if len(dash) == 4 else "DOT" if dash[:1] == [0.5] else "DASHED" if dash else "CONTINUOUS"
            lw = min(ezdxf.lldxf.const.VALID_DXF_LINEWEIGHTS, key=lambda v: abs(v - p.lw))
            space.add_lwpolyline(p.points, dxfattribs={**attr, "lineweight": lw, "linetype": lt})
        elif isinstance(p, Fill):
            hatch = space.add_hatch(color=7, dxfattribs={"layer": p.layer})
            for loop in p.loops:
                hatch.paths.add_polyline_path(loop, is_closed=True)
        else:
            align = {"BASELINE": "", "BOTTOM": "BOTTOM_", "MIDDLE": "MIDDLE_", "TOP": "TOP_"}[p.valign]
            key = align + p.align if align else p.align
            t = space.add_text(p.value, height=p.height, rotation=p.angle, dxfattribs=attr)
            t.set_placement((p.x, p.y), align=ezdxf.enums.TextEntityAlignment[key])


def render_dxf(layout: Layout, project: Project, views: list[View]) -> bytes:
    """Modelspace is the sheet in paper mm. Each view is a block in real mm, inserted at 1/scale."""
    H = SHEETS[layout.size][1]
    doc = ezdxf.new("R2010", setup=True)
    doc.units = units.MM
    doc.header["$LWDISPLAY"] = 1
    msp = doc.modelspace()
    for i, v in enumerate(views, 1):
        block = doc.blocks.new(f"VIEW_{i:02d}")
        _emit(block, doc, v.prims)
        s = 1 / v.frame.scale
        msp.add_blockref(block.name, v.origin(H), dxfattribs={"xscale": s, "yscale": s, "zscale": s})
    _emit(msp, doc, sheet_furniture(layout, project))
    out = io.StringIO()
    doc.write(out)
    return out.getvalue().encode(doc.output_encoding, errors="dxfreplace")


class ExportRequest(BaseModel):
    project_id: str
    layout_id: str
    format: Literal["pdf", "dxf"]


router = APIRouter()


@router.post("/api/bim/export-layout")
def export_layout(req: ExportRequest, source: LayoutSource = Depends(get_layout_source)):
    try:
        project = source.project(req.project_id)
        layout = source.layout(req.project_id, req.layout_id)
    except KeyError:
        raise HTTPException(404, "project or layout not found")
    W, H = SHEETS[layout.size]
    try:
        for f in layout.frames:
            if f.x < BINDING or f.y < MARGIN or f.x + f.w > W - MARGIN or f.y + f.h > H - MARGIN:
                raise ValueError(f"'{f.name}' is outside the sheet border")
            if f.x + f.w > W - MARGIN - TB_W and f.y + f.h > H - MARGIN - TB_H:
                raise ValueError(f"'{f.name}' overlaps the title block")
        views = [load_view(f, source.view_dxf(req.project_id, f)) for f in layout.frames]
        render = render_pdf if req.format == "pdf" else render_dxf
        data = render(layout, project, views)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    media = "application/pdf" if req.format == "pdf" else "application/dxf"
    name = f"drawing-{layout.number:02d}.{req.format}"
    return Response(data, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"'})

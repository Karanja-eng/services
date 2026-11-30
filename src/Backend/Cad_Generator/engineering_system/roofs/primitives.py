"""
primitives.py -- Shared drawing primitives for roof template library.

All geometry in millimetres (model space 1:1).
Drawing scale is annotation-only; dimensions in model space are actual size.

SECTION CONVENTION:
  When a cross-section cuts through a timber member:
  - The member section is shown as a RECTANGLE perpendicular to the member axis.
  - For a rafter (runs along slope): section cut → 100×50 rectangle 
    with faces parallel/perpendicular to the slope.
  - For a purlin (runs along ridge, horizontal): section cut → 150×63
    rectangle with faces horizontal and vertical.
  - Do NOT draw rafters as long parallelograms -- that is a side elevation,
    not a section cut.

COORDINATE SYSTEM:
  Origin: bottom of left wall / left bearing point at Y=0.
  +X right, +Y up.
  Wall plate top = Y=0 in most templates (simplifies member placement).
"""

import math
import ezdxf
from ezdxf.enums import TextEntityAlignment

# -- Standard text heights (model space mm, for 1:20 to 1:50 plots) ------
TH_TITLE  = 350.0   # drawing title
TH_HEAD   = 250.0   # section label / sub-heading
TH_LABEL  = 120.0   # member annotation
TH_DIM    = 100.0   # dimension text
TH_NOTE   =  90.0   # small notes
TH_SMALL  =  75.0   # gauge tables, small text

# -- Dimension geometry ----------------------------------------------------
DIM_TICK_H   = 80.0    # extension line overshoot each side of dim line
DIM_TICK_OBL = 0.35    # oblique tick half-length as fraction of tick height
DIM_TEXT_GAP = 50.0    # gap from dim line to text baseline
ANN_ARROW_L  = 80.0    # leader arrowhead length
ANN_ARROW_W  = 24.0    # leader arrowhead half-width

# -- Line weights (100ths mm per DXF spec) --------------------------------
LW_THICK  = 50    # 0.50mm -- main outlines
LW_MED    = 25    # 0.25mm -- secondary outlines, hatches
LW_THIN   = 13    # 0.13mm -- construction, hatch, dim
LW_XTHICK = 70    # 0.70mm -- section cuts (cut plane)

# -- Hatch scales ---------------------------------------------------------
HS_TIMBER   = 60.0
HS_MASONRY  = 70.0
HS_STEEL    = 20.0
HS_CONCRETE = 70.0
HS_INSUL    = 50.0
HS_EARTH    = 80.0

# -- Break-line geometry ---------------------------------------------------
BRK_AMP = 40.0   # notch amplitude (perpendicular offset)
BRK_D   = 50.0   # notch half-width (along break line)


# ═══════════════════════════════════════════════════════════════════════════
# DOCUMENT SETUP
# ═══════════════════════════════════════════════════════════════════════════

def new_doc(title="ROOF DETAIL"):
    """Create a new DXF R2010 document with all standard layers."""
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"]    = 4   # mm
    doc.header["$MEASUREMENT"] = 1   # metric
    doc.header["$LUNITS"]      = 2   # decimal

    _make_layers(doc)
    return doc, doc.modelspace()


def _make_layers(doc):
    def add(name, color, lw=LW_THIN):
        lyr = (doc.layers.add(name)
               if name not in doc.layers
               else doc.layers.get(name))
        lyr.color      = color
        lyr.lineweight = lw

    # Structural outlines
    add("OUTLINE",       7, LW_THICK)    # black, thick
    add("OUTLINE-MED",   7, LW_MED)
    add("OUTLINE-THIN",  7, LW_THIN)
    add("SECTION-CUT",   7, LW_XTHICK)  # section cut plane

    # Material hatches -- each on own layer, muted colour
    add("HATCH-TIMBER",   33, LW_THIN)   # warm brown index
    add("HATCH-MASONRY",   8, LW_THIN)   # mid grey
    add("HATCH-CONCRETE",  8, LW_THIN)
    add("HATCH-STEEL",     9, LW_THIN)
    add("HATCH-INSUL",     4, LW_THIN)   # cyan
    add("HATCH-FELT",    252, LW_THIN)   # dark grey
    add("HATCH-EARTH",    34, LW_THIN)   # olive

    # Special elements
    add("DPM",             4, LW_MED)    # cyan -- vapour/waterproof layer
    add("BREAKLINE",       5, LW_THIN)   # blue
    add("CENTRELINE",      1, LW_THIN)   # red -- centre lines
    add("DIM",             2, LW_THIN)   # yellow
    add("ANN",             3, LW_MED)    # green
    add("TITLE",           7, LW_MED)
    add("GRID",            8, LW_THIN)   # grey -- reference grid


# ═══════════════════════════════════════════════════════════════════════════
# RAW ENTITY HELPERS
# ═══════════════════════════════════════════════════════════════════════════

def ln(msp, p1, p2, lyr="OUTLINE"):
    msp.add_line(p1, p2, dxfattribs={"layer": lyr})


def poly(msp, pts, lyr="OUTLINE", closed=False):
    msp.add_lwpolyline(pts, dxfattribs={"layer": lyr, "closed": closed})


def rect(msp, x0, y0, x1, y1, lyr="OUTLINE"):
    poly(msp, [(x0,y0),(x1,y0),(x1,y1),(x0,y1)], lyr, closed=True)


def arc(msp, cx, cy, r, a1_deg, a2_deg, lyr="OUTLINE"):
    msp.add_arc((cx, cy), r, a1_deg, a2_deg, dxfattribs={"layer": lyr})


def circle(msp, cx, cy, r, lyr="OUTLINE"):
    msp.add_circle((cx, cy), r, dxfattribs={"layer": lyr})


def txt(msp, text, x, y, ht=TH_LABEL, lyr="ANN", rot=0.0,
        align=TextEntityAlignment.LEFT):
    t = msp.add_text(text, height=ht,
                     dxfattribs={"layer": lyr, "rotation": rot})
    t.set_placement((x, y), align=align)
    return t


def solid_fill(msp, pts4, lyr="ANN"):
    """Filled solid (arrowhead, dot) from 4 points (DXF SOLID)."""
    if len(pts4) == 3:
        pts4 = [pts4[0], pts4[1], pts4[2], pts4[2]]
    msp.add_solid(pts4, dxfattribs={"layer": lyr})


# ═══════════════════════════════════════════════════════════════════════════
# HATCH HELPERS
# ═══════════════════════════════════════════════════════════════════════════

def hatch_poly(msp, bnd_pts, pattern, scale, lyr, angle=0.0):
    """Single hatch pass on a closed polygon boundary."""
    h = msp.add_hatch(color=2, dxfattribs={"layer": lyr})
    h.set_pattern_fill(pattern, scale=scale, angle=angle)
    h.paths.add_polyline_path(bnd_pts, is_closed=True)
    return h


def timber_fill(msp, bnd_pts, lyr_out="OUTLINE"):
    """Closed polygon with timber (ANSI32) hatch."""
    poly(msp, bnd_pts, lyr_out, closed=True)
    hatch_poly(msp, bnd_pts, "ANSI32", HS_TIMBER, "HATCH-TIMBER")


def masonry_fill(msp, bnd_pts, lyr_out="OUTLINE"):
    """Closed polygon with cross-hatch masonry (ANSI31 ×2)."""
    poly(msp, bnd_pts, lyr_out, closed=True)
    hatch_poly(msp, bnd_pts, "ANSI31", HS_MASONRY, "HATCH-MASONRY", 45.0)
    hatch_poly(msp, bnd_pts, "ANSI31", HS_MASONRY, "HATCH-MASONRY", 135.0)


def concrete_fill(msp, bnd_pts, lyr_out="OUTLINE"):
    poly(msp, bnd_pts, lyr_out, closed=True)
    hatch_poly(msp, bnd_pts, "ANSI31", HS_CONCRETE, "HATCH-CONCRETE", 45.0)


def steel_fill(msp, bnd_pts, lyr_out="OUTLINE-MED"):
    poly(msp, bnd_pts, lyr_out, closed=True)
    hatch_poly(msp, bnd_pts, "ANSI31", HS_STEEL, "HATCH-STEEL", 45.0)


def insul_fill(msp, bnd_pts):
    """Insulation: zigzag lines (no outline -- insulation is loose)."""
    # Draw a zigzag/triangle wave across the bounding box
    xs = [p[0] for p in bnd_pts]
    ys = [p[1] for p in bnd_pts]
    x0, x1 = min(xs), max(xs)
    y0, y1 = min(ys), max(ys)
    mid_y = (y0 + y1) / 2.0
    amp   = (y1 - y0) * 0.4
    seg_w = max(60.0, (x1 - x0) / 12.0)
    n     = max(1, int((x1 - x0) / seg_w))
    seg_w = (x1 - x0) / n
    for i in range(n):
        xi = x0 + i * seg_w
        ln(msp, (xi,          mid_y - amp),
                (xi + seg_w/2, mid_y + amp), "HATCH-INSUL")
        ln(msp, (xi + seg_w/2, mid_y + amp),
                (xi + seg_w,   mid_y - amp), "HATCH-INSUL")


def felt_line(msp, pts, lyr="HATCH-FELT"):
    """DPM / roofing felt shown as double thin line."""
    if len(pts) < 2:
        return
    off = 6.0   # 6mm gap between the two felt lines
    # Offset each segment perpendicularly
    for i in range(len(pts)-1):
        dx = pts[i+1][0] - pts[i][0]
        dy = pts[i+1][1] - pts[i][1]
        L  = math.hypot(dx, dy)
        if L < 1: continue
        px, py = -dy/L * off/2, dx/L * off/2
        ln(msp, (pts[i][0]+px,   pts[i][1]+py),
                (pts[i+1][0]+px, pts[i+1][1]+py), lyr)
        ln(msp, (pts[i][0]-px,   pts[i][1]-py),
                (pts[i+1][0]-px, pts[i+1][1]-py), lyr)


def dpm_line(msp, pts):
    """DPM / vapour control layer -- double cyan line."""
    felt_line(msp, pts, lyr="DPM")


# ═══════════════════════════════════════════════════════════════════════════
# TIMBER MEMBER SECTIONS (CORRECT SECTION-CUT GEOMETRY)
# ═══════════════════════════════════════════════════════════════════════════

def timber_section_rect(msp, cx, cy, width, depth, angle_deg=0.0,
                        lyr_out="OUTLINE"):
    """
    Draw a timber member cross-section as a rectangle.
    cx, cy   : centre of the section rectangle
    width    : dimension in the local X direction (e.g. 50mm)
    depth    : dimension in the local Y direction (e.g. 100mm)
    angle_deg: rotation of the rectangle (0 = horizontal member,
               non-zero for inclined members like rafters)

    For a RAFTER running along a slope at PITCH_DEG:
      The section cut is perpendicular to the rafter axis.
      In the DXF (2D elevation view) this appears as a rectangle
      with its long axis perpendicular to the rafter direction.
      angle_deg = PITCH_DEG (rotate the section with the rafter)

    For a PURLIN running horizontally (along ridge direction):
      The section cut is always vertical/horizontal.
      angle_deg = 0.
    """
    a   = math.radians(angle_deg)
    cos_, sin_ = math.cos(a), math.sin(a)

    # Four corners relative to centre
    hw, hd = width / 2.0, depth / 2.0
    corners_local = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]

    corners_world = [
        (cx + cos_*lx - sin_*ly,
         cy + sin_*lx + cos_*ly)
        for lx, ly in corners_local
    ]
    timber_fill(msp, corners_world, lyr_out)
    return corners_world


def rafter_section(msp, cx, cy, width=50.0, depth=100.0, pitch_deg=35.0):
    """
    Rafter cross-section at position (cx, cy).
    The section rectangle is rotated by pitch_deg so its faces are
    parallel and perpendicular to the rafter slope.
    Width (50mm) is the face seen from above.
    Depth (100mm) is the structural depth along the slope face.
    """
    return timber_section_rect(msp, cx, cy, width, depth, pitch_deg)


def purlin_section(msp, cx, cy, width=63.0, depth=150.0):
    """
    Purlin cross-section -- always upright (horizontal member along ridge).
    Width (63mm) is horizontal, depth (150mm) is vertical.
    """
    return timber_section_rect(msp, cx, cy, width, depth, angle_deg=0.0)


def wall_plate_section(msp, x0, y0, width=100.0, depth=75.0):
    """
    Wall plate section -- horizontal rectangle bedded on wall top.
    x0, y0 is bottom-left corner.
    """
    bnd = [(x0, y0), (x0+width, y0), (x0+width, y0+depth), (x0, y0+depth)]
    timber_fill(msp, bnd)
    return dict(x0=x0, x1=x0+width, y0=y0, y1=y0+depth)


def ceiling_joist_section(msp, x0, y0, width_span, depth=100.0, joist_w=50.0):
    """
    Ceiling joist section -- horizontal, spans x0 to x0+width_span.
    Shown as full-width rectangle (represents all joists as one element).
    """
    bnd = [(x0, y0), (x0+width_span, y0),
           (x0+width_span, y0+depth), (x0, y0+depth)]
    timber_fill(msp, bnd)
    return dict(x0=x0, x1=x0+width_span, y0=y0, y1=y0+depth, depth=depth)


# ═══════════════════════════════════════════════════════════════════════════
# RAFTER SLOPE GEOMETRY  (parametric calculations, no hardcoding)
# ═══════════════════════════════════════════════════════════════════════════

def rafter_geometry(span, pitch_deg, wall_plate_d=75.0):
    """
    Calculate key rafter geometry for a symmetrical pitched roof.

    Parameters
    ----------
    span       : clear span between inner faces of wall plates (mm)
    pitch_deg  : roof pitch (degrees)
    wall_plate_d: wall plate depth (mm)

    Returns dict with:
      half_span     : span / 2
      pitch_rad     : pitch in radians
      ridge_height  : vertical height from wall plate top to ridge
      rafter_length : true length along slope from wall plate to ridge
      ux, uy        : unit vector along rafter (up-slope, left side)
      px, py        : unit vector perpendicular to rafter (outward from top face)
    """
    half_span   = span / 2.0
    pitch_rad   = math.radians(pitch_deg)
    ridge_h     = half_span * math.tan(pitch_rad)
    rafter_len  = half_span / math.cos(pitch_rad)  # true length along slope
    # Unit vector along left rafter (from eave toward ridge = up-right)
    ux =  math.cos(pitch_rad)
    uy =  math.sin(pitch_rad)
    # Perpendicular to rafter, pointing away from top face (outward)
    px = -uy
    py =  ux
    return dict(
        half_span=half_span,
        pitch_rad=pitch_rad,
        ridge_height=ridge_h,
        rafter_length=rafter_len,
        ux=ux, uy=uy, px=px, py=py,
    )


def rafter_centreline(geo, side, eave_x, ridge_x, eave_y, ridge_y):
    """
    Return (eave_pt, ridge_pt) for a rafter centre-line.
    side: 'L' (left, slopes up-right) or 'R' (right, slopes up-left).
    """
    if side == "L":
        return (eave_x, eave_y), (ridge_x, ridge_y)
    else:
        return (eave_x, eave_y), (ridge_x, ridge_y)


def point_along_rafter(eave_pt, ridge_pt, fraction):
    """Return point at fraction (0=eave, 1=ridge) along rafter."""
    ex, ey = eave_pt
    rx, ry = ridge_pt
    return (ex + fraction*(rx-ex), ey + fraction*(ry-ey))


# ═══════════════════════════════════════════════════════════════════════════
# BREAK LINES  (ISO 128-24)
# ═══════════════════════════════════════════════════════════════════════════

def h_break(msp, x0, x1, y):
    """
    Horizontal break line at Y, spanning X0 to X1.
    Used when element continues up or down past the drawing boundary.
    The break line REPLACES (sits on) the boundary line -- do not draw both.
    """
    mid = (x0 + x1) / 2.0
    d   = BRK_D
    pts = [
        (x0,           y),
        (mid - d,      y),
        (mid - d*0.4,  y + BRK_AMP),
        (mid + d*0.4,  y - BRK_AMP),
        (mid + d,      y),
        (x1,           y),
    ]
    poly(msp, pts, "BREAKLINE")


def v_break(msp, x, y0, y1):
    """
    Vertical break line at X, spanning Y0 to Y1.
    Used when element continues left or right past the drawing boundary.
    """
    mid = (y0 + y1) / 2.0
    d   = BRK_D
    pts = [
        (x,             y0),
        (x,             mid - d),
        (x + BRK_AMP,   mid - d*0.4),
        (x - BRK_AMP,   mid + d*0.4),
        (x,             mid + d),
        (x,             y1),
    ]
    poly(msp, pts, "BREAKLINE")


# ═══════════════════════════════════════════════════════════════════════════
# DIMENSIONS
# ═══════════════════════════════════════════════════════════════════════════

def dim_h(msp, x0, x1, y, label, offset=0.0):
    """
    Horizontal dimension line.
    offset: additional Y offset from y (for stacked dims use multiples of
            DIM_TICK_H * 3).
    """
    y_dim = y + offset
    tk    = DIM_TICK_H
    t     = tk * DIM_TICK_OBL

    ln(msp, (x0, y_dim), (x1, y_dim), "DIM")
    for x in (x0, x1):
        ln(msp, (x, y_dim - tk*0.4), (x, y_dim + tk*0.6), "DIM")
        ln(msp, (x - t, y_dim - t),  (x + t, y_dim + t),  "DIM")

    mx = (x0 + x1) / 2.0
    txt(msp, label, mx, y_dim + DIM_TEXT_GAP, TH_DIM, "DIM",
        align=TextEntityAlignment.CENTER)


def dim_v(msp, x, y0, y1, label, offset=0.0):
    """Vertical dimension line."""
    x_dim = x + offset
    tk    = DIM_TICK_H
    t     = tk * DIM_TICK_OBL

    ln(msp, (x_dim, y0), (x_dim, y1), "DIM")
    for y in (y0, y1):
        ln(msp, (x_dim - tk*0.4, y), (x_dim + tk*0.6, y), "DIM")
        ln(msp, (x_dim - t, y - t),  (x_dim + t, y + t),  "DIM")

    my = (y0 + y1) / 2.0
    txt(msp, label, x_dim + DIM_TEXT_GAP, my, TH_DIM, "DIM", rot=90.0,
        align=TextEntityAlignment.CENTER)


# ═══════════════════════════════════════════════════════════════════════════
# ANNOTATIONS / LEADERS
# ═══════════════════════════════════════════════════════════════════════════

def arrow_tip(msp, tip, direction_pt, lyr="ANN"):
    """Filled arrowhead at tip, pointing FROM direction_pt TOWARD tip."""
    dx = tip[0] - direction_pt[0]
    dy = tip[1] - direction_pt[1]
    L  = math.hypot(dx, dy)
    if L < 1: return
    ux, uy = dx/L, dy/L
    px, py = -uy, ux
    al, aw = ANN_ARROW_L, ANN_ARROW_W
    base_x = tip[0] - ux*al
    base_y = tip[1] - uy*al
    p1 = (base_x + px*aw, base_y + py*aw)
    p2 = (base_x - px*aw, base_y - py*aw)
    solid_fill(msp, [tip, p1, p2, tip], lyr)


def leader(msp, tip, elbow, text_x, text_y, lines,
           th=TH_LABEL, lyr="ANN", align_right=False):
    """
    Leader line: arrow at tip → line to elbow → horizontal to text column.
    lines : list of strings (stacked bottom → top, first line at text_y).
    text_x: left edge of text if align_right=False, right edge if True.
    Horizontal tail runs from elbow to text_x.
    """
    arrow_tip(msp, tip, elbow, lyr)
    ln(msp, tip, elbow, lyr)
    # Horizontal tail
    tail_y = text_y + (len(lines) - 1) * th * 1.5 / 2.0
    ln(msp, elbow, (text_x, tail_y), lyr)

    al = TextEntityAlignment.RIGHT if align_right else TextEntityAlignment.LEFT
    for i, line in enumerate(lines):
        txt(msp, line, text_x, text_y + i * th * 1.6, th, lyr, align=al)


def note(msp, x, y, lines, th=TH_NOTE, lyr="ANN"):
    """Multi-line note, no leader."""
    for i, line in enumerate(lines):
        txt(msp, line, x, y + i * th * 1.6, th, lyr)


# ═══════════════════════════════════════════════════════════════════════════
# TITLE BOX
# ═══════════════════════════════════════════════════════════════════════════

def drawing_title(msp, x, y, title_text, scale_text="1:20", drg_no=""):
    """
    Drawing title block: underline + title + scale.
    Placed with text centred at (x, y).
    """
    txt(msp, title_text, x, y, TH_HEAD, "TITLE",
        align=TextEntityAlignment.CENTER)
    sub = f"SCALE {scale_text}"
    if drg_no:
        sub += f"   DRG: {drg_no}"
    txt(msp, sub, x, y - TH_HEAD*1.8, TH_NOTE, "TITLE",
        align=TextEntityAlignment.CENTER)
    # Underline
    ul_w = len(title_text) * TH_HEAD * 0.55
    ln(msp, (x - ul_w/2, y - TH_HEAD*0.2),
            (x + ul_w/2, y - TH_HEAD*0.2), "TITLE")


def section_label(msp, x, y, label="A-A", scale="1:20"):
    """Section reference circle + label."""
    r = TH_HEAD * 0.9
    circle(msp, x, y, r, "TITLE")
    txt(msp, label, x, y - TH_HEAD*0.35, TH_HEAD*0.7, "TITLE",
        align=TextEntityAlignment.CENTER)


# ═══════════════════════════════════════════════════════════════════════════
# TILE / SLATE GAUGE CALCULATION (doc p.52, eq. Gauge=(L-lap)/2)
# ═══════════════════════════════════════════════════════════════════════════

def plain_tile_gauge(tile_length=265.0, lap=65.0):
    """Gauge = (tile_length - lap) / 2  [mm]"""
    return (tile_length - lap) / 2.0


def single_lap_gauge(tile_length, head_lap):
    """Gauge = tile_length - head_lap  [mm] for single-lap interlocking tiles."""
    return tile_length - head_lap


def slate_head_nailed_gauge(slate_length, lap):
    """Head nailed gauge = (slate_length - (lap + 25)) / 2  [mm]"""
    return (slate_length - (lap + 25.0)) / 2.0


def slate_centre_nailed_gauge(slate_length, lap):
    """Centre nailed gauge = (slate_length - lap) / 2  [mm]"""
    return (slate_length - lap) / 2.0


# ═══════════════════════════════════════════════════════════════════════════
# ENGINEERING CHECKS
# ═══════════════════════════════════════════════════════════════════════════

def check_pitch(pitch_deg, covering_type="tile"):
    """
    Verify pitch is within acceptable range for the covering type.
    Returns (ok, message).
    """
    limits = {
        "thatch":         (15.0, 70.0),
        "plain_tile":     (35.0, 70.0),   # handmade >=45, machine >=35
        "machine_tile":   (35.0, 70.0),
        "single_lap_roll":(30.0, 70.0),
        "single_lap_trough":(15.0, 70.0),
        "slate_centre":   (25.0, 70.0),
        "slate_head":     (25.0, 35.0),
        "ac_sheet":       (10.0, 70.0),   # Class 1 min 10 deg
        "gi_sheet":       (10.0, 70.0),
        "aluminium":      (15.0, 70.0),
        "felt_builtup":   ( 1.0, 10.0),   # flat roof covering
        "asphalt":        ( 0.0, 10.0),
    }
    lo, hi = limits.get(covering_type, (10.0, 70.0))
    ok  = lo <= pitch_deg <= hi
    msg = (f"Pitch {pitch_deg} deg OK for {covering_type} ({lo} deg-{hi} deg)"
           if ok else
           f"FAIL: Pitch {pitch_deg} deg outside {lo} deg-{hi} deg for {covering_type}")
    return ok, msg


def check_rafter_clear_span(clear_span_mm, depth_mm, width_mm,
                             spacing_mm, dead_load_band="mid"):
    """
    Very rough check against Table 1 (doc p.14).
    dead_load_band: 'low' (<50kg/m²), 'mid' (50-75), 'high' (75-125)
    Returns (ok, message).
    This is a reference check only -- structural design requires full calc.
    """
    # Table 1 approximate max spans for GS grade at 400 c/c
    table = {
        # (depth, width): {band: max_span_mm}
        (100, 38): {"low": 2280, "mid": 2100, "high": 1960},
        (100, 50): {"low": 2690, "mid": 2530, "high": 2380},
        (125, 38): {"low": 2950, "mid": 2770, "high": 2650},
        (125, 50): {"low": 3350, "mid": 3150, "high": 2980},
        (150, 38): {"low": 3670, "mid": 3440, "high": 3260},
        (150, 50): {"low": 4000, "mid": 3860, "high": 3520},
    }
    # Scale for different spacings (approx linear interpolation)
    spacing_factor = 400.0 / spacing_mm   # >1 if closer spacing → larger span ok
    key = (int(depth_mm), int(width_mm))
    if key not in table:
        return None, f"No table data for {depth_mm}×{width_mm} rafter"
    max_span = table[key].get(dead_load_band, 2500) * min(spacing_factor, 1.5)
    ok  = clear_span_mm <= max_span
    msg = (f"Rafter {depth_mm}×{width_mm} @{spacing_mm}c/c: "
           f"clear span {clear_span_mm:.0f}mm {'<=' if ok else '>'} "
           f"max {max_span:.0f}mm [{dead_load_band} load] "
           f"{'[OK]' if ok else 'EXCEEDS -- increase section or add purlin'}")
    return ok, msg


def check_binder_needed(ceiling_joist_span_mm):
    """Binder required when ceiling joist span > 2400mm (doc p.12)."""
    needed = ceiling_joist_span_mm > 2400.0
    return needed, (f"Binder {'REQUIRED' if needed else 'not required'} "
                    f"(joist span {ceiling_joist_span_mm:.0f}mm, "
                    f"limit 2400mm)")


def check_hanger_needed(binder_span_mm):
    """Hanger required when binder span > 3600mm (doc p.12)."""
    needed = binder_span_mm > 3600.0
    return needed, (f"Hanger {'REQUIRED' if needed else 'not required'} "
                    f"(binder span {binder_span_mm:.0f}mm, limit 3600mm)")


# ═══════════════════════════════════════════════════════════════════════════
# WALL SECTION
# ═══════════════════════════════════════════════════════════════════════════

def brick_wall(msp, x0, y0, x1, y1, break_bottom=True, break_top=False):
    """
    Brick / masonry wall rectangle with cross-hatch.
    break_bottom: add ISO 128 break line at bottom (wall continues down).
    break_top:    add ISO 128 break line at top (wall continues up).
    """
    bnd = [(x0,y0),(x1,y0),(x1,y1),(x0,y1)]
    masonry_fill(msp, bnd)
    if break_bottom: h_break(msp, x0, x1, y0)
    if break_top:    h_break(msp, x0, x1, y1)
    return dict(x0=x0, x1=x1, y0=y0, y1=y1, cx=(x0+x1)/2)


if __name__ == "__main__":
    print("primitives.py loaded OK")
    # Quick self-test
    g = rafter_geometry(7200, 35)
    print(f"Rafter geometry (7200mm, 35 deg):")
    print(f"  half_span={g['half_span']:.0f}  ridge_h={g['ridge_height']:.1f}"
          f"  rafter_len={g['rafter_length']:.1f}")
    ok, msg = check_pitch(35, "plain_tile");  print(f"  {msg}")
    ok, msg = check_rafter_clear_span(1800, 100, 50, 400, "mid"); print(f"  {msg}")
    ok, msg = check_binder_needed(8000); print(f"  {msg}")
    g2 = plain_tile_gauge(); print(f"  Plain tile gauge: {g2:.0f}mm")

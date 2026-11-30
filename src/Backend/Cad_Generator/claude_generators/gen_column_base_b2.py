#!/usr/bin/env python3
"""
COLUMN BASE B2 - DXF generator (ezdxf), BS EN ISO 128 style.

Reference drawing (photo): three views
  * SECTION  (scale 1:50)  - pad, blinding, column stub, ground-floor slab
  * PLAN     (scale 1:25)  - 1500 x 1500 pad, column, one B1 and one B2 bar
  * DETAIL   (scale ~1:20) - column 200 x 400, 6D16, D8-200 link

All geometry is modelled at 1:1 in millimetres. The scale only drives
text / tick / arrow sizes (annotation height = 2.0 mm on paper).

COORDINATE SYSTEM (section view)
  Origin (0,0) : left face of pad, at top of ground-floor slab (FFL)
  +X right, +Y up; everything below FFL is negative Y.
  Plan view and column detail are placed to the left of the section.
  Plan Y axis maps to section X axis (column flush with the plan bottom
  edge = section right edge).

Run:  python3 gen_column_base_b2.py [output.dxf]
"""
import sys
import math
import ezdxf
from ezdxf.enums import TextEntityAlignment as TA

# ═════════════════════════════ CONSTANTS ═════════════════════════════
# ---- values read from the drawing (all mm) ----
PAD_W        = 1500     # pad width/length               (1.500)
PAD_T        = 400      # pad thickness                  (0.400)
BLIND_T      = 50       # blinding thickness             (0.050)
COL_SEC_W    = 400      # column width in section        (0.400 / 400)
COL_PLAN_W   = 200      # column width in plan           (200)
COL_ABOVE    = 800      # column height above FFL        (0.800)
SLAB_T       = 150      # ground floor slab thickness    (0.150)
SPLIT_LEFT   = 1100     # pad length left of column      (1.100)
BAR_D        = 16       # D16 bars
LINK_D       = 8        # D8 / Y8 links
B_COUNT      = 9        # 9 D16-175
B_SPACING    = 175
B_FIRST      = 50       # first bar centre from pad edge: (1500-8*175)/2

# ---- ASSUMPTIONS (flagged in report) ----
DOS          = 1500     # A1: D.O.S. not numerically given; scaled from photo
COVER        = 40       # A2: not stated -> 40 mm foundations
BLIND_PROJ   = 50       # A3: blinding projects beyond pad each side
SLAB_X0      = 900      # A4: slab extent left of column (cut by break)
SLAB_X1      = 2100     # A5: slab extent right of column (cut by break)
BOND_LEG     = 300      # A6: starter bar L-leg length
COL_D_SCALE  = 20       # A7: column detail drawn at ~1:20

# ---- derived section coordinates ----
PAD_X0       = 0
PAD_X1       = PAD_X0 + PAD_W
COL_X0       = PAD_X1 - COL_SEC_W         # 1100  (== SPLIT_LEFT)
COL_X1       = PAD_X1                     # 1500
FFL_Y        = 0
SLAB_TOP_Y   = FFL_Y
SLAB_BOT_Y   = FFL_Y - SLAB_T             # -150
PAD_TOP_Y    = SLAB_BOT_Y - DOS           # -1650
PAD_BOT_Y    = PAD_TOP_Y - PAD_T          # -2050
BLIND_BOT_Y  = PAD_BOT_Y - BLIND_T        # -2100
COL_TOP_Y    = FFL_Y + COL_ABOVE          # +800
assert COL_X0 == SPLIT_LEFT

BAR_R        = BAR_D / 2
LINK_C_OFF   = COVER + LINK_D / 2                    # cover to link centre
COL_BAR_OFF  = COVER + LINK_D + BAR_R                # cover to D16 centre
B2_OFF       = COVER + BAR_R                         # outer layer centre
B1_OFF       = B2_OFF + BAR_D                        # inner layer centre

Y_B2_TOP     = PAD_TOP_Y - B2_OFF
Y_B1_TOP     = PAD_TOP_Y - B1_OFF
Y_B2_BOT     = PAD_BOT_Y + B2_OFF
Y_B1_BOT     = PAD_BOT_Y + B1_OFF
Y_LEG        = Y_B1_BOT + BAR_R + BAR_R            # leg sits on B1 dots
X_STARTER_L  = COL_X0 + COL_BAR_OFF
X_STARTER_R  = COL_X1 - COL_BAR_OFF
X_LINK_L     = COL_X0 + LINK_C_OFF
X_LINK_R     = COL_X1 - LINK_C_OFF
B1_XS        = [PAD_X0 + B_FIRST + i * B_SPACING for i in range(B_COUNT)]

# ---- plan view placement (pad lower-left corner) ----
PLAN_X0      = -2900
PLAN_Y0      = -1800
PLAN_X1      = PLAN_X0 + PAD_W
PLAN_Y1      = PLAN_Y0 + PAD_W
COL_PLAN_X0  = PLAN_X0 + (PAD_W - COL_PLAN_W) / 2   # A8: centred in X
COL_PLAN_Y0  = PLAN_Y0                              # flush with bottom edge
COL_PLAN_Y1  = PLAN_Y0 + COL_SEC_W
PLAN_B1_K    = 1                                    # A9: bar index drawn
PLAN_B2_K    = 2
PLAN_BAR_W   = 150                                  # drawn bar zone width
PLAN_B1_DIM_Y = 1000                                # B1 dimension line height above pad bottom
PLAN_B2_TXT_Y = 1250                                # B2 label centre (clear of B1 line, centreline)

# ---- column detail placement ----
DET_X0       = -2000
DET_Y0       = 300
DET_W        = COL_PLAN_W
DET_H        = COL_SEC_W
HOOK         = 30

# ---- annotation sizes (2.0 mm on paper x scale) ----
SCALE_SEC, SCALE_PLAN, SCALE_DET = 50, 25, COL_D_SCALE
def txt_h(scale):   return 2.0 * scale
def tick_len(scale): return 1.5 * scale
LEADER_TEXT_X = 2450          # right-hand text column, section view

# ---- layers: name -> (colour, linetype, lineweight 1/100 mm) ----
LAYERS = {
    "OUTLINE":       (7,   "Continuous", 50),
    "HATCH-RC":      (8,   "Continuous", 13),
    "HATCH-MASONRY": (9,   "Continuous", 13),
    "HATCH-BLIND":   (253, "Continuous", 13),
    "HATCH-FILL":    (32,  "Continuous", 13),
    "HATCH-EARTH":   (34,  "Continuous", 13),
    "REINF":         (1,   "Continuous", 35),
    "DPM":           (4,   "Continuous", 13),
    "BREAKLINE":     (7,   "Continuous", 25),
    "DIM":           (3,   "Continuous", 13),
    "ANN":           (2,   "Continuous", 18),
    "CENTRELINE":    (5,   "CENTER",     13),
    "TITLE":         (7,   "Continuous", 35),
    "COLUMN-FILL":   (7,   "Continuous", 13),
}

# ---- audit registers ----
GEOM, BREAKS, REINF_TBL, ASSUMPTIONS = [], [], [], []


# ═══════════════════════════ HELPER FUNCTIONS ═══════════════════════════
def make_layers(doc):
    for name, (col, lt, lw) in LAYERS.items():
        doc.layers.add(name, color=col, linetype=lt, lineweight=lw)


def setup_header(doc):
    doc.header["$INSUNITS"] = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2
    doc.header["$LUPREC"] = 0
    doc.header["$LTSCALE"] = 50


def rect_pts(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def rect(msp, x0, y0, x1, y1, layer="OUTLINE"):
    return msp.add_lwpolyline(rect_pts(x0, y0, x1, y1), close=True,
                              dxfattribs={"layer": layer})


def line(msp, p0, p1, layer):
    return msp.add_line(p0, p1, dxfattribs={"layer": layer})


def text(msp, s, x, y, h, layer="ANN", rot=0.0, align=TA.LEFT):
    t = msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
    t.set_placement((x, y), align=align)
    return t


def hatch_pattern(msp, pts, name, scale, layer, color, angle=0.0):
    h = msp.add_hatch(color=color, dxfattribs={"layer": layer})
    h.set_pattern_fill(name, color=color, scale=scale, angle=angle)
    h.paths.add_polyline_path(pts, is_closed=True)
    return h


def solid_bar(msp, cx, cy, radius, layer="REINF"):
    """Solid filled circle = bar in section/plan."""
    h = msp.add_hatch(color=1, dxfattribs={"layer": layer})
    h.set_solid_fill(color=1)
    h.paths.add_polyline_path([(cx - radius, cy, 1), (cx + radius, cy, 1)],
                              is_closed=True)
    msp.add_circle((cx, cy), radius, dxfattribs={"layer": layer})


def thick_poly(msp, pts, width, layer="REINF", close=False):
    return msp.add_lwpolyline(pts, close=close,
                              dxfattribs={"layer": layer, "const_width": width})


def horizontal_break(msp, x0, x1, y, amp):
    """Single polyline, constant Y, Z/S notch at the midpoint."""
    mid, d = (x0 + x1) / 2, amp * 0.6
    pts = [(x0, y), (mid - 2 * d, y), (mid - d, y + amp),
           (mid + d, y - amp), (mid + 2 * d, y), (x1, y)]
    msp.add_lwpolyline(pts, dxfattribs={"layer": "BREAKLINE"})
    BREAKS.append(("", "", "horizontal", f"Y={y}", f"X {x0}..{x1}"))


def vertical_break(msp, x, y0, y1, amp):
    """Single polyline, constant X, Z/S notch at the midpoint."""
    mid, d = (y0 + y1) / 2, amp * 0.6
    pts = [(x, y0), (x, mid - 2 * d), (x + amp, mid - d),
           (x - amp, mid + d), (x, mid + 2 * d), (x, y1)]
    msp.add_lwpolyline(pts, dxfattribs={"layer": "BREAKLINE"})
    BREAKS.append(("", "", "vertical", f"X={x}", f"Y {y0}..{y1}"))


def arrow_head(msp, tip, direction_deg, size, layer="ANN"):
    """Filled triangle whose tip is at `tip`, pointing along direction."""
    a = math.radians(direction_deg)
    back = a + math.pi
    sp = math.radians(15)
    p1 = (tip[0] + size * math.cos(back + sp), tip[1] + size * math.sin(back + sp))
    p2 = (tip[0] + size * math.cos(back - sp), tip[1] + size * math.sin(back - sp))
    msp.add_solid([tip, p1, p2, p2], dxfattribs={"layer": layer})


def leader(msp, tip, elbow_x, tail_y, lines, text_x, h, layer="ANN"):
    """tip -> (elbow_x, tail_y) -> horizontal tail to text_x; text above tail."""
    elbow = (elbow_x, tail_y)
    line(msp, tip, elbow, layer)
    line(msp, elbow, (text_x - h * 0.3, tail_y), layer)
    ang = math.degrees(math.atan2(tip[1] - elbow[1], tip[0] - elbow[0]))
    arrow_head(msp, tip, ang + 180 if False else math.degrees(
        math.atan2(tip[1] - elbow[1], tip[0] - elbow[0])), h * 1.2, layer)
    for i, s in enumerate(lines):
        text(msp, s, text_x, tail_y + h * 0.35 + i * h * 1.4, h, layer)


def tick(msp, x, y, size, layer="DIM"):
    d = size / 2 / math.sqrt(2)
    line(msp, (x - d, y - d), (x + d, y + d), layer)


def dim_h(msp, x0, x1, y_feat0, y_feat1, y_dim, label, scale):
    """Horizontal dimension: ext lines, dim line, ticks, text above line."""
    h, tk = txt_h(scale), tick_len(scale)
    gap, over = 0.5 * scale, 1.0 * scale
    s = 1 if y_dim >= y_feat0 else -1
    line(msp, (x0, y_feat0 + s * gap), (x0, y_dim + s * over), "DIM")
    s1 = 1 if y_dim >= y_feat1 else -1
    line(msp, (x1, y_feat1 + s1 * gap), (x1, y_dim + s1 * over), "DIM")
    line(msp, (x0 - over, y_dim), (x1 + over, y_dim), "DIM")
    tick(msp, x0, y_dim, tk); tick(msp, x1, y_dim, tk)
    text(msp, label, (x0 + x1) / 2, y_dim + 0.4 * h, h, "DIM", align=TA.BOTTOM_CENTER)


def dim_v(msp, y0, y1, x_feat0, x_feat1, x_dim, label, scale, text_left=True,
          short=False):
    """Vertical dimension with text rotated 90 deg, parallel to dim line.
    short=True: segment too short for parallel text -> horizontal text beside it."""
    h, tk = txt_h(scale), tick_len(scale)
    gap, over = 0.5 * scale, 1.0 * scale
    s0 = 1 if x_dim >= x_feat0 else -1
    s1 = 1 if x_dim >= x_feat1 else -1
    line(msp, (x_feat0 + s0 * gap, y0), (x_dim + s0 * over, y0), "DIM")
    line(msp, (x_feat1 + s1 * gap, y1), (x_dim + s1 * over, y1), "DIM")
    line(msp, (x_dim, y0 - over), (x_dim, y1 + over), "DIM")
    tick(msp, x_dim, y0, tk); tick(msp, x_dim, y1, tk)
    if short:
        text(msp, label, x_dim - 0.8 * h, y0 - 0.6 * h, h, "DIM", align=TA.MIDDLE_RIGHT)
        return
    tx = x_dim - 0.4 * h if text_left else x_dim + 1.4 * h
    text(msp, label, tx, (y0 + y1) / 2, h, "DIM", rot=90, align=TA.BOTTOM_CENTER)


def underlined_title(msp, x, y, line1, line2, scale):
    h = txt_h(scale) * 1.4
    text(msp, line1, x, y, h, "TITLE")
    w = len(line1) * h * 0.78
    line(msp, (x, y - h * 0.25), (x + w, y - h * 0.25), "TITLE")
    line(msp, (x, y - h * 0.40), (x + w, y - h * 0.40), "TITLE")
    text(msp, line2, x, y - h * 1.6, h * 0.8, "TITLE")
    line(msp, (x, y - h * 1.8), (x + len(line2) * h * 0.62, y - h * 1.8), "TITLE")


# ═══════════════════════ SECTION VIEW COMPONENTS ═══════════════════════
def draw_blinding(msp):
    x0, x1 = PAD_X0 - BLIND_PROJ, PAD_X1 + BLIND_PROJ
    hatch_pattern(msp, rect_pts(x0, BLIND_BOT_Y, x1, PAD_BOT_Y),
                  "ANSI37", 12, "HATCH-BLIND", 253)
    rect(msp, x0, BLIND_BOT_Y, x1, PAD_BOT_Y)
    GEOM.append(("Blinding", x0, x1, BLIND_BOT_Y, PAD_BOT_Y, "ANSI37", "-"))


def draw_pad(msp):
    # reinforced -> NO hatch
    rect(msp, PAD_X0, PAD_BOT_Y, PAD_X1, PAD_TOP_Y)
    GEOM.append(("RC pad", PAD_X0, PAD_X1, PAD_BOT_Y, PAD_TOP_Y, "NONE (reinforced)", "-"))


def draw_column(msp):
    # reinforced -> NO hatch; top edge replaced by break line (drawn separately)
    line(msp, (COL_X0, PAD_TOP_Y), (COL_X0, COL_TOP_Y), "OUTLINE")
    line(msp, (COL_X1, PAD_TOP_Y), (COL_X1, COL_TOP_Y), "OUTLINE")
    GEOM.append(("RC column stub", COL_X0, COL_X1, PAD_TOP_Y, COL_TOP_Y,
                 "NONE (reinforced)", "top"))


def draw_slab(msp):
    # unreinforced in this view -> ANSI31; two parts either side of column
    for xa, xb, name in ((SLAB_X0, COL_X0, "Slab (left)"), (COL_X1, SLAB_X1, "Slab (right)")):
        hatch_pattern(msp, rect_pts(xa, SLAB_BOT_Y, xb, SLAB_TOP_Y),
                      "ANSI31", 30, "HATCH-RC", 8, 0)
        line(msp, (xa, SLAB_TOP_Y), (xb, SLAB_TOP_Y), "OUTLINE")
        line(msp, (xa, SLAB_BOT_Y), (xb, SLAB_BOT_Y), "OUTLINE")
        GEOM.append((name, xa, xb, SLAB_BOT_Y, SLAB_TOP_Y, "ANSI31",
                     "left" if xa == SLAB_X0 else "right"))
    # slab edges at column faces are the column outline (already drawn)


def draw_break_lines(msp):
    horizontal_break(msp, COL_X0, COL_X1, COL_TOP_Y, amp=0.15 * COL_SEC_W)
    BREAKS[-1] = ("Column stub", "top", *BREAKS[-1][2:])
    for x, nm in ((SLAB_X0, "left end"), (SLAB_X1, "right end")):
        vertical_break(msp, x, SLAB_BOT_Y, SLAB_TOP_Y, amp=0.2 * SLAB_T)
        BREAKS[-1] = ("Ground slab", nm, *BREAKS[-1][2:])


# ═══════════════════════════ DIMENSIONS / LEVELS ═══════════════════════════
def draw_dimensions_section(msp):
    s = SCALE_SEC
    xl = PAD_X0 - 250
    # left chain: slab, D.O.S., pad, blinding
    dim_v(msp, SLAB_BOT_Y, SLAB_TOP_Y, SLAB_X0, SLAB_X0, xl, "0.150", s)
    dim_v(msp, PAD_TOP_Y, SLAB_BOT_Y, PAD_X0, SLAB_X0, xl, "D.O.S", s)
    dim_v(msp, PAD_BOT_Y, PAD_TOP_Y, PAD_X0, PAD_X0, xl, "0.400", s)
    dim_v(msp, BLIND_BOT_Y, PAD_BOT_Y, PAD_X0, PAD_X0, xl, "0.050", s, short=True)
    # column height above FFL
    dim_v(msp, FFL_Y, COL_TOP_Y, COL_X0, COL_X0, COL_X0 - 300, "0.800", s)
    # bottom chain
    yb1, yb2 = BLIND_BOT_Y - 250, BLIND_BOT_Y - 450
    dim_h(msp, PAD_X0, COL_X0, BLIND_BOT_Y, BLIND_BOT_Y, yb1, "1.100", s)
    dim_h(msp, COL_X0, COL_X1, BLIND_BOT_Y, BLIND_BOT_Y, yb1, "0.400", s)
    dim_h(msp, PAD_X0, PAD_X1, BLIND_BOT_Y, BLIND_BOT_Y, yb2, "1.500", s)
    # D.O.S. reference text (rotated) is the label above; level text
    text(msp, "ground flr", SLAB_X1 + 60, FFL_Y + 40, txt_h(s), "ANN")
    line(msp, (SLAB_X1 + 40, FFL_Y + 10), (SLAB_X1 + 40 + 11 * txt_h(s) * 0.7, FFL_Y + 10), "ANN")


def draw_dimensions_plan(msp):
    s = SCALE_PLAN
    dim_h(msp, PLAN_X0, PLAN_X1, PLAN_Y0, PLAN_Y0, PLAN_Y0 - 250, "1.500", s)
    dim_v(msp, PLAN_Y0, PLAN_Y1, PLAN_X1, PLAN_X1, PLAN_X1 + 250, "1.500", s, text_left=False)


def draw_dimensions_detail(msp):
    s = SCALE_DET
    dim_h(msp, DET_X0, DET_X0 + DET_W, DET_Y0, DET_Y0, DET_Y0 - 230, "200", s)
    dim_v(msp, DET_Y0, DET_Y0 + DET_H, DET_X0, DET_X0, DET_X0 - 250, "400", s)


def draw_centrelines_plan(msp):
    cx, cy = PLAN_X0 + PAD_W / 2, PLAN_Y0 + PAD_W / 2
    ext = 150
    line(msp, (cx, PLAN_Y0 - ext), (cx, PLAN_Y1 + ext), "CENTRELINE")
    line(msp, (PLAN_X0 - ext, cy), (PLAN_X1 + ext, cy), "CENTRELINE")


# ═══════════════════════════ PLAN VIEW ═══════════════════════════
def draw_plan(msp):
    rect(msp, PLAN_X0, PLAN_Y0, PLAN_X1, PLAN_Y1)
    GEOM.append(("Plan: pad outline", PLAN_X0, PLAN_X1, PLAN_Y0, PLAN_Y1, "NONE", "-"))
    # column: solid black in plan
    cx0, cx1 = COL_PLAN_X0, COL_PLAN_X0 + COL_PLAN_W
    h = msp.add_hatch(color=7, dxfattribs={"layer": "COLUMN-FILL"})
    h.set_solid_fill(color=7)
    h.paths.add_polyline_path(rect_pts(cx0, COL_PLAN_Y0, cx1, COL_PLAN_Y1), is_closed=True)
    rect(msp, cx0, COL_PLAN_Y0, cx1, COL_PLAN_Y1)
    GEOM.append(("Plan: column", cx0, cx1, COL_PLAN_Y0, COL_PLAN_Y1, "SOLID", "-"))


# ═══════════════════════════ COLUMN DETAIL ═══════════════════════════
def draw_column_detail(msp):
    rect(msp, DET_X0, DET_Y0, DET_X0 + DET_W, DET_Y0 + DET_H)   # no hatch (reinforced)
    GEOM.append(("Detail: column 200x400", DET_X0, DET_X0 + DET_W, DET_Y0,
                 DET_Y0 + DET_H, "NONE (reinforced)", "-"))


# ═══════════════════════════ ANNOTATIONS ═══════════════════════════
def draw_annotations_section(msp):
    h = txt_h(SCALE_SEC)
    tx = LEADER_TEXT_X
    # (tip, elbow_x, tail_y, text)
    leader(msp, (X_STARTER_R, -500), 1800, -520, ["6D16"], tx, h)
    leader(msp, (X_LINK_R, -1100), 1800, -1100, ["Y8-200"], tx, h)
    leader(msp, (B1_XS[7], Y_B1_TOP), 1800, -1760, ["9 D16-175 B1"], tx, h)
    leader(msp, (PAD_X1 - B2_OFF, -1900), 1800, -1960, ["9 D16-175 B2"], tx, h)


def draw_annotations_plan(msp):
    h = txt_h(SCALE_PLAN)
    # B1 dimension (spacing across plan X) and B2 dimension (across plan Y)
    y_b1 = PLAN_Y0 + PLAN_B1_DIM_Y
    x_b1a, x_b1b = PLAN_X0 + B1_XS[0], PLAN_X0 + B1_XS[-1]
    line(msp, (x_b1a, y_b1), (x_b1b, y_b1), "ANN")
    arrow_head(msp, (x_b1a, y_b1), 180, h * 1.4)
    arrow_head(msp, (x_b1b, y_b1), 0, h * 1.4)
    # text starts clear of the drawn B1 bar outline
    text(msp, "9 D16-175 B1", PLAN_X0 + B1_XS[PLAN_B1_K] + PLAN_BAR_W / 2 + 30,
         y_b1 + h * 0.5, h, "ANN")

    x_b2 = PLAN_X0 + 1250
    y_b2a, y_b2b = PLAN_Y0 + B1_XS[0], PLAN_Y0 + B1_XS[-1]
    line(msp, (x_b2, y_b2a), (x_b2, y_b2b), "ANN")
    arrow_head(msp, (x_b2, y_b2a), 270, h * 1.4)
    arrow_head(msp, (x_b2, y_b2b), 90, h * 1.4)
    text(msp, "9 D16-175 B2", x_b2 + h * 1.7, PLAN_Y0 + PLAN_B2_TXT_Y, h, "ANN",
         rot=90, align=TA.BOTTOM_CENTER)


def draw_annotations_detail(msp):
    h = txt_h(SCALE_DET)
    x0, y0, w, ht = DET_X0, DET_Y0, DET_W, DET_H
    # D16 bar labels, each at a unique position
    text(msp, "D16", x0 - 10, y0 + ht + 40, h, "ANN")
    text(msp, "D16", x0 + w - 60, y0 + ht + 62, h, "ANN")
    text(msp, "D16", x0 - 110, y0 + 190, h, "ANN")
    text(msp, "D16", x0 + w + 25, y0 + 178, h, "ANN")
    text(msp, "D16", x0 - 10, y0 - 70, h, "ANN")
    text(msp, "D16", x0 + w - 60, y0 - 52, h, "ANN")
    # link leader (exits right)
    link_x1 = x0 + w - LINK_C_OFF
    leader(msp, (link_x1, y0 + 300), x0 + w + 140, y0 + 300, ["D8-200"], x0 + w + 330, h)


def draw_title(msp):
    underlined_title(msp, PAD_X0 + 100, BLIND_BOT_Y - 750, "COLUMN BASE B2", "Scale 1:50", SCALE_SEC)
    underlined_title(msp, PLAN_X0 + 100, PLAN_Y0 - 550, "COLUMN BASE B2", "Scale 1:25", SCALE_PLAN)


# ═══════════════════════════ REINFORCEMENT (drawn LAST) ═══════════════════════════
def draw_reinforcement(msp):
    # ---- SECTION ----
    # B2: bars running in section plane, shown as thick lines
    ring = [(PAD_X1 - B2_OFF, Y_B2_TOP), (PAD_X0 + B2_OFF, Y_B2_TOP),
            (PAD_X0 + B2_OFF, Y_B2_BOT), (PAD_X1 - B2_OFF, Y_B2_BOT),
            (PAD_X1 - B2_OFF, Y_B2_TOP)]
    thick_poly(msp, ring, BAR_D)
    REINF_TBL.append(("B2 (9 D16-175)", "bar in plane (ring)", f"{Y_B2_TOP} / {Y_B2_BOT}",
                      f"{PAD_X0 + B2_OFF}..{PAD_X1 - B2_OFF}", "w=16", "9 D16-175 B2"))
    # B1: bars cut by section, solid dots, top and bottom layers
    for y in (Y_B1_TOP, Y_B1_BOT):
        for x in B1_XS:
            solid_bar(msp, x, y, BAR_R)
    REINF_TBL.append(("B1 (9 D16-175)", "dots, 2 layers", f"{Y_B1_TOP} / {Y_B1_BOT}",
                      ", ".join(str(int(x)) for x in B1_XS), BAR_R, "9 D16-175 B1"))
    # column starter bars: left bar with L-leg, right bar straight
    thick_poly(msp, [(X_STARTER_L, COL_TOP_Y), (X_STARTER_L, Y_LEG),
                     (X_STARTER_L - BOND_LEG, Y_LEG)], BAR_D)
    thick_poly(msp, [(X_STARTER_R, COL_TOP_Y), (X_STARTER_R, Y_LEG)], BAR_D)
    REINF_TBL.append(("6D16 starters", "L-bar + straight", f"{Y_LEG}..{COL_TOP_Y}",
                      f"{X_STARTER_L} / {X_STARTER_R}", "w=16", "6D16"))
    # Y8-200 link legs, seen edge-on (thin lines) from pad top to FFL
    for x in (X_LINK_L, X_LINK_R):
        thick_poly(msp, [(x, PAD_TOP_Y + COVER), (x, FFL_Y)], LINK_D)
    REINF_TBL.append(("Y8-200 links", "legs edge-on", f"{PAD_TOP_Y + COVER}..{FFL_Y}",
                      f"{X_LINK_L} / {X_LINK_R}", "w=8", "Y8-200"))

    # ---- PLAN: one B1 bar and one B2 bar outline ----
    b1x = PLAN_X0 + B1_XS[PLAN_B1_K]
    rect(msp, b1x - PLAN_BAR_W / 2, PLAN_Y0 + 110, b1x + PLAN_BAR_W / 2, PLAN_Y1 - 110, "REINF")
    b2y = PLAN_Y0 + B1_XS[PLAN_B2_K]
    rect(msp, PLAN_X0 + 100, b2y - PLAN_BAR_W / 2, PLAN_X1 - 100, b2y + PLAN_BAR_W / 2, "REINF")
    solid_bar(msp, b1x, PLAN_Y0 + PLAN_B1_DIM_Y, 40, "REINF")
    solid_bar(msp, PLAN_X0 + 1250, b2y, 40, "REINF")

    # ---- COLUMN DETAIL: open link + 6 x D16 ----
    x0, y0 = DET_X0 + LINK_C_OFF, DET_Y0 + LINK_C_OFF
    x1, y1 = DET_X0 + DET_W - LINK_C_OFF, DET_Y0 + DET_H - LINK_C_OFF
    # open polyline: both 135-degree hooks lie at the top-left corner, tails
    # pointing into the core, offset by one bar diameter so they stay open.
    gap = 1.5 * LINK_D
    link = [(x0 + HOOK, y1 - HOOK), (x0, y1), (x1, y1), (x1, y0), (x0, y0),
            (x0, y1 - gap), (x0 + HOOK, y1 - gap - HOOK)]
    thick_poly(msp, link, LINK_D)
    xl, xr = DET_X0 + COL_BAR_OFF, DET_X0 + DET_W - COL_BAR_OFF
    for y in (DET_Y0 + COL_BAR_OFF, DET_Y0 + DET_H / 2, DET_Y0 + DET_H - COL_BAR_OFF):
        for x in (xl, xr):
            solid_bar(msp, x, y, BAR_R)
    REINF_TBL.append(("Column detail", "6 dots + open link", f"{DET_Y0 + COL_BAR_OFF}..{DET_Y0 + DET_H - COL_BAR_OFF}",
                      f"{xl} / {xr}", BAR_R, "D16 / D8-200"))


# ═══════════════════════════ AUDIT ═══════════════════════════
def print_audit():
    print("\nGEOMETRY TABLE")
    print(f"{'Name':24s}{'X0':>8}{'X1':>8}{'Y0':>8}{'Y1':>8}{'W':>7}{'H':>7}  {'Hatch':20s}Break")
    for n, x0, x1, y0, y1, hat, brk in GEOM:
        print(f"{n:24s}{x0:8.0f}{x1:8.0f}{y0:8.0f}{y1:8.0f}{x1 - x0:7.0f}{y1 - y0:7.0f}  {hat:20s}{brk}")
    print("\nBREAK LINE TABLE")
    print(f"{'Element':14s}{'Edge':10s}{'Orientation':13s}{'Position':12s}Span")
    for e, ed, o, p, sp in BREAKS:
        print(f"{e:14s}{ed:10s}{o:13s}{p:12s}{sp}")
    print("\nREINFORCEMENT TABLE")
    print(f"{'Bar ref':18s}{'Type':22s}{'Y position':20s}{'X positions':40s}{'R':>6}  Label")
    for r in REINF_TBL:
        print(f"{r[0]:18s}{r[1]:22s}{str(r[2]):20s}{str(r[3])[:38]:40s}{str(r[4]):>6}  {r[5]}")


# ═══════════════════════════ MAIN ═══════════════════════════
def main(out="column_base_b2.dxf"):
    doc = ezdxf.new("R2010", setup=True)
    setup_header(doc)
    make_layers(doc)
    msp = doc.modelspace()

    # 1. hatches / fills (background)
    draw_blinding(msp)
    draw_slab(msp)
    # 2. outlines
    draw_pad(msp)
    draw_column(msp)
    draw_plan(msp)
    draw_column_detail(msp)
    draw_centrelines_plan(msp)
    draw_break_lines(msp)
    draw_dimensions_section(msp)
    draw_dimensions_plan(msp)
    draw_dimensions_detail(msp)
    draw_annotations_section(msp)
    draw_annotations_plan(msp)
    draw_annotations_detail(msp)
    draw_title(msp)
    # 3. reinforcement - ALWAYS LAST
    draw_reinforcement(msp)

    doc.saveas(out)
    print(f"Saved {out}")
    print_audit()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "column_base_b2.dxf")

#!/usr/bin/env python3
"""
Strip footing / masonry wall sections A-A, C-C, D-D  ->  DXF (ezdxf, R2010, mm)

Origin (0,0): top of oversite slab / DPM level, at the LEFT edge of the footing
(local to each section; sections are placed side by side at X offsets).
  Below DPM  -> negative Y        Right -> positive X
"""
import math
import ezdxf
from ezdxf.enums import TextEntityAlignment

# ───────────────────────── DIMENSIONS (from drawing) ─────────────────────────
FOOT_W = 800          # footing width                        [drawing: 800]
FOOT_D = 250          # footing depth                        [drawing: 250]
BLIND_T = 50          # blinding thickness                   [drawing: 50mm blinding]
SLAB_T = 150          # oversite slab / DPM-to-hardcore dim  [drawing: 150]
HC_H = 300            # hardcore filling height              [drawing: 300mm H/D fillings]
BAR_D = 12            # D12 bars and links                   [drawing: D12]
LINK_SPACING = 200    # link spacing                         [drawing: -200]

# ───────────────────────── ASSUMPTIONS (flagged) ─────────────────────────────
WALL_T = 270          # ASSUMED: scaled from photo (~0.34 x footing width)
COVER = 40            # ASSUMED: foundation cover (not stated)
BRC_Y = -50           # ASSUMED: BRC 50 below slab top (photo shows it near top)
D_O_S_GAP = 200       # ASSUMED: compressed length drawn for break (true D.O.S. not given)
WALL_ABOVE = 250      # ASSUMED: wall length shown above DPM before top break
DPM_T = 5             # drawn thickness of DPM double line
HOOK = 60             # link hook size (assumed)
BRC_TICK_PITCH = 150  # tick pitch for BRC symbol
BRC_TICK_LEN = 20
BREAK_RATIO = 0.15    # break amplitude / element thickness

# ───────────────────────── KEY Y COORDINATES ─────────────────────────────────
Y_WALL_TOP = WALL_ABOVE
Y_DPM = 0
Y_SLAB_BOT = -SLAB_T                       # -150
Y_HC_BOT = Y_SLAB_BOT - HC_H               # -450
Y_BREAK_UP = -600                          # upper wall section ends (break)
Y_BREAK_LO = Y_BREAK_UP - D_O_S_GAP        # -800  lower wall section starts
Y_FOOT_TOP = -1000
Y_FOOT_BOT = Y_FOOT_TOP - FOOT_D           # -1250
Y_BLIND_BOT = Y_FOOT_BOT - BLIND_T         # -1300
Y_BRACKET = Y_BLIND_BOT - 40               # -1340  "4 D12-02" bracket line
Y_DIM_W = -1450
Y_TITLE = -1620

# annotation geometry
ELBOW_X = FOOT_W + 100
TAIL_X = ELBOW_X + 40
TXT_H = 35
SEC_PITCH = 1900
DIM_X_250 = -120
DIM_X_DOS = -300

# hatch scales (mm drawing)
SC_MASONRY = 14
SC_BLIND = 6
SC_FILL = 14

SECTIONS = [
    dict(name="A-A", ox=0 * SEC_PITCH, wx0=(FOOT_W - WALL_T) // 2, hc_left=True, hc_right=True,
         link="U", link_ref="D 12-01-200"),
    dict(name="C-C", ox=1 * SEC_PITCH, wx0=160, hc_left=False, hc_right=True,
         link="U", link_ref="D 12-01-200"),
    dict(name="D-D", ox=2 * SEC_PITCH, wx0=160, hc_left=False, hc_right=True,
         link="CLOSED", link_ref="D 12-200-01"),
]

# audit registries
GEOM, BREAKS, REINF = [], [], []


# ───────────────────────── LAYERS ────────────────────────────────────────────
def make_layers(doc):
    spec = [
        ("OUTLINE", 7, "CONTINUOUS", 50), ("HATCH-RC", 8, "CONTINUOUS", 13),
        ("HATCH-MASONRY", 9, "CONTINUOUS", 13), ("HATCH-BLIND", 34, "CONTINUOUS", 13),
        ("HATCH-FILL", 32, "CONTINUOUS", 13), ("HATCH-EARTH", 253, "CONTINUOUS", 13),
        ("REINF", 1, "CONTINUOUS", 35), ("DPM", 4, "CONTINUOUS", 25),
        ("BREAKLINE", 7, "CONTINUOUS", 25), ("DIM", 3, "CONTINUOUS", 13),
        ("ANN", 2, "CONTINUOUS", 18), ("CENTRELINE", 5, "CENTER", 13),
        ("TITLE", 7, "CONTINUOUS", 35),
    ]
    for n, c, lt, lw in spec:
        doc.layers.add(n, color=c, linetype=lt, lineweight=lw)


# ───────────────────────── HELPERS ───────────────────────────────────────────
def P(ox, pts):
    return [(x + ox, y) for x, y in pts]


def horizontal_break_pts(x0, x1, y, amp):
    mid, d = (x0 + x1) / 2, (x1 - x0) * 0.06
    return [(x0, y), (mid - 2 * d, y), (mid - d, y + amp), (mid + d, y - amp), (mid + 2 * d, y), (x1, y)]


def vertical_break_pts(x, y0, y1, amp):
    mid, d = (y0 + y1) / 2, (y1 - y0) * 0.06
    return [(x, y0), (x, mid - 2 * d), (x + amp, mid - d), (x - amp, mid + d), (x, mid + 2 * d), (x, y1)]


def horizontal_break(msp, x0, x1, y, amp):
    msp.add_lwpolyline(horizontal_break_pts(x0, x1, y, amp), dxfattribs={"layer": "BREAKLINE"})


def vertical_break(msp, x, y0, y1, amp):
    msp.add_lwpolyline(vertical_break_pts(x, y0, y1, amp), dxfattribs={"layer": "BREAKLINE"})


def line(msp, a, b, layer="OUTLINE"):
    msp.add_line(a, b, dxfattribs={"layer": layer})


def rect(msp, x0, y0, x1, y1, layer="OUTLINE"):
    msp.add_lwpolyline([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], close=True, dxfattribs={"layer": layer})


def text(msp, s, pos, h=TXT_H, rot=0, layer="ANN", align=TextEntityAlignment.LEFT):
    t = msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
    t.set_placement(pos, align=align)
    return t


def hatch_poly(msp, pts, layer, pattern, scale, angle=0, color=None):
    h = msp.add_hatch(color=color or 256, dxfattribs={"layer": layer})
    h.set_pattern_fill(pattern, scale=scale, angle=angle)
    h.paths.add_polyline_path(pts, is_closed=True)
    return h


def solid_bar(msp, cx, cy, radius, layer="REINF"):
    h = msp.add_hatch(color=1, dxfattribs={"layer": layer})
    h.set_solid_fill()
    h.paths.add_polyline_path([(cx - radius, cy, 1), (cx + radius, cy, 1)], is_closed=True)
    msp.add_circle((cx, cy), radius, dxfattribs={"layer": layer})


def arrow(msp, tip, frm, size=28, layer="ANN"):
    a = math.atan2(tip[1] - frm[1], tip[0] - frm[0])
    bx, by = tip[0] - size * math.cos(a), tip[1] - size * math.sin(a)
    nx, ny = -math.sin(a) * size * 0.18, math.cos(a) * size * 0.18
    msp.add_solid([tip, (bx + nx, by + ny), (bx - nx, by - ny), (bx - nx, by - ny)],
                  dxfattribs={"layer": layer})


def leader(msp, tip, elbow, lines, tail_x=TAIL_X, layer="ANN"):
    msp.add_lwpolyline([tip, elbow, (tail_x, elbow[1])], dxfattribs={"layer": layer})
    arrow(msp, tip, elbow, layer=layer)
    n = len(lines)
    for i, s in enumerate(lines):          # first line on top, stacked with constant gap
        text(msp, s, (tail_x + 10, elbow[1] + 12 + (n - 1 - i) * TXT_H * 1.3), layer=layer)


def tick(msp, p, layer="DIM", s=18):
    line(msp, (p[0] - s / 2, p[1] - s / 2), (p[0] + s / 2, p[1] + s / 2), layer)


def dim_h(msp, x0, x1, y, label, ext_from_y, off=0):
    line(msp, (x0, ext_from_y - 10), (x0, y - 20), "DIM")
    line(msp, (x1, ext_from_y - 10), (x1, y - 20), "DIM")
    line(msp, (x0, y), (x1, y), "DIM")
    tick(msp, (x0, y)); tick(msp, (x1, y))
    text(msp, label, ((x0 + x1) / 2, y + 12), layer="DIM", align=TextEntityAlignment.BOTTOM_CENTER)


def dim_v(msp, x, y0, y1, label, ext_to_x, text_dx=-14):
    line(msp, (ext_to_x, y0), (x + 20, y0), "DIM")
    line(msp, (ext_to_x, y1), (x + 20, y1), "DIM")
    line(msp, (x, y0), (x, y1), "DIM")
    tick(msp, (x, y0)); tick(msp, (x, y1))
    text(msp, label, (x + text_dx, (y0 + y1) / 2), rot=90, layer="DIM", align=TextEntityAlignment.BOTTOM_CENTER)


# ───────────────────────── COMPONENTS ────────────────────────────────────────
def draw_blinding(msp, ox, s):
    pts = P(ox, [(0, Y_FOOT_BOT), (FOOT_W, Y_FOOT_BOT), (FOOT_W, Y_BLIND_BOT), (0, Y_BLIND_BOT)])
    hatch_poly(msp, pts, "HATCH-BLIND", "ANSI37", SC_BLIND, color=34)
    rect(msp, ox, Y_BLIND_BOT, ox + FOOT_W, Y_FOOT_BOT)
    GEOM.append((f"{s['name']} Blinding", 0, FOOT_W, Y_BLIND_BOT, Y_FOOT_BOT, "ANSI37", "-"))


def draw_footing(msp, ox, s):
    # RC footing carries visible reinforcement -> NO hatch
    rect(msp, ox, Y_FOOT_BOT, ox + FOOT_W, Y_FOOT_TOP)
    GEOM.append((f"{s['name']} Footing (RC)", 0, FOOT_W, Y_FOOT_BOT, Y_FOOT_TOP, "NONE (reinforced)", "-"))


def draw_wall(msp, ox, s):
    wx0, wx1 = s["wx0"], s["wx0"] + WALL_T
    amp = BREAK_RATIO * WALL_T
    b_top = horizontal_break_pts(wx0, wx1, Y_WALL_TOP, amp)
    b_up = horizontal_break_pts(wx0, wx1, Y_BREAK_UP, amp)
    b_lo = horizontal_break_pts(wx0, wx1, Y_BREAK_LO, amp)
    pieces = [
        P(ox, b_top + [(wx1, Y_DPM), (wx0, Y_DPM)]),                                   # above DPM
        P(ox, [(wx0, Y_SLAB_BOT), (wx1, Y_SLAB_BOT)] + b_up[::-1]),                    # below 150 band
        P(ox, b_lo + [(wx1, Y_FOOT_TOP), (wx0, Y_FOOT_TOP)]),                          # above footing
    ]
    for pts in pieces:                       # cross-hatch: two entities per boundary
        hatch_poly(msp, pts, "HATCH-MASONRY", "ANSI31", SC_MASONRY, 0, 9)
        hatch_poly(msp, pts, "HATCH-MASONRY", "ANSI31", SC_MASONRY, 90, 9)
    for x in (wx0, wx1):                     # wall faces
        line(msp, (ox + x, Y_WALL_TOP), (ox + x, Y_BREAK_UP))
        line(msp, (ox + x, Y_BREAK_LO), (ox + x, Y_FOOT_TOP))
    line(msp, (ox + wx0, Y_SLAB_BOT), (ox + wx1, Y_SLAB_BOT))   # underside of 150 band
    line(msp, (ox + wx0, Y_FOOT_TOP), (ox + wx1, Y_FOOT_TOP))
    for pts, y in ((b_top, Y_WALL_TOP), (b_up, Y_BREAK_UP), (b_lo, Y_BREAK_LO)):
        msp.add_lwpolyline(P(ox, pts), dxfattribs={"layer": "BREAKLINE"})
        BREAKS.append((f"{s['name']} Wall", "top" if y == Y_WALL_TOP else "end of upper" if y == Y_BREAK_UP else "start of lower",
                       "Horizontal", f"Y={y}", f"X {wx0}..{wx1}"))
    GEOM.append((f"{s['name']} Wall upper", wx0, wx1, Y_DPM, Y_WALL_TOP, "ANSI31 x2 (45/135)", "top (H)"))
    GEOM.append((f"{s['name']} Wall mid", wx0, wx1, Y_BREAK_UP, Y_SLAB_BOT, "ANSI31 x2", "bottom (H)"))
    GEOM.append((f"{s['name']} Wall 150 band", wx0, wx1, Y_SLAB_BOT, Y_DPM, "NONE (as ref.)", "-"))
    GEOM.append((f"{s['name']} Wall lower", wx0, wx1, Y_FOOT_TOP, Y_BREAK_LO, "ANSI31 x2", "top (H)"))


def draw_side(msp, ox, s, side):
    """Hardcore + oversite slab on one side of the wall. side = 'L' or 'R'."""
    wx0, wx1 = s["wx0"], s["wx0"] + WALL_T
    xi, xo = (wx0, 0) if side == "L" else (wx1, FOOT_W)       # wall face / open outer edge
    b_hc = vertical_break_pts(xo, Y_HC_BOT, Y_SLAB_BOT, BREAK_RATIO * HC_H)
    if side == "L":
        poly = b_hc + [(xi, Y_SLAB_BOT), (xi, Y_HC_BOT)]
    else:
        poly = [(xi, Y_HC_BOT)] + b_hc + [(xi, Y_SLAB_BOT)]
    hatch_poly(msp, P(ox, poly), "HATCH-FILL", "GRAVEL", SC_FILL, color=32)
    line(msp, (ox + xi, Y_HC_BOT), (ox + xo, Y_HC_BOT))                 # underside of hardcore
    line(msp, (ox + xi, Y_SLAB_BOT), (ox + xo, Y_SLAB_BOT))             # underside of slab
    msp.add_lwpolyline(P(ox, b_hc), dxfattribs={"layer": "BREAKLINE"})
    b_sl = vertical_break_pts(xo, Y_SLAB_BOT, Y_DPM, BREAK_RATIO * SLAB_T)
    msp.add_lwpolyline(P(ox, b_sl), dxfattribs={"layer": "BREAKLINE"})
    xa, xb = sorted((xi, xo))
    GEOM.append((f"{s['name']} Hardcore {side}", xa, xb, Y_HC_BOT, Y_SLAB_BOT, "GRAVEL", f"outer vertical x={xo}"))
    GEOM.append((f"{s['name']} Slab 150 {side}", xa, xb, Y_SLAB_BOT, Y_DPM, "NONE (BRC)", f"outer vertical x={xo}"))
    BREAKS.append((f"{s['name']} Hardcore {side}", "outer edge", "Vertical", f"X={xo}", f"Y {Y_HC_BOT}..{Y_SLAB_BOT}"))
    BREAKS.append((f"{s['name']} Slab {side}", "outer edge", "Vertical", f"X={xo}", f"Y {Y_SLAB_BOT}..{Y_DPM}"))


def draw_dpm(msp, ox, s):
    xl = 0 if s["hc_left"] else s["wx0"]
    xr = FOOT_W
    for y in (Y_DPM, Y_DPM - DPM_T):
        line(msp, (ox + xl, y), (ox + xr, y), "DPM")
    for x in ([xl + 60] if s["hc_left"] else []) + [xr - 60]:         # protected-face arrows (up)
        arrow(msp, (ox + x, Y_DPM + 22), (ox + x, Y_DPM - 4), size=22, layer="DPM")


def draw_centreline(msp, ox, s):
    xc = ox + s["wx0"] + WALL_T / 2
    line(msp, (xc, Y_WALL_TOP + 60), (xc, Y_FOOT_BOT - 80), "CENTRELINE")


# ───────────────────────── REINFORCEMENT (drawn last) ────────────────────────
def draw_reinforcement(msp, ox, s):
    r = BAR_D / 2
    x0, x1 = COVER, FOOT_W - COVER
    yb, yt = Y_FOOT_BOT + COVER, Y_FOOT_TOP - COVER
    # BRC fabric in slab(s): single line + perpendicular ticks
    sides = (["L"] if s["hc_left"] else []) + ["R"]
    for sd in sides:
        a, b = (0, s["wx0"]) if sd == "L" else (s["wx0"] + WALL_T, FOOT_W)
        msp.add_line((ox + a + 10, BRC_Y), (ox + b - 10, BRC_Y), dxfattribs={"layer": "REINF"})
        x = a + 10
        while x <= b - 10:
            line(msp, (ox + x, BRC_Y - BRC_TICK_LEN / 2), (ox + x, BRC_Y + BRC_TICK_LEN / 2), "REINF")
            x += BRC_TICK_PITCH
        REINF.append((f"BRC A142 ({sd})", "Fabric", BRC_Y, f"ticks @{BRC_TICK_PITCH}", "-", "B.R.C fabric No. A142"))
    # link
    if s["link"] == "U":
        pts = [(x0, yt), (x0, yb), (x1, yb), (x1, yt)]               # open U, legs up
    else:
        pts = [(x0 + HOOK, yt - HOOK), (x0, yt), (x0, yb), (x1, yb), (x1, yt), (x0 + 1.5 * HOOK, yt)]  # open, hooked
    msp.add_lwpolyline(P(ox, pts), dxfattribs={"layer": "REINF"})
    REINF.append((s["link_ref"], "Link " + s["link"], f"{yb}..{yt}", f"{x0}, {x1}", "-", s["link_ref"] + f" (spacing {LINK_SPACING})"))
    # longitudinal bars: solid circles resting on link
    rows = [yb + BAR_D / 2 + r]
    if s["link"] == "CLOSED":
        rows.append(yt - BAR_D / 2 - r)
    xs = [x0 + BAR_D / 2 + r + i * ((x1 - x0 - BAR_D - 2 * r) / 3) for i in range(4)]
    for y in rows:
        for x in xs:
            solid_bar(msp, ox + x, y, r)
    REINF.append(("D12-02", "Long. bars", ", ".join(f"{y:.0f}" for y in rows), ", ".join(f"{x:.0f}" for x in xs), r, "4 D12-02"))
    # bracket under footing tying the 4 bars to the note
    for x in xs:
        line(msp, (ox + x, rows[0] - r), (ox + x, Y_BRACKET), "ANN")
    line(msp, (ox + xs[0], Y_BRACKET), (ox + ELBOW_X, Y_BRACKET), "ANN")
    return xs


# ───────────────────────── DIMENSIONS / ANNOTATIONS / TITLE ─────────────────
def draw_dimensions(msp, ox, s):
    dim_h(msp, ox, ox + FOOT_W, Y_DIM_W, "800", Y_BLIND_BOT)
    xe = ox + (0 if s["hc_left"] else s["wx0"])
    dim_v(msp, ox + DIM_X_250, Y_FOOT_BOT, Y_FOOT_TOP, "250", ox, text_dx=-14)
    dim_v(msp, ox + DIM_X_250, Y_SLAB_BOT, Y_DPM, "150", xe, text_dx=-14)
    # D.O.S. vertical datum: ticks at DPM, slab underside, footing top
    xd = ox + DIM_X_DOS
    line(msp, (xd, Y_DPM), (xd, Y_FOOT_TOP), "DIM")
    for y in (Y_DPM, Y_SLAB_BOT, Y_FOOT_TOP):
        tick(msp, (xd, y))
    text(msp, "D.O.S", (xd - 14, (Y_SLAB_BOT + Y_FOOT_TOP) / 2), rot=90, layer="DIM",
         align=TextEntityAlignment.BOTTOM_CENTER)


def draw_annotations(msp, ox, s):
    ex = lambda x: ox + x
    tx = ox + TAIL_X
    leader(msp, (ex(650), BRC_Y), (ex(ELBOW_X), 330), ["B.R.C fabric", "No. A142"], tail_x=tx)
    leader(msp, (ex(720), Y_DPM - DPM_T / 2), (ex(ELBOW_X), 100), ["500g D.P.M"], tail_x=tx)
    leader(msp, (ex(700), -300), (ex(ELBOW_X), -300), ["300mm H/D", "fillings"], tail_x=tx)
    leader(msp, (ex(FOOT_W - COVER), -1100), (ex(ELBOW_X), -1100), [s["link_ref"]], tail_x=tx)
    leader(msp, (ex(FOOT_W - 20), Y_FOOT_BOT - BLIND_T / 2), (ex(ELBOW_X), Y_FOOT_BOT - BLIND_T / 2), ["50mm blinding"], tail_x=tx)
    text(msp, "4 D12-02", (tx + 10, Y_BRACKET + 12))     # bracket line already runs to ELBOW_X
    line(msp, (ex(ELBOW_X), Y_BRACKET), (ex(TAIL_X), Y_BRACKET), "ANN")


def draw_title(msp, ox, s):
    cx = ox + FOOT_W / 2
    text(msp, f"SECTION {s['name']}", (cx, Y_TITLE), h=50, layer="TITLE", align=TextEntityAlignment.MIDDLE_CENTER)
    line(msp, (cx - 210, Y_TITLE - 40), (cx + 210, Y_TITLE - 40), "TITLE")


def draw_break_marker_note(msp, ox, s):
    text(msp, "BREAK = N mm of wall (D.O.S. not dimensioned)",
         (ox + s["wx0"] + WALL_T + 30, (Y_BREAK_UP + Y_BREAK_LO) / 2 - 12), h=22, layer="ANN")


# ───────────────────────── MAIN ──────────────────────────────────────────────
def draw_section(msp, s):
    ox = s["ox"]
    # 1 hatches (inside the component functions, drawn first by being first), 2 outlines
    draw_blinding(msp, ox, s)
    draw_footing(msp, ox, s)
    draw_wall(msp, ox, s)
    if s["hc_left"]:
        draw_side(msp, ox, s, "L")
    if s["hc_right"]:
        draw_side(msp, ox, s, "R")
    draw_dpm(msp, ox, s)
    draw_centreline(msp, ox, s) if s["name"] == "A-A" else None
    draw_dimensions(msp, ox, s)
    draw_annotations(msp, ox, s)
    draw_break_marker_note(msp, ox, s)
    draw_title(msp, ox, s)
    draw_reinforcement(msp, ox, s)        # ALWAYS LAST


def print_audit():
    print("\nGEOMETRY TABLE")
    print(f"{'Name':24}{'X0':>6}{'X1':>6}{'Y0':>7}{'Y1':>7}{'W':>6}{'H':>6}  {'Hatch':20}Break edges")
    for n, x0, x1, y0, y1, h, b in GEOM:
        print(f"{n:24}{x0:6.0f}{x1:6.0f}{y0:7.0f}{y1:7.0f}{x1 - x0:6.0f}{y1 - y0:6.0f}  {h:20}{b}")
    print("\nBREAK LINE TABLE")
    for r in BREAKS:
        print("  " + " | ".join(str(c) for c in r))
    print("\nREINFORCEMENT TABLE")
    for r in REINF:
        print("  " + " | ".join(str(c) for c in r))


def main(out="footing_sections.dxf", png="footing_sections_preview.png"):
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2
    doc.header["$LWDISPLAY"] = 1
    make_layers(doc)
    msp = doc.modelspace()
    for s in SECTIONS:
        draw_section(msp, s)
    doc.saveas(out)
    print_audit()
    print(f"\nSaved {out}")
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        from ezdxf.addons.drawing import RenderContext, Frontend
        from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
        from ezdxf.addons.drawing.config import Configuration, HatchPolicy
        fig = plt.figure(figsize=(22, 9), facecolor="white")
        ax = fig.add_axes([0, 0, 1, 1])
        cfg = Configuration(hatch_policy=HatchPolicy.SHOW_APPROXIMATE_PATTERN)
        Frontend(RenderContext(doc), MatplotlibBackend(ax), config=cfg).draw_layout(msp)
        fig.savefig(png, dpi=130, facecolor="white")
        print(f"Saved {png}")
    except Exception as e:  # preview is optional
        print("Preview skipped:", e)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Paving / road-edge cross-section generator (ezdxf)
Sections reproduced as distinct types:
    C-C  (DRG 01)    cambered carriageway, kerb + channel, murram sub-base, grassed verge
    A-A  (DRG 02b)   parking-area kerb + channel on C10 bed, open (cut) road side
    B-B  (DRG 02a)   access-road kerb + channel, verge, 600x600x50 slab footpath with edgings
    X-X  (Q4 drg)    invert-block drain, 500 strip, 1200 road edge with kerb/channel/backing

Units: mm.  1 model unit = 1 mm.  Sections are drawn 1:1 in mm except where a
compression break is shown (each break states the length it represents).
No reinforcement is shown on any source drawing -> REINF layer is created but empty.
"""
import math
import sys
import ezdxf
from ezdxf.enums import TextEntityAlignment as TA

# =============================================================== STYLE CONSTANTS
TXT_H, DIM_TXT_H, TITLE_H, SUB_H = 45, 40, 90, 45
ARROW, EXT_GAP, EXT_OVR, TICK = 35, 15, 25, 18
LEAD_GAP = 105            # vertical spacing between leader text rows
BREAK_AMP_RATIO = 0.20    # notch amplitude / element thickness (ISO 128-24 guidance)
BREAK_D_RATIO = 1.0       # half notch length / amplitude

# =============================================================== HATCH TABLE
# key: (layer, pattern, scale, colour)
HATCH = {
    "RC":      ("HATCH-RC",      "ANSI31",   9, 8),      # precast plain concrete (kerb/channel/slab/block)
    "BLIND":   ("HATCH-BLIND",   "ANSI37",   7, 9),      # mass concrete C10 / 1:3:6 / edging
    "FILL":    ("HATCH-FILL",    "GRAVEL",  18, 32),     # hardcore
    "MURRAM":  ("HATCH-MURRAM",  "AR-RSHKE", 1.2, 34),     # murram sub-base / filling
    "SAND":    ("HATCH-SAND",    "AR-SAND",  6, 53),
    "EARTH":   ("HATCH-EARTH",   "EARTH",   22, 253),
    "BITUMEN": ("HATCH-BITUMEN", "SOLID",    0, 250),    # bituminous layers (solid; not in prompt table -> assumption)
}

LAYERS = {   # name: (colour, lineweight 1/100 mm)
    "OUTLINE": (7, 50), "HATCH-RC": (8, 13), "HATCH-MASONRY": (9, 13), "HATCH-BLIND": (9, 13),
    "HATCH-FILL": (32, 13), "HATCH-MURRAM": (34, 13), "HATCH-SAND": (53, 13), "HATCH-EARTH": (253, 13),
    "HATCH-BITUMEN": (250, 13), "REINF": (1, 35), "DPM": (4, 18), "BREAKLINE": (7, 35),
    "DIM": (3, 18), "ANN": (5, 18), "CENTRELINE": (6, 13), "TITLE": (7, 35), "GL": (7, 70),
}

ASSUMPTIONS = []
def assume(sec, text):
    ASSUMPTIONS.append((sec, text))


# =============================================================== SHARED SECTION PARAMETERS
# Kerb/channel/bed edge assembly used by A-A and B-B (mirror images of one another)
EDGE = dict(
    bed_w=450,          # A-A / B-B: shown 450
    toe_road=100,       # bed toe on carriageway side (not dimensioned -> assumption)
    ch_w=125, ch_h=125, # 125x125 PCC channel
    kerb_w=125, kerb_h=250,   # 250x125 PCC kerb
    kerb_batter=50,     # horizontal setback of the sloped kerb face at top (drawn sloped; value assumed)
    sub_t=150,          # B-B: 150 murram filling (A-A: unlabelled -> same value assumed)
    hc_t=100,           # 100 hardcore
    mac_t=50,           # 50 bitumen macadam
)


def derive_bed_t(p):
    """Bed thickness is NOT dimensioned. It is derived so that the macadam surface meets the channel lip
    (both drawings show them flush) and the bed is flush with the sub-base underside."""
    bed_t = p["sub_t"] + p["hc_t"] + p["mac_t"] - p["ch_h"]
    if bed_t <= 0:
        raise ValueError("Pavement build-up lower than channel: bed thickness would be <= 0")
    return bed_t


# =============================================================== SHEET (coordinate transform + draw stack)
class Sheet:
    def __init__(self, msp, name, ox=0.0, oy=0.0, mirror=False):
        self.msp, self.name, self.ox, self.oy = msp, name, ox, oy
        self.sx = -1 if mirror else 1
        self.comps, self.breaks, self.ann_rows = [], [], []

    def P(self, x, y):
        return (self.ox + self.sx * x, self.oy + y)

    # ---- registration (drawn later by flush so draw order is hatch -> outline)
    def add(self, name, pts, hatch=None, skip=(), note=""):
        self.comps.append(dict(name=name, pts=pts, hatch=hatch, skip=set(skip), note=note))

    def flush(self):
        for c in self.comps:                      # 1. hatches
            if not c["hatch"]:
                continue
            layer, pat, scale, col = HATCH[c["hatch"]]
            h = self.msp.add_hatch(color=col, dxfattribs={"layer": layer})
            if pat == "SOLID":
                h.set_solid_fill(color=col)
            else:
                h.set_pattern_fill(pat, color=col, scale=scale)
            h.paths.add_polyline_path([self.P(*p) for p in c["pts"]], is_closed=True)
        for c in self.comps:                      # 2. outlines
            pts, n = c["pts"], len(c["pts"])
            if not c["skip"]:
                self.msp.add_lwpolyline([self.P(*p) for p in pts], close=True, dxfattribs={"layer": "OUTLINE"})
            else:
                for i in range(n):
                    if i in c["skip"]:
                        continue
                    self.msp.add_line(self.P(*pts[i]), self.P(*pts[(i + 1) % n]), dxfattribs={"layer": "OUTLINE"})

    # ---- text
    def text(self, pt, s, h=TXT_H, align=TA.LEFT, layer="ANN", rot=0, raw=False):
        p = pt if raw else self.P(*pt)
        t = self.msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
        t.set_placement(p, align=align)
        return t

    # ---- break lines (single polyline with Z notch, sits ON the boundary)
    def hbreak(self, x0, x1, y, amp, name, represents=""):
        mid, d = (x0 + x1) / 2, amp * BREAK_D_RATIO
        pts = [(x0, y), (mid - d, y), (mid - d, y + amp), (mid + d, y - amp), (mid + d, y), (x1, y)]
        self.msp.add_lwpolyline([self.P(*p) for p in pts], dxfattribs={"layer": "BREAKLINE"})
        self.breaks.append((name, "horizontal", f"Y={y:g}", f"X {x0:g}..{x1:g}", represents))

    def vbreak(self, x, y0, y1, amp, name, represents=""):
        mid, d = (y0 + y1) / 2, amp * BREAK_D_RATIO
        pts = [(x, y0), (x, mid - d), (x + amp, mid - d), (x - amp, mid + d), (x, mid + d), (x, y1)]
        self.msp.add_lwpolyline([self.P(*p) for p in pts], dxfattribs={"layer": "BREAKLINE"})
        self.breaks.append((name, "vertical", f"X={x:g}", f"Y {y0:g}..{y1:g}", represents))

    # ---- ground line with 45 deg ticks on earth side (below the line)
    def ground_line(self, x0, x1, y, tick=55, pitch=150):
        self.msp.add_lwpolyline([self.P(x0, y), self.P(x1, y)], dxfattribs={"layer": "GL", "const_width": 8})
        x = x0 + pitch / 2
        while x < x1 - 1:
            self.msp.add_line(self.P(x, y), self.P(x - tick, y - tick), dxfattribs={"layer": "GL"})
            x += pitch

    # ---- dimensions (manual: ext lines + dim line + oblique ticks + parallel text)
    def dim_h(self, x0, x1, y, txt, ey0, ey1=None, th=DIM_TXT_H):
        ey1 = ey0 if ey1 is None else ey1
        for x, ey in ((x0, ey0), (x1, ey1)):
            s = 1 if y > ey else -1
            self.msp.add_line(self.P(x, ey + s * EXT_GAP), self.P(x, y + s * EXT_OVR), dxfattribs={"layer": "DIM"})
            self.msp.add_line(self.P(x - TICK, y - TICK), self.P(x + TICK, y + TICK), dxfattribs={"layer": "DIM"})
        self.msp.add_line(self.P(x0, y), self.P(x1, y), dxfattribs={"layer": "DIM"})
        self.text(((x0 + x1) / 2, y + th * 0.35), txt, th, TA.BOTTOM_CENTER, "DIM")

    def dim_v(self, x, y0, y1, txt, ex0, ex1=None, th=DIM_TXT_H):
        ex1 = ex0 if ex1 is None else ex1
        for y, ex in ((y0, ex0), (y1, ex1)):
            s = 1 if x > ex else -1
            self.msp.add_line(self.P(ex + s * EXT_GAP, y), self.P(x + s * EXT_OVR, y), dxfattribs={"layer": "DIM"})
            self.msp.add_line(self.P(x - TICK, y - TICK), self.P(x + TICK, y + TICK), dxfattribs={"layer": "DIM"})
        self.msp.add_line(self.P(x, y0), self.P(x, y1), dxfattribs={"layer": "DIM"})
        self.text((x - th * 0.35, (y0 + y1) / 2), txt, th, TA.BOTTOM_CENTER, "DIM", rot=90 if self.sx == 1 else 90)

    # ---- leaders. One column of rows; closest tip gets the innermost row so leaders never cross.
    def label_group(self, items, col_x, row0, direction):
        """items: [(tip_xy, text or [lines])]; direction 'up' or 'down'; col_x is where the leader tail ends."""
        sgn = 1 if direction == "up" else -1
        order = sorted(items, key=lambda it: abs(it[0][0] - col_x))
        for k, (tip, text) in enumerate(order):
            ry = row0 + sgn * k * LEAD_GAP
            self.msp.add_lwpolyline([self.P(*tip), self.P(tip[0], ry), self.P(col_x, ry)], dxfattribs={"layer": "ANN"})
            a = ARROW
            base = tip[1] + sgn * a
            self.msp.add_solid([self.P(*tip), self.P(tip[0] - a / 3, base), self.P(tip[0] + a / 3, base)],
                               dxfattribs={"layer": "ANN"})
            lines = text if isinstance(text, list) else [text]
            right = self.P(col_x, ry)[0] > self.P(*tip)[0]
            for j, ln in enumerate(lines):
                self.text(self.P(col_x, ry), ln, TXT_H, TA.LEFT if right else TA.RIGHT, "ANN",
                          raw=True) if j == 0 else None
                if j > 0:
                    px, py = self.P(col_x, ry)
                    self.text((px + (30 if right else -30), py - j * (TXT_H + 12) - 0), ln, TXT_H,
                              TA.LEFT if right else TA.RIGHT, "ANN", raw=True)
            # shift first line slightly clear of tail end
            self.ann_rows.append((self.name, text if isinstance(text, str) else " / ".join(text),
                                  f"tip=({tip[0]:g},{tip[1]:g})", f"row Y={ry:g}", col_x))

    def title(self, cx, y, main, sub):
        self.text((cx, y), main, TITLE_H, TA.MIDDLE_CENTER, "TITLE")
        w = len(main) * TITLE_H * 0.62
        a = self.P(cx - w / 2, y - TITLE_H * 0.75)
        b = self.P(cx + w / 2, y - TITLE_H * 0.75)
        self.msp.add_lwpolyline([a, b], dxfattribs={"layer": "TITLE", "const_width": 8})
        self.text((cx, y - TITLE_H * 1.3), sub, SUB_H, TA.MIDDLE_CENTER, "TITLE")


def arc_pts(cx, cy, r, a0, a1, n=24):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


# =============================================================== SHARED: KERB / CHANNEL / BED ASSEMBLY (A-A, B-B)
def draw_edge_assembly(sh, p, road_run, slope_face, bed_t):
    """Canonical orientation: road at -x, earth/verge at +x. y=0 = top of C10 bed (kerb & channel seat).
    Returns key levels. Components registered; nothing drawn until sh.flush()."""
    bw, tr = p["bed_w"], p["toe_road"]
    chx0 = tr
    chx1 = chx0 + p["ch_w"]
    kx0, kx1 = chx1, chx1 + p["kerb_w"]
    sub_top = -bed_t + p["sub_t"]
    hc_top = sub_top + p["hc_t"]
    mac_top = hc_top + p["mac_t"]
    assert abs(mac_top - p["ch_h"]) < 1e-6, "Surface must meet channel lip"
    L = road_run

    # C10 bed
    sh.add("C10 concrete bed", [(0, -bed_t), (bw, -bed_t), (bw, 0), (0, 0)], "BLIND")
    # Sub-base (murram) -- butts against bed face at x=0 (cut edge at -L is replaced by break line)
    sh.add("Murram sub-base", [(-L, -bed_t), (0, -bed_t), (0, sub_top), (-L, sub_top)], "MURRAM", skip=(3,))
    # Hardcore: steps up over bed toe (bed top y=0) to channel front
    sh.add("Hardcore", [(-L, sub_top), (0, sub_top), (0, 0), (chx0, 0), (chx0, hc_top), (-L, hc_top)],
           "FILL", skip=(5,))
    # Bitumen macadam wearing surface
    sh.add("Bitumen macadam", [(-L, hc_top), (chx0, hc_top), (chx0, mac_top), (-L, mac_top)], "BITUMEN", skip=(3,))
    # Channel
    sh.add("PCC channel", [(chx0, 0), (chx1, 0), (chx1, p["ch_h"]), (chx0, p["ch_h"])], "RC")
    # Kerb: sloped face on 'front' (road side) or 'back' (earth side)
    kh, kb, kw = p["kerb_h"], p["kerb_batter"], p["kerb_w"]
    mid = p["ch_h"]
    if slope_face == "front":
        kpts = [(kx0, 0), (kx1, 0), (kx1, kh), (kx0 + kb, kh), (kx0, mid)]
    else:
        kpts = [(kx0, 0), (kx1, 0), (kx1 - kb, kh) if False else (kx1, mid), (kx1 - kb, kh), (kx0, kh)]
    sh.add("PCC kerb", kpts, "RC")
    return dict(chx0=chx0, chx1=chx1, kx0=kx0, kx1=kx1, sub_top=sub_top, hc_top=hc_top, mac_top=mac_top, gl=kh)


# =============================================================== SECTION A-A
def draw_section_AA(sh):
    p = dict(EDGE)
    bed_t = derive_bed_t(p)
    L = 1000
    k = draw_edge_assembly(sh, p, L, "front", bed_t)
    GL, x_end = k["gl"], 900
    # earth behind kerb (GL at kerb top, as drawn)
    sh.add("Earth", [(k["kx1"], GL), (x_end, GL), (x_end, -bed_t), (p["bed_w"], -bed_t), (p["bed_w"], 0),
                     (k["kx1"], 0)], "EARTH", skip=(1,))
    assume("A-A", "Sub-base under hardcore is unlabelled on the source; 150mm murram taken from B-B.")
    assume("A-A", f"C10 bed thickness not dimensioned: derived = sub-base+hardcore+macadam-channel = {bed_t}mm "
                  "so the macadam surface meets the channel lip.")
    assume("A-A", "Bed toes (100mm each side of channel+kerb), kerb face batter (50mm) and open road length are assumed.")
    sh.flush()
    sh.ground_line(k["kx1"], x_end, GL)
    sh.vbreak(-L, -bed_t, k["mac_top"], 40, "A-A road side", "carriageway/parking continues (length unstated)")
    sh.vbreak(x_end, -bed_t, GL, 40, "A-A earth side", "ground continues")
    sh.dim_h(0, p["bed_w"], -bed_t - 80, "450", -bed_t)
    sh.label_group([((-L * 0.55, (k["hc_top"] + k["mac_top"]) / 2), "50 mm THICK BITUMEN MACADAM"),
                    ((p["toe_road"] + p["ch_w"] / 2, p["ch_h"] / 2), "125 x 125 mm PCC CHANNEL"),
                    ((k["kx0"] + 80, 80), "250 x 125 mm PCC KERB"),
                    ((p["bed_w"] - 45, -bed_t / 2), "CONCRETE CLASS C10")],
                   x_end + 250, GL + 140, "up")
    sh.label_group([((-L * 0.55, (k["sub_top"] + k["hc_top"]) / 2 - 0 + 0), "100 mm HARDCORE"),
                    ((-L * 0.35, (-bed_t + k["sub_top"]) / 2), "MURRAM SUB-BASE (150, ASSUMED)")],
                   -L - 250, -bed_t - 130, "down")
    sh.text(((-L + x_end) / 2 - 200, -bed_t - 520), "NOTES: PROVIDE ROAD FURNITURE.  SITE IS NOT BUSHY.", TXT_H,
            TA.MIDDLE_CENTER)
    sh.title(150, -bed_t - 760, "SECTION A-A", "DRG No. 02(b)  -  dimensions in mm")
    return dict(cx=0, extent=(-L - 900, x_end + 1300))


# =============================================================== SECTION B-B
def draw_section_BB(sh):
    p = dict(EDGE)
    bed_t = derive_bed_t(p)
    L = 1500                                  # drawn carriageway; true = 7000
    k = draw_edge_assembly(sh, p, L, "back", bed_t)
    GL = k["gl"]
    verge_drawn = 1000
    edging, slab_w, n_slab, slab_t, sand_t = 125, 600, 2, 50, 150
    tr0 = k["kx1"] + verge_drawn
    inner = slab_w * n_slab                    # 1200
    tr1 = tr0 + 2 * edging + inner
    x_end = tr1 + 300
    tb = GL - slab_t - sand_t                  # trench bottom
    sh.add("Earth / verge", [(k["kx1"], GL), (tr0, GL), (tr0, tb), (tr1, tb), (tr1, GL), (x_end, GL),
                             (x_end, -bed_t), (p["bed_w"], -bed_t), (p["bed_w"], 0), (k["kx1"], 0)],
           "EARTH", skip=(5,))
    sh.add("Edging L", [(tr0, tb), (tr0 + edging, tb), (tr0 + edging, GL), (tr0, GL)], "BLIND")
    sh.add("Edging R", [(tr1 - edging, tb), (tr1, tb), (tr1, GL), (tr1 - edging, GL)], "BLIND")
    sh.add("Sand bed", [(tr0 + edging, tb), (tr1 - edging, tb), (tr1 - edging, GL - slab_t), (tr0 + edging, GL - slab_t)],
           "SAND")
    for i in range(n_slab):
        sx0 = tr0 + edging + i * slab_w
        sh.add(f"PCC slab {i+1}", [(sx0, GL - slab_t), (sx0 + slab_w, GL - slab_t), (sx0 + slab_w, GL), (sx0, GL)], "RC")
    assume("B-B", "Footpath: 1200 read as clear width between edgings (2 x 600 slabs); edgings 125 wide outside it, "
                  "edging depth = slab + sand bed. Source sketch is not to scale.")
    assume("B-B", "Verge width is labelled VERGE but not dimensioned: 1000mm drawn, ground broken beyond footpath.")
    assume("B-B", f"Bed thickness derived = {bed_t}mm (sub-base 150 + hardcore 100 + macadam 50 - channel 125) "
                  "so surface meets channel lip; kerb slope drawn on verge (back) face as in source.")
    assume("B-B", f"Carriageway 7000 shown compressed: {L}mm drawn, break represents {7000 - L - k['chx0']}mm.")
    sh.flush()
    sh.ground_line(k["kx1"], tr0, GL)
    sh.ground_line(tr1, x_end, GL)
    sh.vbreak(-L, -bed_t, k["mac_top"], 40, "B-B road end", f"{7000 - L - k['chx0']}mm of carriageway")
    sh.vbreak(x_end, -bed_t, GL, 40, "B-B ground end", "ground continues")
    # dimensions (top): 7000 above road, VERGE and 1200 above ground
    sh.dim_h(k["chx0"], -L, k["mac_top"] + 90, "7000 (COMPRESSED)", k["mac_top"])
    sh.dim_h(k["kx1"], tr0, GL + 120, "VERGE", GL)
    sh.dim_h(tr0 + edging, tr1 - edging, GL + 120, "1200", GL)
    sh.dim_h(0, p["bed_w"], -bed_t - 80, "450", -bed_t)
    # labels: road side (screen right = canonical -x)
    colR = -L - 250
    sh.label_group([((p["toe_road"] + p["ch_w"] / 2, p["ch_h"] / 2), "125 x 125 mm PCC CHANNEL"),
                    ((k["kx0"] + 90, 120), "250 x 125 mm PCC KERB")],
                   colR, GL + 160, "up")
    sh.label_group([((-L * 0.6, (k["hc_top"] + k["mac_top"]) / 2), "50 mm THICK BITUMEN MACADAM"),
                    ((-L * 0.45, (k["sub_top"] + k["hc_top"]) / 2), "100 mm HARDCORE"),
                    ((-L * 0.3, (-bed_t + k["sub_top"]) / 2), "150 mm MURRAM FILLING"),
                    ((p["bed_w"] - 45, -bed_t / 2), "CONCRETE CLASS C10")],
                   colR, -bed_t - 200, "down")
    # labels: footpath (screen left = canonical +x)
    colL = x_end + 250
    sh.label_group([((tr0 + edging + slab_w / 2, GL - slab_t / 2), "600 x 600 x 50 mm PCC SLAB"),
                    ((tr0 + edging / 2, (tb + GL) / 2), "125 mm WIDE EDGING"),
                    ((tr0 + edging + slab_w + 150, tb + sand_t / 2), "150 mm SAND BED")],
                   colL, -bed_t - 200, "down")
    sh.title(-L / 2 + 1000, -bed_t - 760, "SECTION B-B", "DRG No. 02(a)  -  dimensions in mm")
    return dict(extent=(-L - 1600, x_end + 1500))


# =============================================================== SECTION C-C
def draw_section_CC(sh):
    # ---- parameters (DRG 01)
    kerb_w, kerb_h = 125, 200        # 125x200 PCC kerb
    ch_w, ch_h = 125, 100            # 125x100 PCC channel
    surf_t, base_t = 15, 30          # 15 surfacing, 30 base course
    hc_t = 200                       # 200 hardcore
    mur_left, mur_right = 250, 350   # murram sub-base thickness at each kerb
    crossfall = 0.025                # ASSUMED 1:40 (not on drawing)
    piece = 1000                     # drawn length of each carriageway piece
    gap = 150                        # drawn gap at the break
    red_t, grass_w, back_hc = 150, 450, 100
    rise = mur_right - mur_left      # top rises by the murram thickness difference (flat formation)
    half = rise / crossfall          # true carriageway width left kerb->right kerb
    x0 = ch_w                        # channel front (x=0 at channel back / kerb front)
    pave = surf_t + base_t           # bituminous total
    top = lambda tx: crossfall * (tx - x0)
    mb = -(pave + hc_t + mur_left)   # flat murram bottom
    # ---- true -> drawn mapping for right piece
    ra_true = x0 + half - piece
    rb_true = x0 + half
    off = ra_true - (x0 + piece + gap)
    D = lambda tx: tx - off
    xa, xb = x0, x0 + piece                     # left piece (drawn = true)
    xc, xd = D(ra_true), D(rb_true)             # right piece drawn start / right kerb front
    kx0, kx1 = -kerb_w, 0                       # left kerb ; channel 0..ch_w
    xk2 = xd + kerb_w
    x_end = xk2 + back_hc
    XL = -kerb_w - 500
    x_far = x_end + grass_w
    gl_l = kerb_h - ch_h             # kerb top (channel top = 0, bottom = -ch_h)
    gl_r = top(rb_true) + (kerb_h - ch_h)
    mach = lambda tx, d: top(tx) - d
    assume("C-C", "Crossfall not on drawing: 2.5% (1:40) ASSUMED. Carriageway width follows from the 100mm "
                  f"murram thickness difference (250 -> 350): {half:g}mm kerb-to-kerb.")
    assume("C-C", f"Break represents {ra_true - xb:g}mm of carriageway; each side drawn {piece}mm.")
    assume("C-C", "Kerb bottom flush with channel bottom (200 vs 100 high => 100mm upstand over channel lip); GL at kerb top. "
                  "Right kerb seated 100mm below surface; 100mm hardcore shoulder behind it; '100/350/100' ticks on the "
                  "source interpreted as shoulder & murram depth (not otherwise drawable).")
    assume("C-C", f"Existing red soil band drawn {red_t}mm deep (thickness not given); vegetable soil (150) is a note only.")

    # ---- components
    sh.add("Earth left", [(XL, gl_l), (kx0, gl_l), (kx0, mb), (XL, mb)], "EARTH", skip=(3,))
    sh.add("Red soil (existing)", [(XL, mb), (x_far, mb), (x_far, mb - red_t), (XL, mb - red_t)], "EARTH", skip=(3,))
    sh.add("Left PCC kerb", [(kx0, -ch_h), (kx1, -ch_h), (kx1, kerb_h - ch_h), (kx0, kerb_h - ch_h)], "RC")
    sh.add("PCC channel", [(kx1, -ch_h), (ch_w, -ch_h), (ch_w, 0), (kx1, 0)], "RC")
    yl = lambda tx, d: top(tx) - d
    # left piece
    sh.add("Murram (L)", [(kx0, mb), (kx0, -pave - hc_t), (xb, yl(xb, pave + hc_t)), (xb, mb)], "MURRAM", skip=(2,))
    sh.add("Hardcore (L)", [(kx0, -pave - hc_t), (kx0, -ch_h), (x0, -ch_h), (x0, yl(x0, pave)),
                            (xb, yl(xb, pave)), (xb, yl(xb, pave + hc_t))], "FILL", skip=(4,))
    sh.add("Base course (L)", [(x0, yl(x0, surf_t)), (xb, yl(xb, surf_t)), (xb, yl(xb, pave)), (x0, yl(x0, pave))],
           "BITUMEN", skip=(1,))
    sh.add("Surfacing (L)", [(x0, yl(x0, 0)), (xb, yl(xb, 0)), (xb, yl(xb, surf_t)), (x0, yl(x0, surf_t))],
           "BITUMEN", skip=(1,))
    # right piece (true heights, drawn positions)
    ty = lambda tx, d: top(tx) - d
    sh.add("Murram (R)", [(xc, ty(ra_true, pave + hc_t)), (x_end, ty(rb_true, pave + hc_t)), (x_end, mb), (xc, mb)],
           "MURRAM", skip=(3,))
    sh.add("Hardcore (R)", [(xc, ty(ra_true, pave)), (xd, ty(rb_true, pave)), (xd, ty(rb_true, 0) - 100),
                            (x_end, ty(rb_true, 0) - 100), (x_end, ty(rb_true, pave + hc_t)),
                            (xc, ty(ra_true, pave + hc_t))], "FILL", skip=(5,))
    sh.add("Base course (R)", [(xc, ty(ra_true, surf_t)), (xd, ty(rb_true, surf_t)), (xd, ty(rb_true, pave)),
                               (xc, ty(ra_true, pave))], "BITUMEN", skip=(3,))
    sh.add("Surfacing (R)", [(xc, ty(ra_true, 0)), (xd, ty(rb_true, 0)), (xd, ty(rb_true, surf_t)),
                             (xc, ty(ra_true, surf_t))], "BITUMEN", skip=(3,))
    kb = ty(rb_true, 0) - 100
    sh.add("Right PCC kerb", [(xd, kb), (xk2, kb), (xk2, kb + kerb_h), (xd, kb + kerb_h)], "RC")
    sh.add("Earth right (grassed)", [(xk2, kb + kerb_h), (x_far, kb + kerb_h), (x_far, mb), (x_end, mb),
                                     (x_end, kb), (xk2, kb)], "EARTH")
    sh.flush()
    sh.ground_line(XL, kx0, gl_l)
    sh.ground_line(xk2, x_far, kb + kerb_h)
    sh.vbreak(xb, mb, top(xb), 30, "C-C left cut", f"{ra_true - xb:g}mm carriageway")
    sh.vbreak(xc, mb, ty(ra_true, 0), 30, "C-C right cut", f"{ra_true - xb:g}mm carriageway")
    # dimensions
    sh.dim_v(XL - 130, -pave - hc_t, mb, "250", kx0)
    sh.dim_v(x_far + 130, ty(rb_true, pave + hc_t), mb, "350", x_end)
        # labels
    colR = x_far + 400
    sh.label_group([((kx0 + kerb_w / 2, 40), "125 x 200 PCC KERB"),
                    ((kx1 + ch_w / 2, -ch_h / 2), "125 x 100 PCC CHANNEL"),
                    ((x0 + 400, yl(x0 + 400, surf_t / 2)), "15 mm BITUMEN MACADAM SURFACING"),
                    ((x0 + 200, yl(x0 + 200, surf_t + base_t / 2)), "30 mm BITUMEN MACADAM BASE COURSE")],
                   colR, gl_r + 250, "up")
    sh.label_group([((x0 + 300, yl(x0 + 300, pave + hc_t / 2)), "200 mm HARDCORE"),
                    ((x0 + 600, mb + 90), "MURRAM SUB-BASE"),
                    ((x_far - 200, mb - red_t / 2), "EXISTING RED SOIL")],
                   colR, mb - red_t - 200, "down")
    sh.text((xk2 + 250, kb + kerb_h + 60), "GRASSED AREA", TXT_H, TA.LEFT)
    sh.text((XL + 40, gl_l + 40), "G.L.", TXT_H, TA.LEFT)
    sh.text(((XL + x_far) / 2, mb - red_t - 520), "NOTES: 1. SITE IS BUSHY   2. VEGETABLE SOIL AV. 150mm THICK",
            TXT_H, TA.MIDDLE_CENTER)
    sh.title((XL + x_far) / 2, mb - red_t - 780, "SECTION C-C", "DRG No. 01  -  dimensions in mm (carriageway compressed)")
    return dict(extent=(XL - 200, x_far + 1500))


# =============================================================== SECTION X-X
def draw_section_XX(sh):
    # ---- parameters (Q4 drawing)
    drain_w, gap_w, road_w = 2000, 500, 1200
    drain_d = 750
    slab_t = 75                         # 600x225x75 slabs
    slab_len = 225                      # slab dimension laid along slope (joints drawn)
    block_w, arc_r = 450, 175           # invert block 450 wide (ASSUMED), 350 dia channel (r=175)
    block_top = -500                    # rim level (ASSUMED so channel depth 175 + 75 base fits 750)
    prem_t, hc_t, mur_t = 50, 200, 200  # 450 total pavement depth (450 on drawing)
    ch_w, ch_h, kerb_w, kerb_h = 125, 100, 125, 250
    back_w, bed_t, bed_w = 100, 150, 500
    gl = 0
    prem_top = -(kerb_h - ch_h)         # kerb top at GL; channel top = kerb top - (kerb_h - ch_h)
    red_t, x_L, x_R_extra = 150, -300, 350
    assume("X-X", "Pavement depth 450 read as premix 50 + hardcore 200 + murram 200 (murram thickness inferred).")
    assume("X-X", "'125x50 pcc kerb' read as 125 wide x 250 high (250 is dimensioned beside it); kerb top = GL.")
    assume("X-X", "Concrete 1:3:6 bed 150 thick x 500 wide: seated under channel+kerb, 150 toe on earth side; "
                  "backing 100 wide, top at channel level.")
    assume("X-X", "Invert block 450 wide, rim at -500, 350 dia semicircular channel (r 175 = the 175 dimension), 75 base; "
                  "slabs laid on slope between GL edge and block rim. 3 slab courses / joints not resolvable: joints at 225 pitch.")
    assume("X-X", "Road left edge at 2500 is a cut (break); 500 strip between drain and road shown as undisturbed ground.")
    # ---- invert drain geometry
    A = (0, gl)
    B = (drain_w / 2 - block_w / 2, block_top)
    dx, dy = B[0] - A[0], B[1] - A[1]
    ln = math.hypot(dx, dy)
    nx, ny = -dy / ln * -1, dx / ln * -1           # downward normal
    nx, ny = (dy / ln, -dx / ln)                    # (dy,-dx)/L : points down-left
    if ny > 0:
        nx, ny = -nx, -ny
    A2 = (A[0] + slab_t * nx, A[1] + slab_t * ny)
    B2 = (B[0] + slab_t * nx, B[1] + slab_t * ny)
    # point on underside line where x = B[0]
    t = (B[0] - B2[0]) / (dx / ln)
    B3 = (B[0], B2[1] + t * dy / ln)
    mir = lambda q: (drain_w - q[0], q[1])
    sh.add("Earth under drain (L)", [(x_L, gl), A, A2, B2, B3, (B[0], -drain_d), (x_L, -drain_d)], "EARTH", skip=(6,))
    xr0, xr1 = drain_w + gap_w, drain_w + gap_w + road_w
    bx = xr1 - back_w - kerb_w - ch_w        # channel front x (road carriageway ends here)
    xk0, xk1 = bx + ch_w, bx + ch_w + kerb_w
    xb_end = bx + bed_w
    x_far = xb_end + x_R_extra
    base_y = prem_top - prem_t
    hc_bot = base_y - hc_t
    mb = hc_bot - mur_t
    bed_top = prem_top - ch_h
    bed_bot = bed_top - bed_t
    assert abs(bed_bot - hc_bot) < 1e-6, "bed bottom should be flush with hardcore bottom"
    sh.add("Earth ground strip + under drain (R)", [mir(A), (xr0, gl), (xr0, -drain_d), mir((B[0], -drain_d)),
                                                    mir(B3), mir(B2), mir(A2)], "EARTH", skip=(1,))
    arc = arc_pts(drain_w / 2, block_top, arc_r, 0, -180)
    sh.add("Invert block", [(drain_w / 2 - block_w / 2, -drain_d), (drain_w / 2 + block_w / 2, -drain_d),
                            (drain_w / 2 + block_w / 2, block_top)] + arc + [(drain_w / 2 - block_w / 2, block_top)], "RC")
    sh.add("PCC slabs (L)", [A, B, B2, A2], "RC")
    sh.add("PCC slabs (R)", [mir(A), mir(B), mir(B2), mir(A2)], "RC")
    # road
    sh.add("Red soil band", [(xr0, mb), (x_far, mb), (x_far, mb - red_t), (xr0, mb - red_t)], "EARTH", skip=(3,))
    sh.add("Murram filling", [(xr0, mb), (xr0, hc_bot), (xb_end, hc_bot), (xb_end, mb)], "MURRAM", skip=(0,))
    sh.add("Hardcore filling", [(xr0, hc_bot), (xr0, base_y), (bx, base_y), (bx, hc_bot)], "FILL", skip=(0,))
    sh.add("Bitumen premix", [(xr0, base_y), (xr0, prem_top), (bx, prem_top), (bx, base_y)], "BITUMEN", skip=(0,))
    sh.add("Concrete bed 1:3:6", [(bx, bed_bot), (xb_end, bed_bot), (xb_end, bed_top), (bx, bed_top)], "BLIND")
    sh.add("PCC channel", [(bx, bed_top), (xk0, bed_top), (xk0, prem_top), (bx, prem_top)], "RC")
    sh.add("PCC kerb", [(xk0, bed_top), (xk1, bed_top), (xk1, bed_top + kerb_h), (xk0, bed_top + kerb_h)], "RC")
    sh.add("Concrete backing", [(xk1, bed_top), (xk1 + back_w, bed_top), (xk1 + back_w, prem_top), (xk1, prem_top)], "BLIND")
    sh.add("Earth behind kerb", [(xk1, gl), (x_far, gl), (x_far, mb), (xb_end, mb), (xb_end, bed_bot),
                                 (xb_end, bed_top), (xk1 + back_w, bed_top), (xk1 + back_w, prem_top), (xk1, prem_top)],
           "EARTH")
    sh.flush()
    # slab joints (225 pitch along slope)
    for s in (+1, -1):
        for i in range(1, int(ln // slab_len) + 1):
            f = i * slab_len / ln
            px, py = A[0] + dx * f, A[1] + dy * f
            q = (px + slab_t * nx, py + slab_t * ny)
            if s == -1:
                px, q = drain_w - px, (drain_w - q[0], q[1])
                py = A[1] + dy * f
            else:
                q = q
            sh.msp.add_line(sh.P(px, py), sh.P(*q), dxfattribs={"layer": "OUTLINE"})
    sh.ground_line(x_L, 0, gl)
    sh.ground_line(drain_w, xr0, gl)
    sh.ground_line(xk1, x_far, gl)
    sh.vbreak(xr0, mb, prem_top, 30, "X-X road left cut", "carriageway continues")
    # dimensions (top)
    dy_ = gl + 220
    sh.dim_h(0, drain_w, dy_, "2000", gl)
    sh.dim_h(drain_w, xr0, dy_, "500", gl)
    sh.dim_h(xr0, xr1, dy_, "1200", gl)
    sh.dim_v(x_L - 120, gl, -drain_d, "750", x_L)
    sh.dim_v(drain_w / 2 + 50, block_top - arc_r, block_top, "175", drain_w / 2 + 90)
    sh.dim_v(x_far + 120, prem_top, mb, "450", x_far)
    sh.dim_h(bx, xb_end, bed_bot - 90, "500", bed_bot)
    # labels
    colR = x_far + 350
    sh.label_group([((bx / 1 - 600, (prem_top + base_y) / 2), "50 mm BITUMEN PREMIX"),
                    ((bx - 200, (base_y + hc_bot) / 2), "200 mm HARDCORE FILLING"),
                    ((bx - 300, (hc_bot + mb) / 2), "MURRAM FILLING"),
                    (((bx + xk0) / 2, (bed_top + prem_top) / 2), "125 x 100 PCC CHANNEL"),
                    (((xk0 + xk1) / 2, bed_top + 60), "125 x 250 PCC KERB"),
                    ((xk1 + back_w / 2, (bed_top + prem_top) / 2 - 15), "100 mm CONCRETE BACKING TO KERB"),
                    ((bx + 440, (bed_top + bed_bot) / 2), "150 mm th. CONC (1:3:6)")],
                   colR, mb - red_t - 150, "down")
    colL = x_L - 250
    sh.label_group([((drain_w * 0.2, A[1] + dy * 0.2 + ny * slab_t / 2), "PCC SLABS 600 x 225 x 75 mm"),
                    ((drain_w / 2, -drain_d + 45), "350 mm dia INVERT BLOCK")],
                   colL, -drain_d - 150, "down")
    sh.text(((x_L + x_far) / 2, mb - red_t - 1000),
            "NOTES: 1. VEGETABLE SOIL 150mm TO BE CART AWAY  2. SITE IS BUSHY  3. CONCRETE BACKING TO KERB 100mm THICK",
            TXT_H, TA.MIDDLE_CENTER)
    sh.title((x_L + x_far) / 2, mb - red_t - 1250, "SECTION X-X", "Q4 drawing  -  dimensions in mm")
    return dict(extent=(x_L - 1500, x_far + 1500))


# =============================================================== DOCUMENT / FILE HANDLING
def new_doc():
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2
    for n, (c, lw) in LAYERS.items():
        doc.layers.add(n, color=c, lineweight=lw)
    doc.layers.get("CENTRELINE").dxf.linetype = "CENTER"
    return doc


SECTIONS = [("CC", draw_section_CC, False), ("AA", draw_section_AA, False),
            ("BB", draw_section_BB, True), ("XX", draw_section_XX, False)]


def audit(sh):
    print(f"\n=== SECTION {sh.name}: GEOMETRY TABLE ===")
    print(f"{'Component':28s} {'X0':>8s} {'X1':>8s} {'Y0':>8s} {'Y1':>8s} {'W':>7s} {'H':>7s}  Hatch     Open (break) edges")
    for c in sh.comps:
        xs, ys = [p[0] for p in c["pts"]], [p[1] for p in c["pts"]]
        edges = ",".join(str(i) for i in sorted(c["skip"])) or "-"
        print(f"{c['name']:28s} {min(xs):8.0f} {max(xs):8.0f} {min(ys):8.0f} {max(ys):8.0f} "
              f"{max(xs)-min(xs):7.0f} {max(ys)-min(ys):7.0f}  {(c['hatch'] or '-'):9s} {edges}")
    print(f"--- BREAK LINES ({sh.name}) ---")
    for b in sh.breaks:
        print("  " + " | ".join(b))
    print(f"--- ANNOTATIONS ({sh.name}): unique rows ---")
    seen = set()
    for r in sh.ann_rows:
        key = (r[3], r[4])
        flag = "" if key not in seen else "  <-- DUPLICATE ROW"
        seen.add(key)
        print("  " + " | ".join(str(x) for x in r[1:]) + flag)
    print("--- REINFORCEMENT: none shown on source drawing (REINF layer empty) ---")


def build_all(out_dir="."):
    # one DXF per section + one combined sheet
    combined = new_doc()
    cm = combined.modelspace()
    y_cursor = 0
    sheets = []
    for tag, fn, mirror in SECTIONS:
        doc = new_doc()
        sh = Sheet(doc.modelspace(), tag, 0, 0, mirror)
        info = fn(sh)
        doc.saveas(f"{out_dir}/section_{tag}.dxf")
        sheets.append((tag, doc, sh))
        # combined: stack vertically
        sh2 = Sheet(cm, tag, 0, y_cursor, mirror)
        fn(sh2)
        y_cursor -= 4800
    combined.saveas(f"{out_dir}/paving_sections_all.dxf")
    for tag, doc, sh in sheets:
        audit(sh)
    print("\n=== ASSUMPTIONS / UNCERTAINTIES ===")
    for s, t in dict.fromkeys(ASSUMPTIONS):
        print(f"[{s}] {t}")
    return sheets


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    build_all(out)


if __name__ == "__main__":
    main()

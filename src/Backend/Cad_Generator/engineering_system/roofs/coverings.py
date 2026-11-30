"""
coverings.py -- Roof covering detail templates.

Templates:
  C01: Plain tile detail   (ridge, eave, verge, valley, abutment, hip)
  C02: Single-lap tile     (roll type + trough type -- ridge, eave)
  C03: Slate detail        (head-nailed + centre-nailed, ridge, eave)
  C04: GI / AC sheet       (ridge, eave, fixing)
  C05: Profiled metal sheet (trapezoidal, self-drilling fixings)
  C06: Built-up felt flat roof (3-layer, stone chippings)

Each detail is drawn at 1:10 or 1:5 (annotated) showing:
  - Rafter / purlin / batten
  - Covering unit with correct lap geometry
  - Fixing (nail, hook bolt, drive screw)
  - Weatherproofing (DPM / underlay / felt)
  - Key dimensions (gauge, lap, overhang)
  - Batten size and spacing
"""

import math, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from primitives import *

DIM_STEP = 300.0


# ═══════════════════════════════════════════════════════════════════════════
# SHARED COVERING HELPERS
# ═══════════════════════════════════════════════════════════════════════════

def _rafter_in_section(msp, ox, oy, pitch_deg, rafter_d=100.0, rafter_w=50.0,
                        length_shown=600.0):
    """
    Draw a rafter shown in section (as a sloped rectangle in elevation).
    ox,oy: bottom of rafter section (eave end).
    Returns slope unit vectors.
    """
    pitch = math.radians(pitch_deg)
    ux, uy = math.cos(pitch), math.sin(pitch)
    px, py = -uy, ux    # perpendicular outward (up-face direction)
    hw = rafter_d / 2.0
    # Rafter shown as full section (long rectangle along slope)
    ex = ox; ey = oy
    rx = ox + ux*length_shown; ry = oy + uy*length_shown
    bnd = [
        (ex+px*hw, ey+py*hw), (rx+px*hw, ry+py*hw),
        (rx-px*hw, ry-py*hw), (ex-px*hw, ey-py*hw),
    ]
    timber_fill(msp, bnd)
    return ux, uy, px, py


def _batten(msp, cx, cy, batten_w=38.0, batten_d=25.0, pitch_deg=0.0):
    """
    Draw a batten section at (cx, cy) on the slope.
    Battens run perpendicular to the slope direction (into the page),
    so in section they appear as small upright rectangles.
    """
    # Batten sits on top face of rafter, perpendicular to slope
    # In section view: small rectangle on top of rafter
    pitch = math.radians(pitch_deg)
    ux, uy = math.cos(pitch), math.sin(pitch)
    px, py = -uy, ux    # perpendicular (face direction)

    # Batten sits on rafter top face
    bw = batten_w / 2.0
    bd = batten_d
    # Four corners -- batten depth (bd) goes perpendicular to rafter face
    bnd = [
        (cx - ux*bw, cy - uy*bw),
        (cx + ux*bw, cy + uy*bw),
        (cx + ux*bw + px*bd, cy + uy*bw + py*bd),
        (cx - ux*bw + px*bd, cy - uy*bw + py*bd),
    ]
    timber_fill(msp, bnd)
    return bnd


def _nail(msp, cx, cy, length=60.0, pitch_deg=0.0):
    """Draw a nail symbol (thin line with head dot)."""
    pitch = math.radians(pitch_deg)
    px, py = -math.sin(pitch), math.cos(pitch)   # perpendicular to slope
    nx = cx + px*length; ny = cy + py*length
    ln(msp, (cx,cy), (nx,ny), "OUTLINE-THIN")
    circle(msp, nx, ny, 8.0, "OUTLINE-THIN")


def _hook_bolt(msp, cx, cy, depth=120.0):
    """Hook bolt symbol (vertical line + curved hook at bottom)."""
    ln(msp, (cx, cy), (cx, cy-depth), "OUTLINE-THIN")
    # Hook: small arc
    arc(msp, cx+15, cy-depth, 15.0, 180.0, 270.0, "OUTLINE-THIN")
    circle(msp, cx, cy, 10.0, "HATCH-STEEL")   # washer


def _drive_screw(msp, cx, cy, depth=80.0):
    """Drive screw symbol -- line with X head."""
    ln(msp, (cx, cy), (cx, cy-depth), "OUTLINE-THIN")
    d = 12
    ln(msp, (cx-d, cy+d), (cx+d, cy-d), "OUTLINE-THIN")
    ln(msp, (cx+d, cy+d), (cx-d, cy-d), "OUTLINE-THIN")


def _underlayer(msp, x0, x1, y, label="UNDERTILING FELT"):
    """Single underlay / felt layer shown as bold double line."""
    felt_line(msp, [(x0,y),(x1,y)], "HATCH-FELT")
    return y


# ═══════════════════════════════════════════════════════════════════════════
# C01: PLAIN TILE DETAIL
# ═══════════════════════════════════════════════════════════════════════════

def c01_plain_tile(msp, ox, oy, pitch_deg=40.0, params=None, drg_no="C01"):
    """
    Plain tile detail -- double lap.  Source: doc p.47-52, Figs 31-39.

    Tile dimensions:  265 × 165mm (standard plain tile)
    Head lap:          65mm (standard)
    Gauge:            (265 - 65) / 2 = 100mm
    Batten:           38 × 25mm softwood
    Nailing:          2 galvanised nails per tile at every 4th or 5th course
    Underlay:         Undertiling felt (pitched, lapped over battens)
    Min pitch:        35 deg (machine-pressed), 45 deg (handmade)

    Shows: eave detail, ridge detail, gauge calculation.
    Scale: 1:10
    """
    if params is None: params = {}
    TILE_L    = params.get("tile_length", 265.0)
    TILE_W    = params.get("tile_width",  165.0)
    LAP       = params.get("head_lap",     65.0)
    GAUGE     = plain_tile_gauge(TILE_L, LAP)   # = 100mm
    BATTEN_W  = 38.0; BATTEN_D = 25.0
    N_COURSES = 5
    RAFTER_D  = 100.0; RAFTER_W = 50.0
    SC        = 2.0    # scale multiplier for detail clarity (drawn at 2× for 1:10)

    # Scale all mm values
    tl  = TILE_L * SC
    tw  = TILE_W * SC    # not shown in section (into page)
    lap = LAP    * SC
    g   = GAUGE  * SC
    bw  = BATTEN_W * SC; bd = BATTEN_D * SC
    rd  = RAFTER_D * SC; rw = RAFTER_W * SC

    pitch     = math.radians(pitch_deg)
    ux, uy    = math.cos(pitch), math.sin(pitch)
    px, py    = -uy, ux   # perpendicular to slope (outward)

    # Draw rafter (long section view)
    slope_len = (N_COURSES + 2) * g + tl
    hw = rd / 2.0
    ex, ey = ox, oy
    rx_end = ex + ux*slope_len; ry_end = ey + uy*slope_len
    rafter_bnd = [
        (ex+px*hw,   ey+py*hw),   (rx_end+px*hw, ry_end+py*hw),
        (rx_end-px*hw, ry_end-py*hw), (ex-px*hw, ey-py*hw),
    ]
    timber_fill(msp, rafter_bnd)

    # Felt underlay on top of rafter (between rafter and battens)
    felt_pts = [(ex+px*hw, ey+py*hw), (rx_end+px*hw, ry_end+py*hw)]
    felt_line(msp, felt_pts)

    # -- Eave / under-eave course -------------------------------------
    # First tile starts at eave
    eave_batten_x = ex + px*(hw+bd) + ux*bw/2
    eave_batten_y = ey + py*(hw+bd) + uy*bw/2

    course_origins = []
    for i in range(N_COURSES + 1):
        # Batten position along slope
        bt_cx = ex + ux*(i*g + bw/2) + px*(hw+bd/2)
        bt_cy = ey + uy*(i*g + bw/2) + py*(hw+bd/2)
        _batten(msp, bt_cx, bt_cy, bw, bd, pitch_deg)
        course_origins.append((bt_cx, bt_cy))

    # -- Tile courses (shown as rectangles) ---------------------------
    tile_t = 12.0 * SC    # tile thickness (approx)
    for i in range(N_COURSES):
        # Tile sits on batten at course i, overlaps course i-1
        # Head (top of tile) nails to batten; tail hangs over lower batten
        bt_cx = ex + ux*(i*g)     + px*(hw+bd)
        bt_cy = ey + uy*(i*g)     + py*(hw+bd)
        tile_x0 = bt_cx - ux*lap
        tile_y0 = bt_cy - uy*lap
        tile_x1 = tile_x0 + ux*tl
        tile_y1 = tile_y0 + uy*tl

        # Tile as thin parallelogram
        t_bnd = [
            (tile_x0 + px*tile_t, tile_y0 + py*tile_t),
            (tile_x1 + px*tile_t, tile_y1 + py*tile_t),
            (tile_x1,              tile_y1),
            (tile_x0,              tile_y0),
        ]
        # Light hatch for tile (clay / concrete)
        poly(msp, t_bnd, "OUTLINE", closed=True)
        hatch_poly(msp, t_bnd, "ANSI31", 40.0, "HATCH-MASONRY", 45.0)

        # Nail at head of tile (every 4th course -- show on last)
        if i == N_COURSES - 1:
            nail_cx = bt_cx + px*(bd+tile_t)
            nail_cy = bt_cy + py*(bd+tile_t)
            _nail(msp, nail_cx, nail_cy, 40*SC, pitch_deg)

    # -- Ridge ---------------------------------------------------------
    # Half-round ridge tile at apex
    ridge_cx = rx_end - ux*tl/2
    ridge_cy = ry_end - uy*tl/2
    # Ridge tile shown as half-circle cross-section
    # Approximate with arc
    ridge_r = 110.0 * SC / 2
    arc(msp, ridge_cx + px*ridge_r, ridge_cy + py*ridge_r,
        ridge_r, 180+pitch_deg, 360+pitch_deg, "OUTLINE")

    # -- Key dimensions ------------------------------------------------
    # Gauge dimension (between battens)
    b0 = (ex + ux*0    + px*(hw+bd+tile_t+50*SC), ey + uy*0    + py*(hw+bd+tile_t+50*SC))
    b1 = (ex + ux*g    + px*(hw+bd+tile_t+50*SC), ey + uy*g    + py*(hw+bd+tile_t+50*SC))
    ln(msp, b0, b1, "DIM")

    # Gauge label (along slope)
    mid_gauge_x = (b0[0]+b1[0])/2 + px*40*SC
    mid_gauge_y = (b0[1]+b1[1])/2 + py*40*SC
    txt(msp, f"GAUGE = {int(GAUGE)}mm", mid_gauge_x, mid_gauge_y,
        TH_LABEL*0.9, "DIM", rot=pitch_deg)

    # Lap dimension
    lap_p0 = (ex + ux*bw/2   + px*(hw+bd+tile_t+120*SC),
              ey + uy*bw/2   + py*(hw+bd+tile_t+120*SC))
    lap_p1 = (ex + ux*(bw/2+lap) + px*(hw+bd+tile_t+120*SC),
              ey + uy*(bw/2+lap) + py*(hw+bd+tile_t+120*SC))
    ln(msp, lap_p0, lap_p1, "DIM")
    txt(msp, f"LAP = {int(LAP)}mm",
        (lap_p0[0]+lap_p1[0])/2 + px*30*SC,
        (lap_p0[1]+lap_p1[1])/2 + py*30*SC,
        TH_LABEL*0.9, "DIM", rot=pitch_deg)
    # -- Annotations ---------------------------------------------------
    ann_rx = rx_end + 600
    ann_y  = ry_end

    leader(msp,
           (ex + ux*(N_COURSES*g*0.5) + px*(hw+bd+tile_t),
            ey + uy*(N_COURSES*g*0.5) + py*(hw+bd+tile_t)),
           (ann_rx-300, ann_y - 200), ann_rx, ann_y - 250,
           [f"PLAIN TILES",
            f"{int(TILE_L)} x {int(TILE_W)}mm",
            "DOUBLE LAP"])
    leader(msp,
           course_origins[2],
           (ann_rx-300, ann_y - 600), ann_rx, ann_y - 650,
           [f"38 x 25 SOFTWOOD BATTENS",
            f"AT {int(GAUGE)}mm GAUGE"])
    leader(msp,
           (felt_pts[0][0]+ux*slope_len*0.4, felt_pts[0][1]+uy*slope_len*0.4),
           (ann_rx-300, ann_y - 1000), ann_rx, ann_y - 1050,
           ["UNDERTILING FELT", "(SARKING FELT)"])

    # Gauge formula box
    formula_y = oy - DIM_STEP * 2
    txt(msp, "GAUGE FORMULA:", ox, formula_y, TH_LABEL, "ANN")
    txt(msp,
        f"Gauge = (Tile length \u2212 Lap) \u00f7 2",
        ox, formula_y - TH_LABEL*1.8, TH_LABEL, "ANN")
    txt(msp,
        f"     = ({int(TILE_L)} \u2212 {int(LAP)}) \u00f7 2 = {int(GAUGE)}mm",
        ox, formula_y - TH_LABEL*3.6, TH_LABEL, "ANN")

    # Notes
    note(msp, ox, formula_y - DIM_STEP*2.5,
         [f"PITCH: {int(pitch_deg)}\u00b0  (min 35\u00b0 machine-pressed, 45\u00b0 handmade)",
          f"TILE: {int(TILE_L)} x {int(TILE_W)}mm PLAIN CLAY / CONCRETE",
          f"HEAD LAP: {int(LAP)}mm    GAUGE: {int(GAUGE)}mm",
          "BATTEN: 38 x 25mm SOFTWOOD AT GAUGE SPACING",
          "FIXING: 2 GALVANISED NAILS PER TILE AT EVERY 4th COURSE",
          "RIDGE: HALF-ROUND RIDGE TILE IN CM. MT. (1:3)",
          "AT LEAST TWO TILE THICKNESSES AT ALL POINTS"])

    drawing_title(msp, ox + slope_len/2, formula_y - DIM_STEP*5.5,
                  "PLAIN TILE DETAIL  (C01)", "1:10", drg_no)
    return dict(gauge=GAUGE, lap=LAP, pitch=pitch_deg)


# ═══════════════════════════════════════════════════════════════════════════
# C02: SINGLE-LAP TILE DETAIL
# ═══════════════════════════════════════════════════════════════════════════

def c02_single_lap_tile(msp, ox, oy, tile_type="roll", pitch_deg=30.0,
                         params=None, drg_no="C02"):
    """
    Single-lap interlocking tile detail.  Source: doc p.53, Fig.40-42.

    ROLL TYPE:  418mm wide, head lap 75mm, side lap 30mm, gauge 343mm, min 30 deg
    TROUGH TYPE: 413mm wide, head lap 75mm, side lap 38mm, gauge 338mm, min 15 deg

    Gauge = tile_length - head_lap (not divided by 2 -- single lap).
    Interlocking side joints prevent capillary water entry.
    """
    if params is None: params = {}
    types = {
        "roll":   dict(length=418.0, width=330.0, head_lap=75.0, side_lap=30.0,
                       gauge=343.0, min_pitch=30.0, label="ROLL TYPE"),
        "trough": dict(length=413.0, width=330.0, head_lap=75.0, side_lap=38.0,
                       gauge=338.0, min_pitch=15.0, label="TROUGH TYPE"),
    }
    td = types.get(tile_type, types["roll"])
    GAUGE     = td["gauge"]
    HEAD_LAP  = td["head_lap"]
    TILE_L    = td["length"]
    N_COURSES = 4
    SC        = 2.0
    BATTEN_W  = 50.0; BATTEN_D = 25.0    # larger battens for single-lap
    RAFTER_D  = 100.0
    pitch     = math.radians(pitch_deg)
    ux, uy    = math.cos(pitch), math.sin(pitch)
    px, py    = -uy, ux

    g  = GAUGE * SC; tl = TILE_L * SC
    hl = HEAD_LAP * SC
    bd = BATTEN_D * SC; bw = BATTEN_W * SC
    rd = RAFTER_D * SC

    # Rafter
    slope_len = (N_COURSES + 1) * g + tl
    hw = rd / 2.0
    bnd_r = [
        (ox+px*hw, oy+py*hw), (ox+ux*slope_len+px*hw, oy+uy*slope_len+py*hw),
        (ox+ux*slope_len-px*hw, oy+uy*slope_len-py*hw), (ox-px*hw, oy-py*hw),
    ]
    timber_fill(msp, bnd_r)
    felt_line(msp, [(ox+px*hw, oy+py*hw),
                    (ox+ux*slope_len+px*hw, oy+uy*slope_len+py*hw)])

    # Battens and tiles
    tile_t = 14.0 * SC
    for i in range(N_COURSES + 1):
        bt_cx = ox + ux*(i*g + bw/2) + px*(hw+bd/2)
        bt_cy = oy + uy*(i*g + bw/2) + py*(hw+bd/2)
        _batten(msp, bt_cx, bt_cy, bw, bd, pitch_deg)

        if i < N_COURSES:
            # Tile -- single-lap: sits on batten, head laps into next course
            tx0 = ox + ux*(i*g) - ux*hl + px*(hw+bd)
            ty0 = oy + uy*(i*g) - uy*hl + py*(hw+bd)
            tx1 = tx0 + ux*tl; ty1 = ty0 + uy*tl
            t_bnd = [
                (tx0+px*tile_t, ty0+py*tile_t),
                (tx1+px*tile_t, ty1+py*tile_t),
                (tx1,           ty1),
                (tx0,           ty0),
            ]
            poly(msp, t_bnd, "OUTLINE", closed=True)
            hatch_poly(msp, t_bnd, "ANSI31", 50.0, "HATCH-MASONRY", 45.0)

            # Nail (alternating courses)
            if i % 2 == 0:
                _nail(msp, bt_cx+px*(bd+tile_t), bt_cy+py*(bd+tile_t),
                      35*SC, pitch_deg)

    # Annotation
    ann_rx = ox + ux*slope_len + 600
    ann_y  = oy + uy*slope_len
    leader(msp,
           (ox+ux*(N_COURSES*g*0.4)+px*(hw+bd+tile_t),
            oy+uy*(N_COURSES*g*0.4)+py*(hw+bd+tile_t)),
           (ann_rx-300, ann_y-200), ann_rx, ann_y-250,
           [f"{td['label']} INTERLOCKING TILE",
            f"GAUGE = {int(GAUGE)}mm",
            f"HEAD LAP = {int(HEAD_LAP)}mm",
            f"MIN PITCH = {int(td['min_pitch'])}\u00b0"])
    leader(msp,
           (ox+ux*(N_COURSES*g*0.6)+px*(hw+bd),
            oy+uy*(N_COURSES*g*0.6)+py*(hw+bd)),
           (ox-500, oy+uy*(N_COURSES*g*0.6)+py*(hw+bd)+100),
           ox-1200, oy+uy*(N_COURSES*g*0.6)+py*(hw+bd)+50,
           [f"{int(BATTEN_W)} x {int(BATTEN_D)}", "BATTEN"])

    note(msp, ox, oy - DIM_STEP*2,
         [f"TILE TYPE: SINGLE-LAP INTERLOCKING ({td['label']})",
          f"GAUGE: {int(GAUGE)}mm = tile length \u2212 head lap",
          f"HEAD LAP: {int(HEAD_LAP)}mm  SIDE LAP: {int(td['side_lap'])}mm",
          f"MIN PITCH: {int(td['min_pitch'])}\u00b0",
          "TWICE NAILED IN ALTERNATE COURSES",
          "GOOD SPECIFICATION: EVERY TILE TWICE NAILED",
          "RIDGE: HALF-ROUND WITH PLAIN TILE SLIP IN TROUGH"])

    drawing_title(msp, ox+slope_len/2, oy-DIM_STEP*5.5,
                  f"SINGLE-LAP TILE ({td['label']})  (C02)", "1:10", drg_no)
    return dict(gauge=GAUGE, head_lap=HEAD_LAP, pitch=pitch_deg, type=tile_type)


# ═══════════════════════════════════════════════════════════════════════════
# C03: SLATE DETAIL (head-nailed and centre-nailed)
# ═══════════════════════════════════════════════════════════════════════════

def c03_slate(msp, ox, oy, nailing="head", pitch_deg=30.0,
               params=None, drg_no="C03"):
    """
    Slate detail.  Source: doc p.54-55, Figs 44-46.

    Slates: 500×250mm (head-nailed) or 600×300mm (centre-nailed).
    Min pitch: 25 deg.
    Head-nailed: used on long slates and pitches below 35 deg.
    Centre-nailed: used to resist wind vibration and snap.

    Head-nailed gauge  = (slate_length - (lap + 25)) / 2
    Centre-nailed gauge = (slate_length - lap) / 2
    """
    if params is None: params = {}
    configs = {
        "head":   dict(sl=500.0, sw=250.0, lap=75.0, label="HEAD NAILED",
                       fig="FIG.44"),
        "centre": dict(sl=600.0, sw=300.0, lap=80.0, label="CENTRE NAILED",
                       fig="FIG.45"),
    }
    cfg    = configs.get(nailing, configs["head"])
    SL     = cfg["sl"]; SW = cfg["sw"]; LAP = cfg["lap"]
    if nailing == "head":
        GAUGE = slate_head_nailed_gauge(SL, LAP)
    else:
        GAUGE = slate_centre_nailed_gauge(SL, LAP)

    N_COURSES = 4; SC = 2.0
    BATTEN_W  = 50.0; BATTEN_D = 25.0
    pitch     = math.radians(pitch_deg)
    ux, uy    = math.cos(pitch), math.sin(pitch)
    px, py    = -uy, ux
    g = GAUGE*SC; sl = SL*SC; lap = LAP*SC
    bd = BATTEN_D*SC; bw = BATTEN_W*SC; rd = 100.0*SC; hw = rd/2

    slope_len = (N_COURSES+1)*g + sl
    bnd_r = [
        (ox+px*hw, oy+py*hw), (ox+ux*slope_len+px*hw, oy+uy*slope_len+py*hw),
        (ox+ux*slope_len-px*hw, oy+uy*slope_len-py*hw), (ox-px*hw, oy-py*hw),
    ]
    timber_fill(msp, bnd_r)
    felt_line(msp, [(ox+px*hw, oy+py*hw),
                    (ox+ux*slope_len+px*hw, oy+uy*slope_len+py*hw)])

    SLATE_T = 8.0*SC   # max thickness

    for i in range(N_COURSES+1):
        bt_cx = ox + ux*(i*g+bw/2) + px*(hw+bd/2)
        bt_cy = oy + uy*(i*g+bw/2) + py*(hw+bd/2)
        _batten(msp, bt_cx, bt_cy, bw, bd, pitch_deg)

        if i < N_COURSES:
            # Slate: thicker at tail, tapers to head
            # In section: parallelogram, thicker at lower end
            sx0 = ox + ux*(i*g)     + px*(hw+bd)
            sy0 = oy + uy*(i*g)     + py*(hw+bd)
            sx1 = sx0 + ux*sl; sy1 = sy0 + uy*sl

            t_tail = SLATE_T; t_head = SLATE_T * 0.5
            s_bnd = [
                (sx0 + px*t_tail, sy0 + py*t_tail),
                (sx1 + px*t_head, sy1 + py*t_head),
                (sx1,             sy1),
                (sx0,             sy0),
            ]
            poly(msp, s_bnd, "OUTLINE", closed=True)
            # Slate: dark grey hatch
            hatch_poly(msp, s_bnd, "ANSI31", 30.0, "HATCH-MASONRY", 0.0)

            # Nail position
            if nailing == "head":
                # Nail at head (top) of slate
                nail_cx = sx1 + px*(t_head)
                nail_cy = sy1 + py*(t_head)
            else:
                # Nail at centre of slate
                nail_cx = (sx0+sx1)/2 + px*(t_tail+t_head)/2
                nail_cy = (sy0+sy1)/2 + py*(t_tail+t_head)/2
            _nail(msp, nail_cx, nail_cy, 50*SC, pitch_deg)

    # Gauge and lap dims along slope
    ann_rx = ox + ux*slope_len + 700
    ann_y  = oy + uy*slope_len
    leader(msp,
           (ox+ux*(N_COURSES*g*0.5)+px*(hw+bd+SLATE_T),
            oy+uy*(N_COURSES*g*0.5)+py*(hw+bd+SLATE_T)),
           (ann_rx-300, ann_y-300), ann_rx, ann_y-350,
           [f"SLATES: {int(SL)} x {int(SW)}mm",
            cfg["label"],
            f"GAUGE: {int(GAUGE)}mm",
            f"LAP: {int(LAP)}mm",
            f"MIN PITCH: 25\u00b0"])
    leader(msp,
           (ox+ux*(N_COURSES*g*0.7)+px*(hw+bd),
            oy+uy*(N_COURSES*g*0.7)+py*(hw+bd)),
           (ox-500, oy+uy*(N_COURSES*g*0.4)+200),
           ox-1200, oy+uy*(N_COURSES*g*0.4)+150,
           [f"50 x 25 BATTENS",
            f"AT {int(GAUGE)}mm GAUGE"])

    # Gauge formula
    if nailing == "head":
        formula = (f"Head-nailed gauge = (SL \u2212 (lap + 25)) \u00f7 2\n"
                   f"= ({int(SL)} \u2212 ({int(LAP)} + 25)) \u00f7 2 = {int(GAUGE)}mm")
    else:
        formula = (f"Centre-nailed gauge = (SL \u2212 lap) \u00f7 2\n"
                   f"= ({int(SL)} \u2212 {int(LAP)}) \u00f7 2 = {int(GAUGE)}mm")

    for fi, fline in enumerate(formula.split("\n")):
        txt(msp, fline, ox, oy-DIM_STEP - fi*TH_LABEL*1.8, TH_LABEL, "ANN")

    note(msp, ox, oy-DIM_STEP*3.2,
         [f"NAILING: {cfg['label']}",
          "EVERY SLATE TWICE NAILED",
          "SLATES LAID TO DOUBLE-LAP PRINCIPLE",
          "UNDERTILING FELT ON RAFTERS",
          "BATTENS EXTEND OVER >= 3 RAFTERS",
          "RIDGE: CLAY ANGLE TILE ON DOUBLE SLATE COURSE"])
    drawing_title(msp, ox+slope_len/2, oy-DIM_STEP*5.5,
                  f"SLATE DETAIL -- {cfg['label']}  (C03)", "1:10", drg_no)
    return dict(gauge=GAUGE, lap=LAP, nailing=nailing, pitch=pitch_deg)


# ═══════════════════════════════════════════════════════════════════════════
# C04: GI / AC SHEET DETAIL
# ═══════════════════════════════════════════════════════════════════════════

def c04_sheet_roofing(msp, ox, oy, sheet_type="GI", pitch_deg=15.0,
                       params=None, drg_no="C04"):
    """
    GI corrugated sheet / AC sheet fixing detail.  Source: doc p.45-46.

    GI (Galvanised Iron) corrugated sheets:
      1.0-1.2m wide, 1.5-3.6m long
      End lap: >=150mm (1 corrugation min)
      Side lap: 1.5 corrugations (normal exposure)
      Fixed to steel purlins with J-bolts and washers
      Corrugation pitch: 75mm, corrugation height: 15-30mm

    AC (Asbestos Cement) sheets:
      1.0-1.2m wide × 1.75-3.0m long
      Fixed with J-bolts through crown of corrugation
      Min pitch: 10 deg

    Shows: section through corrugated sheet on purlin + fixing.
    """
    if params is None: params = {}

    CORR_PITCH = 75.0   # mm between corrugation crests
    CORR_HT    = 18.0   # mm corrugation height
    SHEET_T    = 1.0    # mm sheet thickness
    N_CORR     = 8      # corrugations shown
    PURLIN_D   = 100.0; PURLIN_W = 75.0   # angle purlin
    END_LAP    = 150.0
    SC         = 4.0    # detail scale multiplier

    cp = CORR_PITCH*SC; ch = CORR_HT*SC; st = SHEET_T*SC
    n  = N_CORR

    # Purlin (steel angle, lying on flat)
    pur_x0 = ox; pur_y0 = oy
    pur_x1 = ox + n*cp; pur_y1 = oy + PURLIN_D*SC
    steel_fill(msp, [(pur_x0,pur_y0),(pur_x1,pur_y0),
                      (pur_x1,pur_y1),(pur_x0,pur_y1)])
    # Angle leg (upright part)
    leg_h = PURLIN_W * SC
    steel_fill(msp, [(pur_x0,pur_y1),(pur_x0+PURLIN_D*SC*0.5,pur_y1),
                      (pur_x0+PURLIN_D*SC*0.5,pur_y1+leg_h),(pur_x0,pur_y1+leg_h)])

    # Corrugated sheet (sinusoidal approximation using polyline)
    base_y = pur_y1
    sheet_pts = []
    for i in range(n*10+1):
        x_local = i * n*cp / (n*10)
        y_wave  = ch * math.sin(2*math.pi * x_local / cp)
        sheet_pts.append((ox + x_local, base_y + y_wave + ch))

    poly(msp, sheet_pts, "OUTLINE")
    # Second line (sheet thickness)
    sheet_pts2 = [(x, y+st) for x,y in sheet_pts]
    poly(msp, sheet_pts2, "OUTLINE-THIN")

    # Fill between sheet lines (steel fill)
    for i in range(len(sheet_pts)-1):
        p1 = sheet_pts[i];  p2 = sheet_pts[i+1]
        p3 = sheet_pts2[i+1]; p4 = sheet_pts2[i]
        steel_fill(msp, [p1,p2,p3,p4], "OUTLINE-THIN")

    # Side lap indication
    lap_x = ox + (n-1.5)*cp
    ln(msp, (lap_x, base_y+ch*2+st+30*SC),
            (lap_x+1.5*cp, base_y+ch*2+st+30*SC), "DIM")
    txt(msp, f"SIDE LAP = 1.5 CORRUGATIONS",
        lap_x, base_y+ch*2+st+50*SC, TH_LABEL*0.9, "DIM")

    # End lap arrow
    txt(msp, f"END LAP >= {int(END_LAP)}mm",
        ox, base_y+ch*2+st+180*SC, TH_LABEL*0.9, "DIM")

    # Hook bolt / J-bolt fixings at every other crest
    for i in range(1, n, 2):
        bolt_x = ox + (i+0.5)*cp
        bolt_y = base_y + ch*2 + st
        _hook_bolt(msp, bolt_x, bolt_y, 80*SC)

    # Annotations
    ann_rx = ox + n*cp + 600
    leader(msp,
           (ox+n*cp*0.5, base_y+ch*2),
           (ann_rx-300, base_y+ch*2+200),
           ann_rx, base_y+ch*2+150,
           [f"{sheet_type} CORRUGATED SHEET",
            "75mm CORRUGATION PITCH",
            f"{int(CORR_HT)}mm CORRUGATION HEIGHT"])
    leader(msp,
           (pur_x0+PURLIN_D*SC*0.25, pur_y0+PURLIN_D*SC*0.5),
           (ox-500, pur_y0+PURLIN_D*SC*0.5+100),
           ox-1400, pur_y0+PURLIN_D*SC*0.5+50,
           ["STEEL ANGLE PURLIN",
            "(OR ZED / TUBULAR)"])
    leader(msp,
           (ox+1.5*cp, base_y+ch*2+st),
           (ann_rx-300, base_y+ch*2-200),
           ann_rx, base_y+ch*2-250,
           ["8mm DIA. HOOK BOLT",
            "WITH DIAMOND WASHER"])

    note(msp, ox, oy-DIM_STEP*2,
         ["GI SHEET: 1.0-1.2m WIDE, 1.5-3.6m LONG",
          "AC SHEET: 1.0-1.2m WIDE, 1.75-3.0m LONG",
          "CORRUGATION PITCH: 75mm",
          f"SHEET TYPE SHOWN: {sheet_type}",
          f"MIN PITCH: {'10\u00b0 (AC sheet)' if sheet_type=='AC' else '10\u00b0'}",
          "SIDE LAP: 1.5 CORRUGATIONS (NORMAL EXPOSURE)",
          "              2 CORRUGATIONS (SEVERE EXPOSURE)",
          "END LAP: 150mm MIN; SEAL WITH BUTYL / SILICON",
          "PAINT UNDER LAPS BEFORE FIXING (CORROSION ZONE)"])

    drawing_title(msp, ox+n*cp/2, oy-DIM_STEP*5.5,
                  f"{sheet_type} CORRUGATED SHEET FIXING  (C04)", "1:5", drg_no)
    return dict(corr_pitch=CORR_PITCH, corr_ht=CORR_HT,
                end_lap=END_LAP, pitch=pitch_deg)


# ═══════════════════════════════════════════════════════════════════════════
# C05: PROFILED METAL SHEET DETAIL
# ═══════════════════════════════════════════════════════════════════════════

def c05_profiled_sheet(msp, ox, oy, pitch_deg=15.0, params=None, drg_no="C05"):
    """
    Aluminium / coated steel profiled (trapezoidal) sheet.
    Source: doc p.40, Figs 22-23.

    Trapezoidal profile: varying depth and pitch.
    Fixed via self-drilling/tapping screws through valley (to purlin)
    OR crown fixings with sealing washer.
    Laps: side = 1.5 corrugations or 45-57mm; end = 150mm min.
    """
    if params is None: params = {}

    TROUGH_W  = 200.0   # trough width
    CREST_W   = 80.0    # crest width
    PROFILE_H = 55.0    # profile height
    SHEET_T   = 1.2     # sheet thickness
    N_RIBS    = 5
    SC        = 4.0

    tw  = TROUGH_W*SC; cw = CREST_W*SC; ph = PROFILE_H*SC; st = SHEET_T*SC
    n   = N_RIBS

    # Zed purlin
    pur_w = 80.0*SC; pur_h = 50.0*SC; pur_t = 3.0*SC
    # Zed shape
    steel_fill(msp, [(ox, oy),(ox+pur_w,oy),(ox+pur_w,oy+pur_t),(ox,oy+pur_t)])
    steel_fill(msp, [(ox,oy+pur_t),(ox+pur_t,oy+pur_t),(ox+pur_t,oy+pur_h+pur_t),(ox,oy+pur_h+pur_t)])
    steel_fill(msp, [(ox,oy+pur_h+pur_t),(ox+pur_w,oy+pur_h+pur_t),
                      (ox+pur_w,oy+pur_h+pur_t*2),(ox,oy+pur_h+pur_t*2)])

    base_y = oy + pur_h + pur_t*2

    # Trapezoidal profile (outline)
    pts = [(ox, base_y)]
    for i in range(n):
        x_trough0 = ox + i*(tw+cw)
        x_trough1 = x_trough0 + tw
        x_crest0  = x_trough1
        x_crest1  = x_crest0 + cw
        pts += [
            (x_trough0, base_y),
            (x_trough0+tw*0.15, base_y+ph),
            (x_crest0+cw*0.85-tw*0.15, base_y+ph),
        ]
    pts.append((ox + n*(tw+cw), base_y))
    poly(msp, pts, "OUTLINE")

    # Sheet fill (thin steel)
    total_w = n*(tw+cw)
    steel_fill(msp, [
        (ox, base_y), (ox+total_w, base_y),
        (ox+total_w, base_y+st), (ox, base_y+st),
    ], "OUTLINE-THIN")

    # Self-drilling screw fixings at trough (valley)
    for i in range(n):
        x_fix = ox + i*(tw+cw) + tw*0.5
        _drive_screw(msp, x_fix, base_y, 60*SC)

    # Crown fixing (at crest) with sealing washer
    for i in range(n-1):
        x_crest_mid = ox + i*(tw+cw) + tw + cw*0.5
        circle(msp, x_crest_mid, base_y+ph, 15*SC, "OUTLINE-THIN")
        ln(msp, (x_crest_mid, base_y+ph), (x_crest_mid, base_y+ph+50*SC), "OUTLINE-THIN")

    # Insulation liner (optional -- show as dotted line)
    ins_y = base_y - 30*SC
    for i in range(0, int(total_w), int(60*SC)):
        ln(msp, (ox+i, ins_y), (ox+i+30*SC, ins_y), "HATCH-INSUL")

    # Annotations
    ann_rx = ox + total_w + 700
    leader(msp,
           (ox+total_w*0.4, base_y+ph),
           (ann_rx-300, base_y+ph+200), ann_rx, base_y+ph+150,
           ["TRAPEZOIDAL ALUMINIUM /", "COATED STEEL SHEET",
            "PLASTIC-COATED FINISH"])
    leader(msp,
           (ox+tw*0.5, base_y),
           (ann_rx-300, base_y-150), ann_rx, base_y-200,
           ["SELF-DRILLING TAPPING", "SCREW (VALLEY FIX)",
            "WITH PLASTIC SEAL"])
    leader(msp,
           (ox+tw+cw*0.5, base_y+ph+15*SC),
           (ann_rx-300, base_y+ph+500), ann_rx, base_y+ph+450,
           ["CROWN FIX -- SELF-TAPPING", "SCREW WITH SEALING",
            "WASHER + BUTYL MASTIC"])
    leader(msp,
           (ox+pur_w/2, oy+pur_h/2),
           (ox-500, oy+pur_h/2+100),
           ox-1400, oy+pur_h/2+50,
           ["ZED BEAM PURLIN"])
    leader(msp,
           (ox+tw*0.5, ins_y),
           (ox-500, ins_y-50),
           ox-1400, ins_y-100,
           ["INSULATION LINER", "(OPTIONAL)"])

    dim_h(msp, ox, ox+tw, base_y-DIM_STEP*0.8, f"{int(TROUGH_W)} TROUGH")
    dim_h(msp, ox+tw, ox+tw+cw, base_y-DIM_STEP*0.8, f"{int(CREST_W)} CREST")
    dim_v(msp, ox+total_w+DIM_STEP*0.8, base_y, base_y+ph,
          f"{int(PROFILE_H)} DEPTH")

    note(msp, ox, oy-DIM_STEP*2,
         [f"PITCH: min 15\u00b0",
          "PURLINS AT 1.5-3.0m C/C",
          "SIDE LAP: 1.5 CORRUGATIONS OR 45-57mm",
          "END LAP: 150mm MIN (ALL PROFILES)",
          "DO NOT USE COPPER / BRASS FIXINGS (ELECTROLYTIC ACTION)",
          "PAINT STEEL MEMBERS IN CONTACT WITH 2 COATS ZINC CHROMATE"])

    drawing_title(msp, ox+total_w/2, oy-DIM_STEP*5.0,
                  "PROFILED METAL SHEET FIXING  (C05)", "1:5", drg_no)
    return dict(trough_w=TROUGH_W, crest_w=CREST_W, depth=PROFILE_H)


# ═══════════════════════════════════════════════════════════════════════════
# C06: BUILT-UP FELT (3-LAYER) FLAT ROOF
# ═══════════════════════════════════════════════════════════════════════════

def c06_built_up_felt(msp, ox, oy, params=None, drg_no="C06"):
    """
    Built-up roofing felt (3-layer) on flat roof.  Source: doc p.27-28.
    Shows: cold deck eave/abutment detail.

    Layers:
      1. Vented first layer (perpendicular to fall)
      2. Second layer (bonded with hot bitumen)
      3. Cap sheet (bonded, dusted with sand or stone chippings)
    Finish: 12.5mm stone chippings at 50kg per 2.5m².
    Min fall: 17mm per 1000mm (= 1 deg).
    """
    if params is None: params = {}
    JOIST_D   = 200.0; JOIST_W = 50.0
    DECK_T    = 20.0     # plywood decking
    FELT1_T   = 5.0      # layer 1
    FELT2_T   = 5.0
    FELT3_T   = 5.0
    CHIP_D    = 12.5     # stone chippings
    FALL      = 20.0     # mm per 1000mm (1:50 fall)
    WALL_W    = 280.0; WALL_HT = 400.0
    FASCIA_W  = 20.0; FASCIA_D = 175.0
    SOFFIT_T  = 12.0; SOFFIT_W = 300.0
    SC        = 4.0

    jd = JOIST_D*SC; jw = JOIST_W*SC
    dt = DECK_T*SC; ww = WALL_W*SC; wht = WALL_HT*SC
    fw = FASCIA_W*SC; fd = FASCIA_D*SC
    st = SOFFIT_T*SC; sw = SOFFIT_W*SC

    # -- WALL ----------------------------------------------------------
    wall_x0 = ox; wall_x1 = ox + ww
    wall_y0 = oy - wht; wall_y1 = oy
    brick_wall(msp, wall_x0, wall_y0, wall_x1, wall_y1, break_bottom=True)
    v_break(msp, wall_x0, wall_y0+wht*0.2, wall_y0+wht*0.8)

    # -- JOIST ----------------------------------------------------------
    joist_y0 = oy; joist_y1 = oy + jd
    joist_x0 = wall_x1
    joist_x1 = joist_x0 + 2000.0*SC*0.3   # show partial
    # Firring on top (tapered -- creates fall)
    firr_h0 = 20.0*SC   # thin end (eave)
    firr_h1 = firr_h0 + FALL*SC * 0.3   # thicker end (run)
    timber_fill(msp, [(joist_x0, joist_y0),(joist_x1, joist_y0),
                       (joist_x1, joist_y1),(joist_x0, joist_y1)])
    # Firring (tapered timber strip)
    timber_fill(msp, [
        (joist_x0, joist_y1),
        (joist_x1, joist_y1),
        (joist_x1, joist_y1+firr_h1),
        (joist_x0, joist_y1+firr_h0),
    ])

    # Deck top (flat for drawing -- firring provides fall)
    deck_y0 = joist_y1 + firr_h0
    deck_y1 = deck_y0 + dt

    # -- DECKING (plywood) -----------------------------------------------
    timber_fill(msp, [(joist_x0, deck_y0),(joist_x1, deck_y0),
                       (joist_x1, deck_y1),(joist_x0, deck_y1)])

    # -- 3-LAYER FELT ----------------------------------------------------
    # Each layer offset slightly upward
    felt_layers = []
    for i, ft in enumerate([FELT1_T, FELT2_T, FELT3_T]):
        ly0 = deck_y1 + i*ft*SC
        ly1 = ly0 + ft*SC
        felt_line(msp, [(joist_x0, (ly0+ly1)/2), (joist_x1, (ly0+ly1)/2)])
        felt_layers.append((ly0, ly1))

    top_felt_y = felt_layers[-1][1]

    # -- STONE CHIPPINGS -------------------------------------------------
    chip_y1 = top_felt_y + CHIP_D*SC
    # Stippled / dot pattern
    for xi in range(int(joist_x0+30*SC), int(joist_x1-20*SC), int(25*SC)):
        for yi in range(int(top_felt_y+5*SC), int(chip_y1-5*SC), int(15*SC)):
            circle(msp, xi, yi, 4*SC, "HATCH-MASONRY")

    # Metal drip trim at eave
    trim_x = joist_x0 - fw*0.5
    steel_fill(msp, [
        (trim_x,    chip_y1),
        (trim_x+fw, chip_y1),
        (trim_x+fw, chip_y1-fw*3),
        (trim_x,    chip_y1-fw*3),
    ])
    ln(msp, (trim_x, chip_y1), (trim_x, deck_y0-fw), "OUTLINE")
    ln(msp, (trim_x, deck_y0-fw), (joist_x0-fw*2, deck_y0-fw), "OUTLINE")

    # Fascia
    fascia_x0 = joist_x0 - fw
    fascia_x1 = joist_x0
    fascia_y0 = joist_y0 - st
    fascia_y1 = deck_y1
    timber_fill(msp, [(fascia_x0, fascia_y0),(fascia_x1, fascia_y0),
                       (fascia_x1, fascia_y1),(fascia_x0, fascia_y1)])

    # Soffit
    soffit_x0 = ox + ww * 0.2
    soffit_x1 = fascia_x0
    soffit_y1 = fascia_y0
    soffit_y0 = soffit_y1 - st
    timber_fill(msp, [(soffit_x0, soffit_y0),(soffit_x1, soffit_y0),
                       (soffit_x1, soffit_y1),(soffit_x0, soffit_y1)])

    # Ventilation gap
    vent_x0 = wall_x1; vent_x1 = fascia_x0
    vent_y  = soffit_y1
    ln(msp, (vent_x0, vent_y+20*SC), (vent_x1, vent_y+20*SC), "ANN")
    txt(msp, "25mm VENT. GAP WITH INSECT MESH",
        vent_x0, vent_y+30*SC, TH_LABEL*0.75, "ANN")

    # Vapour control layer
    vcl_y = joist_y0 + 0.5*SC
    dpm_line(msp, [(ox, vcl_y+wht*0.1), (joist_x1, vcl_y)])
    txt(msp, "VAPOUR CONTROL LAYER", joist_x0+50*SC, vcl_y-TH_LABEL,
        TH_LABEL*0.8, "DPM")

    # Insulation between joists
    ins_pts = [(joist_x0+50*SC, joist_y0+jd*0.1),
               (joist_x1-20*SC, joist_y0+jd*0.9)]
    insul_fill(msp, [(joist_x0+50*SC, joist_y0+jd*0.1),
                      (joist_x1-20*SC, joist_y0+jd*0.1),
                      (joist_x1-20*SC, joist_y0+jd*0.9),
                      (joist_x0+50*SC, joist_y0+jd*0.9)])

    # Key dimensions
    dim_v(msp, joist_x1+DIM_STEP*0.8, joist_y0, joist_y1,
          f"{int(JOIST_D)} JOIST")
    dim_v(msp, joist_x1+DIM_STEP*1.6, deck_y1, chip_y1,
          f"3-LAYER FELT + {int(CHIP_D)} CHIP")

    # Annotations
    ann_rx = joist_x1 + 800
    leader(msp, (joist_x0+100*SC, (top_felt_y+chip_y1)/2),
           (ann_rx-300, (top_felt_y+chip_y1)/2+100),
           ann_rx, (top_felt_y+chip_y1)/2+50,
           ["12.5mm STONE CHIPPINGS", "50kg/2.5m\u00b2 ROOF AREA"])
    leader(msp, (joist_x0+150*SC, (felt_layers[0][0]+felt_layers[2][1])/2),
           (ann_rx-300, (felt_layers[0][0]+felt_layers[2][1])/2+100),
           ann_rx, (felt_layers[0][0]+felt_layers[2][1])/2,
           ["3-LAYER BUILT-UP", "ROOFING FELT", "(BS 747 TYPE 3/5)"])
    leader(msp, ((joist_x0+joist_x1)/2, (deck_y0+deck_y1)/2),
           (ann_rx-300, (deck_y0+deck_y1)/2+80),
           ann_rx, (deck_y0+deck_y1)/2,
           ["PLYWOOD / CHIPBOARD DECKING"])
    leader(msp, (trim_x+fw/2, chip_y1+fw),
           (ox-500, chip_y1+fw*2),
           ox-1400, chip_y1+fw*1.5,
           ["METAL DRIP TRIM", "OVER EDGE FILLET"])
    leader(msp, (fascia_x0+fw/2, (fascia_y0+fascia_y1)/2),
           (ox-500, (fascia_y0+fascia_y1)/2+80),
           ox-1400, (fascia_y0+fascia_y1)/2,
           ["FASCIA BOARD"])
    leader(msp, ((soffit_x0+soffit_x1)/2, soffit_y0-st/2),
           (ox-500, soffit_y0-st-80),
           ox-1400, soffit_y0-st-130,
           ["SOFFIT BOARD"])
    leader(msp, (fascia_x0+fw/2, (joist_y0+fascia_y0)/2),
           (ann_rx-300, (joist_y0+fascia_y0)/2+80),
           ann_rx, (joist_y0+fascia_y0)/2,
           [f"50mm MIN VENTILATION", "SPACE BETWEEN FIRRINGS"])

    note(msp, ox, oy-wht-DIM_STEP*2,
         ["COLD DECK FLAT ROOF -- EAVE DETAIL",
          "MIN FALL: 17mm PER 1000mm (= 1\u00b0)",
          "LAYER 1: VENTED BASE SHEET (LAID PERP TO FALL)",
          "LAYERS 2 + 3: HOT BITUMEN BONDED (ROLL + POUR)",
          "CHIPPINGS: LIMESTONE / GRANITE / LIGHT GRAVEL",
          "50mm MIN CLEAR VENTILATION SPACE -- EAVES VENT",
          "ALL TIMBER TREATED AGAINST FUNGAL/INSECT ATTACK"])

    drawing_title(msp, ox+ww+500*SC*0.15, oy-wht-DIM_STEP*5.0,
                  "BUILT-UP FELT -- COLD DECK EAVE  (C06)", "1:10", drg_no)
    return dict(joist_d=JOIST_D, chip_d=CHIP_D, fall=FALL)


# ═══════════════════════════════════════════════════════════════════════════
# SELF-TEST
# ═══════════════════════════════════════════════════════════════════════════
if __name__ == "__main__":
    os.makedirs("/mnt/user-data/outputs/roof_templates", exist_ok=True)

    tests = [
        ("C01", lambda m,o,y: c01_plain_tile(m,o,y,40.0,drg_no="C01")),
        ("C02r",lambda m,o,y: c02_single_lap_tile(m,o,y,"roll",30.0,drg_no="C02r")),
        ("C02t",lambda m,o,y: c02_single_lap_tile(m,o,y,"trough",15.0,drg_no="C02t")),
        ("C03h",lambda m,o,y: c03_slate(m,o,y,"head",30.0,drg_no="C03h")),
        ("C03c",lambda m,o,y: c03_slate(m,o,y,"centre",30.0,drg_no="C03c")),
        ("C04g",lambda m,o,y: c04_sheet_roofing(m,o,y,"GI",15.0,drg_no="C04g")),
        ("C04a",lambda m,o,y: c04_sheet_roofing(m,o,y,"AC",10.0,drg_no="C04a")),
        ("C05", lambda m,o,y: c05_profiled_sheet(m,o,y,15.0,drg_no="C05")),
        ("C06", lambda m,o,y: c06_built_up_felt(m,o,y,drg_no="C06")),
    ]

    for name, fn in tests:
        print(f"Generating {name}...", end=" ", flush=True)
        doc, msp = new_doc(name)
        fn(msp, 0.0, 0.0)
        out = f"/mnt/user-data/outputs/roof_templates/{name}.dxf"
        doc.saveas(out)
        print(f"saved")

    print("\nAll covering templates generated.")

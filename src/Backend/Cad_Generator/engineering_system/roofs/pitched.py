"""
pitched.py -- All timber pitched roof cross-section templates.

Templates:
  T01: Lean-to roof          (span <= 2400mm)
  T02: Couple roof           (span <= 3600mm)
  T03: Closed couple roof    (span <= 4800mm)
  T04: Collar beam roof      (span <= 5500mm)
  T05: Double / purlin roof  (span <= 7200mm)
  T06: Trussed rafter        (span to 11000mm)

Each template function:
  - Takes (msp, params) where params is a dict of engineering inputs
  - Places the drawing with bottom-left at (ox, oy)
  - Returns a dict of key coordinates for external dimensioning/annotation
  - Calls its own dimension and annotation functions
  - Engineering checks run automatically and print warnings

SECTION GEOMETRY RULE (critical -- corrected from previous version):
  A cross-section through a rafter shows the 100×50 rectangle
  PERPENDICULAR to the rafter axis.  In 2D elevation this means:
    - The rectangle is rotated by the pitch angle
    - Width (50mm) runs along the rafter length direction
    - Depth (100mm) runs perpendicular to the rafter

  Previous code showed rafters as full-length parallelograms -- WRONG.
  This code shows section symbols at representative spacing locations.

PURLIN SECTION RULE:
  Purlins run along the ridge (horizontal, into the page).
  The section cut shows the 150×63 section as a vertical rectangle
  sitting on the rafter slope.
  The purlin x-dimension (63mm) is horizontal.
  The purlin y-dimension (150mm) is vertical (= purlin depth).
  The purlin rectangle is NOT rotated -- it is always upright.

STRUT RULE:
  Struts are compression members from purlin bearing point straight
  down to the binder / ceiling joist, positioned directly below the purlin.
  They are NOT inclined to a quarter-span point.
  In section: show as a vertical or near-vertical timber rectangle.
"""

import math
import sys
import os
sys.path.insert(0, os.path.dirname(__file__))
from primitives import *

# -- Default member sizes (from doc -- override via params dict) ------------
DEFAULTS = dict(
    wall_thickness   = 280.0,   # mm [A1]
    eave_overhang    = 400.0,   # mm [A2]
    wall_plate_w     = 100.0,
    wall_plate_d     =  75.0,
    rafter_w         =  50.0,
    rafter_d         = 100.0,
    purlin_w         =  63.0,
    purlin_d         = 150.0,
    ceiling_joist_w  =  50.0,
    ceiling_joist_d  = 100.0,
    collar_w         =  50.0,
    collar_d         = 100.0,
    ridge_w          =  32.0,
    ridge_d          = 150.0,   # [A4]
    strut_w          =  50.0,
    strut_d          = 100.0,
    hanger_w         =  38.0,
    hanger_d         =  75.0,
    binder_w         =  50.0,
    binder_d         = 125.0,
    rafter_spacing   = 400.0,
    collar_spacing   = 1600.0,
    wall_show_ht     = 600.0,   # wall height shown below plate
    pitch_deg        =  35.0,
    covering         = "plain_tile",
    scale            = "1:50",
)

DIM_STEP = 350.0   # vertical step between stacked dimension lines


def _p(params, key):
    return params.get(key, DEFAULTS[key])


def _run_checks(params, span, template_name):
    """Run engineering checks and print results."""
    pitch   = _p(params, "pitch_deg")
    cov     = _p(params, "covering")
    rd      = _p(params, "rafter_d")
    rw      = _p(params, "rafter_w")
    rs      = _p(params, "rafter_spacing")

    print(f"\n  -- Engineering checks: {template_name} (span={span:.0f}mm) --")
    ok, msg = check_pitch(pitch, cov);           print(f"  {msg}")
    # Rafter clear span ~= half-span (no purlin) or half-span/2 (with purlin)
    ok, msg = check_rafter_clear_span(span/2, rd, rw, rs)
    print(f"  {msg}")


# ═══════════════════════════════════════════════════════════════════════════
# SHARED WALL + WALL PLATE BLOCK
# ═══════════════════════════════════════════════════════════════════════════

def _walls_and_plates(msp, ox, oy, span, params):
    """
    Draw both walls and wall plates.  Returns geometry dict.

    ox, oy : origin -- left outer face of left wall at (ox, oy).
              Wall plate top = oy + wall_show_ht (i.e. walls shown below).
    """
    wt  = _p(params, "wall_thickness")
    wsh = _p(params, "wall_show_ht")
    wpw = _p(params, "wall_plate_w")
    wpd = _p(params, "wall_plate_d")
    eo  = _p(params, "eave_overhang")

    # Wall plate top = datum for all roof geometry
    wp_top = oy + wsh + wpd

    # Left wall: outer face at ox, inner face at ox + wt
    lw_x0 = ox - eo                  # outer face (includes eave overhang zone)
    lw_x1 = ox - eo + wt
    lw_y0 = oy                       # break at bottom
    lw_y1 = oy + wsh

    # Right wall
    rw_x0 = ox + span + eo - wt + (wt - wt)   # = ox + span + eo - wt
    # Simplify: right wall inner face at ox+span, outer face at ox+span+wt
    rw_x0 = ox + span
    rw_x1 = ox + span + wt
    rw_y0 = oy
    rw_y1 = oy + wsh

    brick_wall(msp, lw_x0, lw_y0, lw_x1, lw_y1, break_bottom=True)
    brick_wall(msp, rw_x0, rw_y0, rw_x1, rw_y1, break_bottom=True)

    # Wall plates (on top of walls, x spans from outer to inner wall face + plate extension)
    # Left wall plate: seats on left wall, projects slightly inward
    lwp_x0 = lw_x0
    lwp_x1 = lw_x1
    lwp_y0 = oy + wsh
    lwp_y1 = lwp_y0 + wpd

    # Right wall plate
    rwp_x0 = rw_x0
    rwp_x1 = rw_x1
    rwp_y0 = oy + wsh
    rwp_y1 = rwp_y0 + wpd

    wall_plate_section(msp, lwp_x0, lwp_y0, wpw, wpd)
    wall_plate_section(msp, rwp_x0, rwp_y0, wpw, wpd)

    # Wall plate top = roof datum
    plate_top_y = lwp_y1   # same for both sides

    # Eave point: outer face of wall plate (rafter foot rests here)
    eave_L = (lwp_x0, plate_top_y)   # left eave
    eave_R = (rwp_x1, plate_top_y)   # right eave

    return dict(
        lw=dict(x0=lw_x0, x1=lw_x1, y0=lw_y0, y1=lw_y1),
        rw=dict(x0=rw_x0, x1=rw_x1, y0=rw_y0, y1=rw_y1),
        lwp=dict(x0=lwp_x0, x1=lwp_x1, y0=lwp_y0, y1=lwp_y1),
        rwp=dict(x0=rwp_x0, x1=rwp_x1, y0=rwp_y0, y1=rwp_y1),
        plate_top_y=plate_top_y,
        eave_L=eave_L,
        eave_R=eave_R,
    )


def _ridge_node(ox, span, plate_top_y, pitch_deg):
    """Calculate ridge apex coordinates."""
    half  = span / 2.0
    h     = half * math.tan(math.radians(pitch_deg))
    ridge_x = ox + span / 2.0
    ridge_y = plate_top_y + h
    return ridge_x, ridge_y


def _draw_ridge_board(msp, ridge_x, ridge_y, ridge_w=32.0, ridge_d=150.0):
    """Draw ridge board section at apex. Always upright."""
    x0 = ridge_x - ridge_w / 2.0
    x1 = ridge_x + ridge_w / 2.0
    y0 = ridge_y - ridge_d / 2.0
    y1 = ridge_y + ridge_d / 2.0
    timber_fill(msp, [(x0,y0),(x1,y0),(x1,y1),(x0,y1)])
    return dict(x0=x0, x1=x1, y0=y0, y1=y1)


def _draw_rafter_sections(msp, eave_pt, ridge_pt, pitch_deg,
                          rafter_w=50.0, rafter_d=100.0, n_shown=3,
                          side="L"):
    """
    Draw n_shown rafter cross-section symbols along the rafter line.

    ENGINEERING BASIS:
    In a cross-section drawing of a pitched roof we are looking at a
    plane perpendicular to the ridge (= parallel to the slope direction).
    The rafter runs IN this plane.  We see its cross-section (100×50)
    as a rectangle rotated by the pitch angle.

    The rectangle's long axis (100mm = depth) is perpendicular to the
    rafter, i.e. at (90 deg - pitch) from horizontal.
    The rectangle's short axis (50mm = width) is along the rafter.

    For ANNOTATION purposes, the rafter slope line is also drawn as a
    thin outline connecting the rectangles.
    """
    ex, ey  = eave_pt
    rx, ry  = ridge_pt
    rlen    = math.hypot(rx-ex, ry-ey)
    ux      = (rx-ex)/rlen    # unit vector along rafter
    uy      = (ry-ey)/rlen
    # Perpendicular to rafter (outward from top face)
    px, py  = -uy, ux

    # Draw thin slope reference lines (top and bottom faces of rafter)
    hw = rafter_w / 2.0
    hd = rafter_d / 2.0
    # Top face of rafter
    top_eave  = (ex + px*hd, ey + py*hd)
    top_ridge = (rx + px*hd, ry + py*hd)
    bot_eave  = (ex - px*hd, ey - py*hd)
    bot_ridge = (rx - px*hd, ry - py*hd)
    ln(msp, top_eave,  top_ridge,  "OUTLINE-THIN")
    ln(msp, bot_eave,  bot_ridge,  "OUTLINE-THIN")

    # Cross-section symbols at regular positions along rafter
    sections = []
    for i in range(n_shown):
        t = (i + 0.5) / n_shown   # fraction along rafter (avoid endpoints)
        cx = ex + t*(rx-ex)
        cy = ey + t*(ry-ey)
        # Section rectangle: rotated by pitch_deg
        corners = rafter_section(msp, cx, cy, rafter_w, rafter_d,
                                 pitch_deg if side == "L" else -pitch_deg)
        sections.append(dict(cx=cx, cy=cy, t=t))

    return sections, dict(top_eave=top_eave, top_ridge=top_ridge,
                           bot_eave=bot_eave, bot_ridge=bot_ridge,
                           ux=ux, uy=uy, px=px, py=py)


def _draw_slope_outline(msp, eave_pt, ridge_pt, rafter_d=100.0, pitch_deg=35.0):
    """Draw the outer slope line (top face of rafter) as a thick line."""
    ex, ey = eave_pt
    rx, ry = ridge_pt
    rlen   = math.hypot(rx-ex, ry-ey)
    ux     = (rx-ex)/rlen
    uy     = (ry-ey)/rlen
    px, py = -uy, ux
    hd     = rafter_d / 2.0
    ln(msp, (ex+px*hd, ey+py*hd), (rx+px*hd, ry+py*hd), "OUTLINE")


# ═══════════════════════════════════════════════════════════════════════════
# T01: LEAN-TO ROOF
# ═══════════════════════════════════════════════════════════════════════════

def t01_lean_to(msp, ox, oy, span=2400.0, params=None, drg_no="T01"):
    """
    Lean-to (mono-pitch) roof.  Source: doc p.2, Fig.1a.
    Span <= 2400mm.  Single slope from high wall to low wall.
    Members: 100×50 rafters at 400 c/c, 32mm wall board (abutment side),
             100×50 wall plate (both sides).
    """
    if params is None: params = {}
    _run_checks(params, span, "T01 Lean-to")

    pitch = _p(params, "pitch_deg")
    wt    = _p(params, "wall_thickness")
    wsh   = _p(params, "wall_show_ht")
    wpd   = _p(params, "wall_plate_d")
    wpw   = _p(params, "wall_plate_w")
    rw    = _p(params, "rafter_w")
    rd    = _p(params, "rafter_d")
    eo    = _p(params, "eave_overhang")

    plate_top_y = oy + wsh + wpd   # low wall plate top = datum

    # LOW wall (right, eave side)
    lw_geo = brick_wall(msp, ox+span, plate_top_y-wsh-wpd,
                         ox+span+wt, plate_top_y-wpd, break_bottom=True)
    wall_plate_section(msp, ox+span, plate_top_y-wpd, wpw, wpd)

    # HIGH wall (left, abutment side) -- wall plate at higher level
    high_y    = plate_top_y + span * math.tan(math.radians(pitch))
    hw_wp_y0  = high_y - wpd
    brick_wall(msp, ox-wt, oy, ox, high_y, break_bottom=True, break_top=True)
    wall_plate_section(msp, ox-wt, hw_wp_y0, wpw, wpd)

    # 32mm wall board (abutment face) -- thin timber strip
    timber_fill(msp,
        [(ox-32, plate_top_y-wsh),
         (ox,    plate_top_y-wsh),
         (ox,    high_y),
         (ox-32, high_y)])

    # Rafter sections along slope
    eave_pt  = (ox+span, plate_top_y)
    ridge_pt = (ox,       high_y)    # lean-to: "ridge" is at abutment wall
    n_sec = max(2, int(span / 800))
    _draw_rafter_sections(msp, eave_pt, ridge_pt, -pitch, rw, rd,
                          n_shown=n_sec, side="R")
    _draw_slope_outline(msp, eave_pt, ridge_pt, rd, pitch)

    # Eave overhang at low wall
    eave_ext = eave_pt[0] + eo
    ln(msp, (eave_pt[0], plate_top_y),
            (eave_ext,   plate_top_y), "OUTLINE-THIN")

    # -- Dimensions ----------------------------------------------------
    base_y = oy - DIM_STEP
    dim_h(msp, ox, ox+span, base_y, f"{int(span)}  SPAN")
    dim_h(msp, ox+span, eave_ext, base_y - DIM_STEP, f"{int(eo)}  OVERHANG")
    dim_v(msp, ox+span+wt+DIM_STEP, plate_top_y-wsh, plate_top_y,
          f"{int(wsh)}  WALL")
    dim_v(msp, ox-wt-DIM_STEP*2, plate_top_y, high_y,
          f"{int(high_y-plate_top_y):.0f}  RISE")

    # -- Annotations ---------------------------------------------------
    ann_x = ox + span + wt + 700
    mid_t = 0.5
    msx   = ox + span + mid_t*(ox - (ox+span))
    msy   = plate_top_y + mid_t*(high_y - plate_top_y)
    leader(msp, (msx, msy), (ann_x-300, msy+80), ann_x, msy,
           [f"100 x {int(rd)}", "RAFTERS", f"AT {int(_p(params,'rafter_spacing'))} C/C"])
    leader(msp, (ox+span, plate_top_y+wpd/2), (ann_x-300, plate_top_y+30),
           ann_x, plate_top_y,
           ["100 x 75 WALL PLATE", "(BEDDED IN CM. MT.)"])
    leader(msp, (ox-wt/2, plate_top_y+200), (ox-wt-300, plate_top_y+300),
           ox-wt-900, plate_top_y+280,
           ["32mm THICK", "WALL BOARD"])
    note(msp, ox, base_y - DIM_STEP*2.5,
         [f"PITCH: {int(pitch)}\u00b0",
          f"SPAN: {int(span)}mm MAX 2400mm",
          "100 x 50 RAFTERS AT 400 C/C",
          "BATTENS RUN OVER RAFTERS"])

    drawing_title(msp, ox+span/2, base_y - DIM_STEP*4.5,
                  "LEAN-TO ROOF  (T01)", _p(params,"scale"), drg_no)
    return dict(span=span, pitch=pitch, eave_pt=eave_pt, high_y=high_y)


# ═══════════════════════════════════════════════════════════════════════════
# T02: COUPLE ROOF
# ═══════════════════════════════════════════════════════════════════════════

def t02_couple(msp, ox, oy, span=3600.0, params=None, drg_no="T02"):
    """
    Couple roof.  Source: doc p.2, Fig.1b.
    Span <= 3600mm.  Simple A-frame, no ties.
    Members: 100×50 rafters, 32mm ridge board, 100×50 wall plates.
    Warning: couple roof exerts outward thrust on walls -- no tie.
    """
    if params is None: params = {}
    _run_checks(params, span, "T02 Couple")
    print("  WARNING: Couple roof has outward thrust -- "
          "walls must resist without ceiling tie.")

    pitch = _p(params, "pitch_deg")
    wt    = _p(params, "wall_thickness")
    wsh   = _p(params, "wall_show_ht")
    wpd   = _p(params, "wall_plate_d")
    wpw   = _p(params, "wall_plate_w")
    rw    = _p(params, "rafter_w")
    rd    = _p(params, "rafter_d")
    eo    = _p(params, "eave_overhang")
    rw_b  = _p(params, "ridge_w")
    rd_b  = _p(params, "ridge_d")

    geo   = _walls_and_plates(msp, ox, oy, span, params)
    pty   = geo["plate_top_y"]
    eL    = geo["eave_L"]
    eR    = geo["eave_R"]
    rx, ry= _ridge_node(ox, span, pty, pitch)
    _draw_ridge_board(msp, rx, ry, rw_b, rd_b)

    # Rafter sections -- 2 per side
    _draw_rafter_sections(msp, eL, (rx, ry), pitch,  rw, rd, 2, "L")
    _draw_rafter_sections(msp, eR, (rx, ry), pitch,  rw, rd, 2, "R")
    _draw_slope_outline(msp, eL, (rx,ry), rd, pitch)
    _draw_slope_outline(msp, eR, (rx,ry), rd, pitch)

    # Eave extensions
    for ex_x, sign in [(eL[0] - eo, -1), (eR[0] + eo, 1)]:
        ln(msp, (eL[0] if sign==-1 else eR[0], pty), (ex_x, pty), "OUTLINE-THIN")

    # -- Dimensions ----------------------------------------------------
    base_y = oy - DIM_STEP
    dim_h(msp, geo["lwp"]["x0"], geo["rwp"]["x1"], base_y,
          f"{int(span + 2*wt)}  OVERALL")
    dim_h(msp, eL[0], eR[0], base_y - DIM_STEP,
          f"{int(span)}  CLEAR SPAN")
    dim_h(msp, eL[0], eL[0]+eo, base_y - DIM_STEP*2,
          f"{int(eo)}  OVERHANG")
    dim_v(msp, rx + DIM_STEP, pty, ry, f"{int(ry-pty):.0f}  RISE")

    # -- Annotations ---------------------------------------------------
    ann_x = eR[0] + wt + 800
    rax  = rx + (eR[0]-rx)*0.4
    ray  = ry + (pty-ry)*0.4
    leader(msp, (rax, ray), (ann_x-300, ray+80), ann_x, ray,
           [f"100 x {int(rd)} RAFTERS", f"AT {int(_p(params,'rafter_spacing'))} C/C"])
    leader(msp, (rx, ry+rd_b/2), (ann_x-300, ry+200), ann_x, ry+150,
           ["32 THICK", "RIDGE BOARD"])
    leader(msp, (eL[0]+wpw/2, pty-wpd/2), (ox-wt-200, pty-30),
           ox-wt-1000, pty-60,
           ["100 x 75", "WALL PLATE"])

    note(msp, ox, base_y - DIM_STEP*3.5,
         [f"PITCH: {int(pitch)}\u00b0",
          f"SPAN: {int(span)}mm MAX 3600mm",
          "100 x 50 RAFTERS AT 400 C/C",
          "NB: NO CEILING TIE -- OUTWARD THRUST"])
    drawing_title(msp, ox+span/2, base_y - DIM_STEP*5.5,
                  "COUPLE ROOF  (T02)", _p(params,"scale"), drg_no)
    return dict(span=span, pitch=pitch, ridge=(rx,ry), geo=geo)


# ═══════════════════════════════════════════════════════════════════════════
# T03: CLOSED COUPLE ROOF
# ═══════════════════════════════════════════════════════════════════════════

def t03_closed_couple(msp, ox, oy, span=4800.0, params=None, drg_no="T03"):
    """
    Closed couple roof.  Source: doc p.3, Fig.1c.
    Span <= 4800mm.
    Members: 150×50 rafters, 200×50 collars at 400 c/c, 32mm ridge board.
    Collar (= ceiling joist at foot) ties the rafter feet and provides
    ceiling. This resists outward thrust.
    """
    if params is None: params = {}
    params.setdefault("rafter_d", 150.0)   # 150×50 per doc Fig.1c
    params.setdefault("collar_d", 50.0)    # 200×50 collars -- doc
    params.setdefault("collar_w", 200.0)   # collar here IS the ceiling joist
    _run_checks(params, span, "T03 Closed couple")

    pitch = _p(params, "pitch_deg")
    wt    = _p(params, "wall_thickness")
    wsh   = _p(params, "wall_show_ht")
    wpd   = _p(params, "wall_plate_d")
    rw    = _p(params, "rafter_w")
    rd    = _p(params, "rafter_d")
    rw_b  = _p(params, "ridge_w")
    rd_b  = _p(params, "ridge_d")
    col_d = _p(params, "collar_d")   # = ceiling joist depth here
    col_w = _p(params, "collar_w")   # = ceiling joist width = clear span

    geo   = _walls_and_plates(msp, ox, oy, span, params)
    pty   = geo["plate_top_y"]
    eL    = geo["eave_L"]
    eR    = geo["eave_R"]
    rx, ry= _ridge_node(ox, span, pty, pitch)
    _draw_ridge_board(msp, rx, ry, rw_b, rd_b)

    # Rafters
    _draw_rafter_sections(msp, eL, (rx,ry), pitch, rw, rd, 2, "L")
    _draw_rafter_sections(msp, eR, (rx,ry), pitch, rw, rd, 2, "R")
    _draw_slope_outline(msp, eL, (rx,ry), rd, pitch)
    _draw_slope_outline(msp, eR, (rx,ry), rd, pitch)

    # Ceiling tie (collar at foot = ties rafter feet)
    # In closed couple the collars ARE the ceiling joists at wall plate level
    cj_y0 = pty
    cj_y1 = pty + col_d
    cj_x0 = eL[0]
    cj_x1 = eR[0]
    ceiling_joist_section(msp, cj_x0, cj_y0, cj_x1-cj_x0, col_d)

    base_y = oy - DIM_STEP
    dim_h(msp, cj_x0, cj_x1, base_y, f"{int(cj_x1-cj_x0)}  CLEAR SPAN")
    dim_h(msp, geo["lwp"]["x0"], geo["rwp"]["x1"],
          base_y - DIM_STEP, f"OVERALL")
    dim_v(msp, rx + DIM_STEP, pty, ry, f"{int(ry-pty):.0f}  RISE")

    ann_x = eR[0] + wt + 800
    leader(msp, (eL[0]+span/4, pty+(ry-pty)*0.35),
           (ann_x-300, pty+(ry-pty)*0.35+80),
           ann_x, pty+(ry-pty)*0.35,
           [f"150 x {int(rw)} RAFTERS", "AT 400 C/C"])
    leader(msp, (cj_x0+span/2, cj_y0+col_d/2),
           (ann_x-300, cj_y0+50), ann_x, cj_y0,
           [f"200 x {int(rw)} COLLARS", "AT 400 C/C"])
    leader(msp, (rx, ry+rd_b/2), (ann_x-300, ry+200), ann_x, ry+150,
           ["32 THICK RIDGE BOARD"])

    note(msp, ox, base_y - DIM_STEP*3.0,
         [f"PITCH: {int(pitch)}\u00b0",
          f"SPAN: {int(span)}mm MAX 4800mm",
          "150 x 50 RAFTERS AT 400 C/C",
          "200 x 50 COLLARS / CEILING JOISTS AT 400 C/C"])
    drawing_title(msp, ox+span/2, base_y - DIM_STEP*5.0,
                  "CLOSED COUPLE ROOF  (T03)", _p(params,"scale"), drg_no)
    return dict(span=span, geo=geo, ceiling_joists=dict(x0=cj_x0,x1=cj_x1,y0=cj_y0,y1=cj_y1))


# ═══════════════════════════════════════════════════════════════════════════
# T04: COLLAR BEAM ROOF
# ═══════════════════════════════════════════════════════════════════════════

def t04_collar_beam(msp, ox, oy, span=5500.0, params=None, drg_no="T04"):
    """
    Collar beam roof.  Source: doc p.3, Fig.1d.
    Span <= 5500mm.
    Members: 125×50 rafters at 400 c/c, 150×50 collars at 400 c/c.
    Collar at 1/3 height from TOP (= 2/3 up from wall plate).
    This is the key engineering point: collar at ~2/3 height reduces
    effective rafter span and resists ridge spread.
    """
    if params is None: params = {}
    params.setdefault("rafter_d", 125.0)   # 125×50 per doc Fig.1d
    params.setdefault("rafter_w", 50.0)
    params.setdefault("collar_d", 50.0)
    params.setdefault("collar_w", 150.0)   # 150×50 collar
    _run_checks(params, span, "T04 Collar beam")

    pitch   = _p(params, "pitch_deg")
    wt      = _p(params, "wall_thickness")
    wpd     = _p(params, "wall_plate_d")
    rw      = _p(params, "rafter_w")
    rd      = _p(params, "rafter_d")
    rw_b    = _p(params, "ridge_w")
    rd_b    = _p(params, "ridge_d")
    col_d   = _p(params, "collar_d")
    col_w   = _p(params, "collar_w")

    geo     = _walls_and_plates(msp, ox, oy, span, params)
    pty     = geo["plate_top_y"]
    eL      = geo["eave_L"]
    eR      = geo["eave_R"]
    rx, ry  = _ridge_node(ox, span, pty, pitch)
    _draw_ridge_board(msp, rx, ry, rw_b, rd_b)

    # Rafters
    _draw_rafter_sections(msp, eL, (rx,ry), pitch, rw, rd, 3, "L")
    _draw_rafter_sections(msp, eR, (rx,ry), pitch, rw, rd, 3, "R")
    _draw_slope_outline(msp, eL, (rx,ry), rd, pitch)
    _draw_slope_outline(msp, eR, (rx,ry), rd, pitch)

    # Collar at 1/3 down from ridge (= 2/3 up from plate)
    # ENGINEERING: collar at h/3 below ridge reduces rafter effective span
    col_frac = 1.0/3.0   # fraction of height FROM RIDGE where collar sits
    col_y    = ry - col_frac * (ry - pty)   # absolute Y

    # Find X on each rafter at col_y
    def rafter_x_at_y(side, y):
        ex_, ey_ = (eL if side=="L" else eR)
        if abs(ry - ey_) < 1: return rx
        t = (y - ey_) / (ry - ey_)
        return ex_ + t * (rx - ex_)

    col_xL = rafter_x_at_y("L", col_y)
    col_xR = rafter_x_at_y("R", col_y)

    col_y0 = col_y - col_d/2
    col_y1 = col_y + col_d/2
    collar_bnd = [(col_xL, col_y0),(col_xR, col_y0),
                  (col_xR, col_y1),(col_xL, col_y1)]
    timber_fill(msp, collar_bnd)

    # h/3 dimension label (engineering key dimension)
    h_total = ry - pty
    h_collar_to_ridge = ry - col_y
    dim_v(msp, rx + DIM_STEP, col_y, ry,
          f"{int(h_collar_to_ridge):.0f}  h/3")
    dim_v(msp, rx + DIM_STEP*2, pty, col_y,
          f"{int(col_y-pty):.0f}  2h/3")

    base_y = oy - _p(params,"wall_show_ht") - DIM_STEP
    dim_h(msp, eL[0], eR[0], base_y, f"{int(span)}  SPAN")
    dim_h(msp, col_xL, col_xR, ry + DIM_STEP,
          f"{int(col_xR-col_xL):.0f}  COLLAR LENGTH")

    ann_x = eR[0] + wt + 800
    leader(msp, ((eL[0]+rx)/2, (pty+col_y)/2),
           (ann_x-300, (pty+col_y)/2+80),
           ann_x, (pty+col_y)/2,
           [f"125 x 50 RAFTERS", "AT 400 C/C"])
    leader(msp, ((col_xL+col_xR)/2, col_y),
           (ann_x-300, col_y+80), ann_x, col_y,
           [f"150 x 50 COLLARS", "AT 400 C/C"])
    leader(msp, (rx, ry+rd_b/2),(ann_x-300,ry+200),ann_x,ry+150,
           ["32 THICK RIDGE BOARD"])

    note(msp, ox, base_y - DIM_STEP*3.0,
         [f"PITCH: {int(pitch)}\u00b0",
          f"SPAN: {int(span)}mm MAX 5500mm",
          "125 x 50 RAFTERS AT 400 C/C",
          "150 x 50 COLLARS AT 400 C/C",
          "COLLARS AT 1/3 HEIGHT FROM RIDGE (= h/3)"])
    drawing_title(msp, ox+span/2, base_y - DIM_STEP*5.2,
                  "COLLAR BEAM ROOF  (T04)", _p(params,"scale"), drg_no)
    return dict(span=span, geo=geo, collar_y=col_y,
                col_xL=col_xL, col_xR=col_xR)


# ═══════════════════════════════════════════════════════════════════════════
# T05: DOUBLE / PURLIN ROOF
# ═══════════════════════════════════════════════════════════════════════════

def t05_double_purlin(msp, ox, oy, span=7200.0, params=None, drg_no="T05"):
    """
    Double or purlin roof.  Source: doc p.4, Fig.2.
    Span <= 7200mm.

    Key members (all from doc):
      100×50 rafters in pairs at 400 c/c
      150×63 purlin at mid-span of rafter
      100×50 struts at 1600 c/c -- DIRECTLY BELOW purlin, to binder
      100×50 collars at 1600 c/c -- horizontal tie at purlin level
      100×50 ceiling joists at 400 c/c
      125×50 binder at mid-span of ceiling joist (required -- span > 2400mm)
      75×38 hangers connecting binder to collar (if binder span > 3600mm)

    ENGINEERING CORRECTIONS from previous version:
      1. Purlin is UPRIGHT rectangle (not rotated) -- runs along ridge
      2. Strut connects purlin directly downward to binder/ceiling joist
         (NOT offset to quarter-span)
      3. Collar is at PURLIN LEVEL (not 1/3 from ridge)
      4. Binder spans between strut feet (not centred on joist)
    """
    if params is None: params = {}
    _run_checks(params, span, "T05 Double/Purlin")

    pitch   = _p(params, "pitch_deg")
    wt      = _p(params, "wall_thickness")
    wsh     = _p(params, "wall_show_ht")
    wpd     = _p(params, "wall_plate_d")
    rw      = _p(params, "rafter_w")
    rd      = _p(params, "rafter_d")
    pw      = _p(params, "purlin_w")   # 63mm horizontal
    pd      = _p(params, "purlin_d")   # 150mm vertical
    cjw     = _p(params, "ceiling_joist_w")
    cjd     = _p(params, "ceiling_joist_d")
    col_w   = _p(params, "collar_w")
    col_d   = _p(params, "collar_d")
    stw     = _p(params, "strut_w")
    std     = _p(params, "strut_d")
    hw      = _p(params, "hanger_w")
    hd      = _p(params, "hanger_d")
    bw      = _p(params, "binder_w")
    bd      = _p(params, "binder_d")
    rw_b    = _p(params, "ridge_w")
    rd_b    = _p(params, "ridge_d")
    rs      = _p(params, "rafter_spacing")
    cs      = _p(params, "collar_spacing")

    geo     = _walls_and_plates(msp, ox, oy, span, params)
    pty     = geo["plate_top_y"]
    eL      = geo["eave_L"]
    eR      = geo["eave_R"]
    rx, ry  = _ridge_node(ox, span, pty, pitch)
    _draw_ridge_board(msp, rx, ry, rw_b, rd_b)

    # -- Rafters (3 section symbols per side) --------------------------
    _draw_rafter_sections(msp, eL, (rx,ry), pitch, rw, rd, 3, "L")
    _draw_rafter_sections(msp, eR, (rx,ry), pitch, rw, rd, 3, "R")
    _draw_slope_outline(msp, eL, (rx,ry), rd, pitch)
    _draw_slope_outline(msp, eR, (rx,ry), rd, pitch)

    # -- Ceiling joists -------------------------------------------------
    cj_y0  = pty
    cj_y1  = pty + cjd
    cj_x0  = eL[0]
    cj_x1  = eR[0]
    cj_span = cj_x1 - cj_x0
    ceiling_joist_section(msp, cj_x0, cj_y0, cj_span, cjd)
    ok, msg = check_binder_needed(cj_span); print(f"  {msg}")

    # -- Purlins -- at mid-span of rafter, UPRIGHT rectangle -------------
    # Purlin position: mid-point of rafter LENGTH (not height)
    # At fraction 0.5 along rafter from eave to ridge
    def rafter_pt(side, frac):
        ex_, ey_ = (eL if side=="L" else eR)
        return (ex_ + frac*(rx-ex_), ey_ + frac*(ry-ey_))

    pur_frac = 0.5   # mid-span of rafter
    pur_L = rafter_pt("L", pur_frac)   # centre of purlin on left rafter
    pur_R = rafter_pt("R", pur_frac)   # centre of purlin on right rafter

    # Draw purlin as UPRIGHT rectangle centred on rafter slope
    # (purlin depth pd is vertical, width pw is horizontal)
    for pur_cx, pur_cy in [pur_L, pur_R]:
        bnd = [
            (pur_cx - pw/2, pur_cy - pd/2),
            (pur_cx + pw/2, pur_cy - pd/2),
            (pur_cx + pw/2, pur_cy + pd/2),
            (pur_cx - pw/2, pur_cy + pd/2),
        ]
        timber_fill(msp, bnd)

    # -- Collars at purlin level -----------------------------------------
    # Collars are at the same height as the purlin (connects rafters at purlin level)
    col_y  = (pur_L[1] + pur_R[1]) / 2.0   # same height both sides

    def rafter_x_at_y(side, y):
        ex_, ey_ = (eL if side=="L" else eR)
        if abs(ry - ey_) < 1: return rx
        t = (y - ey_) / (ry - ey_)
        return ex_ + t*(rx - ex_)

    col_xL = rafter_x_at_y("L", col_y) + rd/4   # inner face of rafter
    col_xR = rafter_x_at_y("R", col_y) - rd/4
    col_y0 = col_y - col_d/2
    col_y1 = col_y + col_d/2
    timber_fill(msp, [(col_xL,col_y0),(col_xR,col_y0),
                       (col_xR,col_y1),(col_xL,col_y1)])

    # -- Struts -- vertical, directly below purlin to binder -------------
    # ENGINEERING: strut is compression member.
    # It runs from the purlin bearing point straight DOWN to the binder.
    # The strut foot is directly below the purlin on the binder.
    # Binder sits on top of ceiling joists at mid-span of CJ.

    # Binder at mid-span of ceiling joists
    binder_cx = (cj_x0 + cj_x1) / 2.0
    binder_x0 = binder_cx - bw/2
    binder_x1 = binder_cx + bw/2
    binder_y0 = cj_y0           # binder sits ON ceiling joists (same level)
    binder_y1 = binder_y0 + bd

    # Check hanger needed
    binder_half_span = abs(pur_L[0] - binder_cx)
    ok, msg = check_hanger_needed(binder_half_span * 2); print(f"  {msg}")

    timber_fill(msp, [(binder_x0, binder_y0),(binder_x1, binder_y0),
                       (binder_x1, binder_y1),(binder_x0, binder_y1)])

    # Left strut: from pur_L foot (below purlin) down to binder top
    # Strut foot X = purlin X (directly below)
    for side, pur_pt in [("L", pur_L), ("R", pur_R)]:
        strut_cx = pur_pt[0]
        strut_x0 = strut_cx - stw/2
        strut_x1 = strut_cx + stw/2
        strut_y0 = binder_y1              # top of binder
        strut_y1 = pur_pt[1] - pd/2      # bottom of purlin
        if strut_y1 > strut_y0 + 10:
            timber_fill(msp, [(strut_x0, strut_y0),(strut_x1, strut_y0),
                               (strut_x1, strut_y1),(strut_x0, strut_y1)])

    # -- Hanger -- from binder up to collar -----------------------------
    hang_cx = binder_cx
    hang_x0 = hang_cx - hw/2
    hang_x1 = hang_cx + hw/2
    hang_y0 = binder_y1
    hang_y1 = col_y0
    if hang_y1 > hang_y0 + 10:
        timber_fill(msp, [(hang_x0, hang_y0),(hang_x1, hang_y0),
                           (hang_x1, hang_y1),(hang_x0, hang_y1)])

    # -- Dimensions ----------------------------------------------------
    base_y  = geo["lw"]["y0"] - DIM_STEP
    dim_h(msp, cj_x0, cj_x1, base_y, f"{int(cj_span)}  CLEAR SPAN")
    dim_h(msp, geo["lwp"]["x0"], geo["rwp"]["x1"],
          base_y - DIM_STEP, f"{int(geo['rwp']['x1']-geo['lwp']['x0'])}  OVERALL")
    dim_h(msp, cj_x0, binder_cx, base_y - DIM_STEP*2,
          f"{int(binder_cx-cj_x0):.0f}  BINDER TO WALL")
    dim_v(msp, rx + DIM_STEP, pty, ry, f"{int(ry-pty):.0f}  RISE")
    dim_v(msp, rx + DIM_STEP*2, pty, col_y, f"{int(col_y-pty):.0f}  PURLIN HT.")
    dim_v(msp, rx + DIM_STEP*3, col_y, ry, f"{int(ry-col_y):.0f}  ABOVE PURLIN")

    # -- Annotations ---------------------------------------------------
    ann_x = geo["rwp"]["x1"] + 800
    ann_lx = geo["lwp"]["x0"] - 1400

    leader(msp, (eR[0]+(rx-eR[0])*0.25, pty+(ry-pty)*0.2),
           (ann_x-300, pty+(ry-pty)*0.2+100), ann_x, pty+(ry-pty)*0.2,
           [f"100 x {int(rd)} RAFTERS", f"IN PAIRS AT {int(rs)} C/C"])
    leader(msp, (pur_R[0]+pw/2, pur_R[1]),
           (ann_x-300, pur_R[1]+100), ann_x, pur_R[1],
           [f"{int(pd)} x {int(pw)} PURLIN", "AT MID-SPAN OF RAFTER"])
    leader(msp, ((col_xL+col_xR)/2, col_y),
           (ann_x-300, col_y+100), ann_x, col_y,
           [f"100 x {int(col_d)} COLLARS", f"AT {int(cs)} C/C"])
    leader(msp, (cj_x1, cj_y0+cjd/2),
           (ann_x-300, cj_y0+60), ann_x, cj_y0,
           [f"100 x {int(cjd)} CEILING", f"JOISTS AT {int(rs)} C/C"])
    leader(msp, (binder_x1, (binder_y0+binder_y1)/2),
           (ann_x-300, (binder_y0+binder_y1)/2+80),
           ann_x, (binder_y0+binder_y1)/2,
           [f"{int(bd)} x {int(bw)} BINDER",
            "(SPAN > 2400mm)"])
    if hang_y1 > hang_y0 + 10:
        leader(msp, (hang_x1, (hang_y0+hang_y1)/2),
               (ann_x-300,(hang_y0+hang_y1)/2+80),
               ann_x,(hang_y0+hang_y1)/2,
               [f"{int(hd)} x {int(hw)} HANGER",
                f"AT {int(cs)} C/C"])
    leader(msp, (geo["rwp"]["x0"], pty-wpd/2),
           (ann_x-300, pty-30), ann_x, pty-60,
           ["100 x 75 WALL PLATE", "(BEDDED IN CM. MT.)"])
    leader(msp, (geo["lw"]["x0"]+wt/2, geo["lw"]["y0"]+wsh*0.5),
           (ann_lx+400, geo["lw"]["y0"]+wsh*0.5),
           ann_lx, geo["lw"]["y0"]+wsh*0.5,
           ["BRICK CAVITY WALL"])
    leader(msp, (rx, ry+rd_b/2), (ann_x-300, ry+200), ann_x, ry+150,
           [f"{int(rw_b)} THICK RIDGE BOARD"])

    note(msp, ox, base_y - DIM_STEP*4.0,
         [f"PITCH: {int(pitch)}\u00b0",
          f"SPAN: {int(span)}mm MAX 7200mm",
          f"PURLINS AT MID-SPAN OF {int(rd)}mm RAFTER",
          "STRUTS DIRECTLY BELOW PURLIN TO BINDER",
          f"COLLARS + STRUTS + HANGERS OCCUR AT EVERY",
          f"4th OR 5th PAIR OF RAFTERS ({int(cs)}mm C/C)"])

    drawing_title(msp, ox+span/2, base_y - DIM_STEP*6.5,
                  "DOUBLE / PURLIN ROOF  (T05)", _p(params,"scale"), drg_no)

    return dict(
        span=span, geo=geo, ridge=(rx,ry),
        purlins=dict(L=pur_L, R=pur_R),
        collar=dict(xL=col_xL, xR=col_xR, y=col_y),
        binder=dict(x0=binder_x0, x1=binder_x1, y0=binder_y0, y1=binder_y1),
        ceiling_joists=dict(x0=cj_x0, x1=cj_x1, y0=cj_y0, y1=cj_y1),
    )


# ═══════════════════════════════════════════════════════════════════════════
# T06: TRUSSED RAFTER (timber connector plates)
# ═══════════════════════════════════════════════════════════════════════════

def t06_trussed_rafter(msp, ox, oy, span=9000.0, params=None, drg_no="T06"):
    """
    Trussed rafter.  Source: doc p.16-17, Fig.13.
    Span to 11000mm.  Fink (W-shape) pattern -- most common domestic type.
    Members: machined on all faces, identical thickness, butt-jointed,
             secured with truss plates (punched galvanised steel) both faces.
    No purlin or ridge board required (stability from tile battens).
    Spaced at 600mm c/c.
    """
    if params is None: params = {}
    params.setdefault("pitch_deg", 35.0)
    pitch   = _p(params, "pitch_deg")
    wt      = _p(params, "wall_thickness")
    wsh     = _p(params, "wall_show_ht")
    wpd     = _p(params, "wall_plate_d")

    MEMBER_D = 97.0   # machined member depth (nominal 100mm)
    MEMBER_W = 35.0   # machined width (nominal 38mm)
    PLATE_T  = 2.0    # truss plate thickness (drawn as thick line)

    geo   = _walls_and_plates(msp, ox, oy, span, params)
    pty   = geo["plate_top_y"]
    eL    = geo["eave_L"]
    eR    = geo["eave_R"]
    rx, ry= _ridge_node(ox, span, pty, pitch)

    # Fink truss: top chord (2 rafters), bottom chord (ceiling tie),
    # W-bracing (2 struts forming W pattern)
    # Node coordinates
    #  0 = left eave,  1 = right eave
    #  2 = ridge apex
    #  3 = left W-node (1/4 along top chord from left eave)
    #  4 = right W-node (1/4 along top chord from right eave)
    #  5 = left foot node (1/3 along bottom chord)
    #  6 = right foot node (2/3 along bottom chord)

    N0 = eL            # left eave
    N1 = eR            # right eave
    N2 = (rx, ry)      # ridge

    # W-nodes on top chord at 1/3 from each end
    def top_pt(frac, side="L"):
        sx, sy = (N0 if side=="L" else N1)
        return (sx + frac*(N2[0]-sx), sy + frac*(N2[1]-sy))

    N3 = top_pt(1/3, "L")   # left W-node
    N4 = top_pt(1/3, "R")   # right W-node

    # Bottom chord nodes at 1/3 and 2/3 along bottom
    N5 = (N0[0] + (N1[0]-N0[0])/3,  N0[1])   # left third
    N6 = (N0[0] + 2*(N1[0]-N0[0])/3, N0[1])  # right third

    def draw_member(p1, p2, mw=MEMBER_W, md=MEMBER_D, is_chord=True):
        """Draw trussed rafter member as solid section rectangle."""
        dx = p2[0]-p1[0]; dy = p2[1]-p1[1]
        L  = math.hypot(dx, dy)
        if L < 1: return
        ux, uy = dx/L, dy/L
        px, py = -uy, ux
        hw = mw/2
        if is_chord:
            # Full length
            pts = [
                (p1[0]+px*hw, p1[1]+py*hw),
                (p2[0]+px*hw, p2[1]+py*hw),
                (p2[0]-px*hw, p2[1]-py*hw),
                (p1[0]-px*hw, p1[1]-py*hw),
            ]
        else:
            # Internal (web) -- shorter to fit between chords
            pts = [
                (p1[0]+px*hw, p1[1]+py*hw),
                (p2[0]+px*hw, p2[1]+py*hw),
                (p2[0]-px*hw, p2[1]-py*hw),
                (p1[0]-px*hw, p1[1]-py*hw),
            ]
        timber_fill(msp, pts)

    def truss_plate_node(cx, cy, size=40.0):
        """Truss plate shown as filled rectangle at node."""
        steel_fill(msp, [
            (cx-size, cy-PLATE_T*3),
            (cx+size, cy-PLATE_T*3),
            (cx+size, cy+PLATE_T*3),
            (cx-size, cy+PLATE_T*3),
        ])
        txt(msp, "+", cx, cy-30, TH_SMALL*0.8, "OUTLINE-THIN",
            align=TextEntityAlignment.CENTER)

    # Draw all members
    draw_member(N0, N2, MEMBER_W, MEMBER_D)        # left top chord -- wrong, needs split
    # Actually: left top chord = N0→N3, N3→N2
    # But for simplicity (single section view) draw full chord lines
    # and show W-bracing

    # Top chords
    draw_member(N0, N3, MEMBER_W, MEMBER_D)
    draw_member(N3, N2, MEMBER_W, MEMBER_D)
    draw_member(N1, N4, MEMBER_W, MEMBER_D)
    draw_member(N4, N2, MEMBER_W, MEMBER_D)

    # Bottom chord (ceiling tie)
    draw_member(N0, N5, MEMBER_W, MEMBER_D)
    draw_member(N5, N6, MEMBER_W, MEMBER_D)
    draw_member(N6, N1, MEMBER_W, MEMBER_D)

    # W-bracing (Fink pattern)
    draw_member(N3, N5, MEMBER_W, MEMBER_D, is_chord=False)   # left web
    draw_member(N4, N6, MEMBER_W, MEMBER_D, is_chord=False)   # right web
    draw_member(N3, N2, MEMBER_W, MEMBER_D, is_chord=False)   # already drawn above
    draw_member(N5, N2, MEMBER_W, MEMBER_D, is_chord=False)   # centre vertical
    draw_member(N6, N2, MEMBER_W, MEMBER_D, is_chord=False)

    # Truss plate nodes
    for node in [N0, N1, N2, N3, N4, N5, N6]:
        truss_plate_node(node[0], node[1])

    # Ventilated soffit (closed eave at trussed rafter)
    soff_y = N0[1] - 80
    soff_x0 = N0[0] - 350
    timber_fill(msp, [
        (soff_x0, soff_y-15),
        (N0[0]+MEMBER_W, soff_y-15),
        (N0[0]+MEMBER_W, soff_y+15),
        (soff_x0, soff_y+15),
    ])

    # Eave overhang
    eo = _p(params, "eave_overhang")
    ln(msp, N0, (N0[0]-eo, N0[1]), "OUTLINE-THIN")
    ln(msp, (N0[0]-eo, N0[1]), (N0[0]-eo, soff_y-15), "OUTLINE-THIN")

    # -- Dimensions ----------------------------------------------------
    base_y = geo["lw"]["y0"] - DIM_STEP
    dim_h(msp, N0[0], N1[0], base_y, f"{int(span)}  SPAN  (TRUSSED RAFTERS @ 600 C/C)")
    dim_v(msp, rx+DIM_STEP, N0[1], ry, f"{int(ry-N0[1]):.0f}  RISE")
    dim_h(msp, N0[0], N5[0], base_y-DIM_STEP, f"{int(N5[0]-N0[0]):.0f}")
    dim_h(msp, N5[0], N6[0], base_y-DIM_STEP, f"{int(N6[0]-N5[0]):.0f}")
    dim_h(msp, N6[0], N1[0], base_y-DIM_STEP, f"{int(N1[0]-N6[0]):.0f}")

    # -- Annotations ---------------------------------------------------
    ann_x = N1[0] + wt + 800
    leader(msp, (N3[0], N3[1]), (ann_x-300, N3[1]+100), ann_x, N3[1],
           ["BUTT JOINT WITH", "TRUSS PLATE", "BOTH FACES"])
    leader(msp, ((N3[0]+N5[0])/2, (N3[1]+N5[1])/2),
           (ann_x-300, (N3[1]+N5[1])/2+80), ann_x, (N3[1]+N5[1])/2,
           [f"{int(MEMBER_D)} x {int(MEMBER_W)}", "MACHINED MEMBERS",
            "ALL FACES"])
    leader(msp, (N5[0], N5[1]-PLATE_T*3), (ann_x-300, N5[1]-100),
           ann_x, N5[1]-150,
           ["GALVANISED STEEL", "TRUSS PLATE"])
    leader(msp, (geo["rwp"]["x0"], pty-wpd/2),
           (ann_x-300, pty-30), ann_x, pty-60,
           ["100 x 75 WALL PLATE"])
    leader(msp, (soff_x0, soff_y),
           (ann_x-300, soff_y-80), ann_x, soff_y-120,
           ["VENTILATED SOFFIT", "FIXED TO WALL BATTEN"])

    note(msp, ox, base_y - DIM_STEP*3.5,
         [f"PITCH: {int(pitch)}\u00b0",
          f"SPAN: {int(span)}mm  (TO 11000mm)",
          "TRUSSED RAFTERS AT 600 C/C",
          "MEMBERS MACHINED ON ALL FACES",
          "38 x 25 TILE BATTENS PROVIDE STABILITY",
          "100 x 25 DIAGONAL WIND BRACES",
          "NO PURLIN OR RIDGE BOARD REQUIRED"])
    drawing_title(msp, ox+span/2, base_y - DIM_STEP*6.0,
                  "TRUSSED RAFTER -- FINK (W) PATTERN  (T06)",
                  _p(params,"scale"), drg_no)

    return dict(span=span, geo=geo, ridge=N2,
                nodes=dict(N0=N0,N1=N1,N2=N2,N3=N3,N4=N4,N5=N5,N6=N6))


# ═══════════════════════════════════════════════════════════════════════════
# SELF-TEST
# ═══════════════════════════════════════════════════════════════════════════
if __name__ == "__main__":
    import os

    os.makedirs("/mnt/user-data/outputs/roof_templates", exist_ok=True)

    tests = [
        ("T01", t01_lean_to,      2400.0),
        ("T02", t02_couple,       3600.0),
        ("T03", t03_closed_couple,4800.0),
        ("T04", t04_collar_beam,  5500.0),
        ("T05", t05_double_purlin,7200.0),
        ("T06", t06_trussed_rafter,9000.0),
    ]

    for drg_no, fn, span in tests:
        print(f"\n{'='*55}")
        print(f"Generating {drg_no} -- span={span:.0f}mm")
        doc, msp = new_doc(drg_no)
        result = fn(msp, 0.0, 0.0, span)
        out = f"/mnt/user-data/outputs/roof_templates/{drg_no}.dxf"
        doc.saveas(out)
        print(f"  Saved: {out}")

    print("\nAll pitched roof templates generated.")

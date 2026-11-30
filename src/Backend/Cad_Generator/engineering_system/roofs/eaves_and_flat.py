"""
eaves_and_flat.py -- Eave type details + flat roof construction details.

Eave Types:
  E01: Open eaves          (rafters exposed, tilting fillet)
  E02: Closed eaves        (fascia + ventilated soffit)
  E03: Flush eaves         (fascia only, no overhang)
  E04: Sprocket eaves      (sprocket reduces pitch at eave)

Flat Roof Details:
  F01: Warm deck -- eave, verge, abutment
  F02: Cold deck -- falls (firrings with joist run / against joist run)
  F03: Inverted warm deck
  F04: Gambrel / mansard roof section

Connection Details:
  K01: Birds-mouth rafter joint at wall plate
  K02: Ridge board connection
  K03: Purlin to rafter / strut
  K04: Valley construction detail
"""

import math, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from primitives import *
from pitched import (
    _draw_rafter_sections, _draw_slope_outline,
    _draw_ridge_board, _walls_and_plates, _ridge_node,
    rafter_geometry, wall_plate_section, ceiling_joist_section,
)

DIM_STEP = 300.0
SC_EAVE  = 4.0    # eave details at ~1:10 (4× actual)


# ═══════════════════════════════════════════════════════════════════════════
# SHARED: RAFTER SECTION AT EAVE (used by all eave types)
# ═══════════════════════════════════════════════════════════════════════════

def _eave_rafter(msp, ox, oy, pitch_deg=35.0, sc=SC_EAVE,
                 rafter_d=100.0, rafter_w=50.0,
                 wall_w=280.0, wall_plate_d=75.0, wall_plate_w=100.0,
                 overhang=400.0):
    """
    Draw rafter + wall + wall plate for eave detail.
    Returns key geometric points for building the eave finish on top.
    ox, oy: inner face of wall at wall plate top level.
    Returns dict of coords scaled by sc.
    """
    pitch = math.radians(pitch_deg)
    ux, uy = math.cos(pitch), math.sin(pitch)
    px, py = -uy, ux   # perpendicular (outward from top face)

    ww  = wall_w       * sc
    wpd = wall_plate_d * sc
    wpw = wall_plate_w * sc
    eo  = overhang     * sc
    rd  = rafter_d     * sc
    rw  = rafter_w     * sc
    hw  = rd / 2.0

    # Wall inner face at (ox, oy). Wall extends left (ox-ww) to ox.
    # Wall plate on top: x from ox-ww to ox, y from oy to oy+wpd
    wall_x0 = ox - ww; wall_x1 = ox
    wall_y0  = oy - ww * 0.8; wall_y1 = oy   # wall shown below plate
    plate_y0 = oy; plate_y1 = oy + wpd

    # Wall (break at bottom)
    brick_wall(msp, wall_x0, wall_y0, wall_x1, wall_y1, break_bottom=True)
    # Wall plate
    wall_plate_section(msp, wall_x0, plate_y0, ww, wpd)

    # Rafter: seat point at outer face of wall plate + plate top
    # Birds-mouthed onto wall plate
    seat_x = wall_x0   # outer face of wall plate = wall outer face
    seat_y  = plate_y1

    # Rafter extends: eave_ext toward eave (left), inside_ext up-slope (right)
    eave_ext   = eo           # extends eo past seat
    inside_ext = rd * 4.0     # shown ~400mm into building

    r_eave  = (seat_x - ux*eave_ext,   seat_y - uy*eave_ext)
    r_inner = (seat_x + ux*inside_ext, seat_y + uy*inside_ext)

    bnd_r = [
        (r_eave[0]  + px*hw, r_eave[1]  + py*hw),
        (r_inner[0] + px*hw, r_inner[1] + py*hw),
        (r_inner[0] - px*hw, r_inner[1] - py*hw),
        (r_eave[0]  - px*hw, r_eave[1]  - py*hw),
    ]
    timber_fill(msp, bnd_r)

    # Ceiling joist (horizontal, from inner wall face rightward)
    cj_y0 = plate_y1
    cj_y1 = cj_y0 + rw   # ceiling joist depth = rafter width
    cj_x0 = wall_x1       # inner face of wall
    cj_x1 = cj_x0 + rw*3  # shown partial
    timber_fill(msp, [(cj_x0, cj_y0),(cj_x1, cj_y0),
                       (cj_x1, cj_y1),(cj_x0, cj_y1)])
    v_break(msp, cj_x1, cj_y0, cj_y1)

    return dict(
        seat=(seat_x, seat_y),
        r_eave=r_eave, r_inner=r_inner,
        px=px, py=py, ux=ux, uy=uy, hw=hw,
        wall_x0=wall_x0, wall_x1=wall_x1,
        plate_y0=plate_y0, plate_y1=plate_y1,
        cj_y0=cj_y0, cj_y1=cj_y1,
        cj_x0=cj_x0, cj_x1=cj_x1,
        ww=ww, wpd=wpd, eo=eo,
        bnd_r=bnd_r,
    )


# ═══════════════════════════════════════════════════════════════════════════
# E01: OPEN EAVES
# ═══════════════════════════════════════════════════════════════════════════

def e01_open_eaves(msp, ox, oy, pitch_deg=35.0, params=None, drg_no="E01"):
    """
    Open eaves.  Source: doc p.14, Fig.9.
    Rafters left exposed on underside, treated with preservative.
    Continuous triangular tilting fillet on backs of rafters at eave.
    Ventilation spacer between rafter feet.
    """
    if params is None: params = {}
    sc  = SC_EAVE
    geo = _eave_rafter(msp, ox, oy, pitch_deg, sc)

    px, py = geo["px"], geo["py"]
    ux, uy = geo["ux"], geo["uy"]
    hw     = geo["hw"]
    r_eave = geo["r_eave"]

    # -- Tilting fillet (triangular section at eave) --------------------
    # Triangular timber fillet nailed to tops of rafters just above eave
    tf_h = 38.0 * sc
    tf_l = 60.0 * sc
    tf_p0 = (r_eave[0] + px*hw, r_eave[1] + py*hw)   # top face of rafter at eave
    tf_p1 = (tf_p0[0] + ux*tf_l, tf_p0[1] + uy*tf_l)
    tf_p2 = (tf_p0[0] + px*tf_h, tf_p0[1] + py*tf_h)
    timber_fill(msp, [tf_p0, tf_p1, tf_p2])

    # -- Ventilation spacer --------------------------------------------
    vent_x = geo["wall_x0"]
    vent_y = r_eave[1] - py*hw
    vent_h = 25.0*sc
    # Draw as parallel lines
    ln(msp, (vent_x - 30*sc, vent_y),
            (geo["cj_x0"]+20*sc, vent_y), "OUTLINE-THIN")
    ln(msp, (vent_x - 30*sc, vent_y - vent_h),
            (geo["cj_x0"]+20*sc, vent_y - vent_h), "OUTLINE-THIN")
    txt(msp, "VENTILATION SPACER",
        vent_x + 20*sc, vent_y + 15*sc, TH_LABEL*0.75, "ANN")

    # -- Felt underlay -------------------------------------------------
    felt_line(msp, [
        (geo["r_inner"][0]+px*hw, geo["r_inner"][1]+py*hw),
        (tf_p2[0], tf_p2[1]),
    ])

    # -- Annotations ---------------------------------------------------
    ann_rx = geo["cj_x1"] + 700
    ann_lx = geo["wall_x0"] - 1200

    leader(msp, tf_p2, (ann_lx+400, tf_p2[1]+80), ann_lx, tf_p2[1]+50,
           ["TILTING FILLET", "(TRIANGULAR SECTION)"])
    leader(msp, (r_eave[0]+px*hw/2, r_eave[1]+py*hw/2),
           (ann_lx+400, r_eave[1]+hw*2),
           ann_lx, r_eave[1]+hw*1.5,
           ["RAFTER TAIL EXPOSED", "TREATED PRESERVATIVE"])
    leader(msp, (geo["wall_x0"]+geo["ww"]/2, geo["plate_y0"]+geo["wpd"]/2),
           (ann_rx-300, geo["plate_y0"]+40), ann_rx, geo["plate_y0"],
           ["100 x 75 WALL PLATE", "(BEDDED IN CM. MT.)"])
    leader(msp, (vent_x+geo["ww"]/2, vent_y-vent_h/2),
           (ann_rx-300, vent_y-vent_h-80), ann_rx, vent_y-vent_h-130,
           ["25mm VENTILATION SPACER", "BETWEEN RAFTER FEET"])

    overhang_mm = int(params.get("eave_overhang", 400))
    dim_h(msp, geo["wall_x0"], r_eave[0], r_eave[1]+hw+DIM_STEP*0.6,
          f"{overhang_mm}  OVERHANG")
    dim_v(msp, r_eave[0]-DIM_STEP*0.8, geo["plate_y0"], geo["plate_y1"],
          f"{int(75)}  W.P.")

    note(msp, geo["wall_x0"], oy-geo["ww"]*0.8-DIM_STEP*2.5,
         [f"PITCH: {int(pitch_deg)}\u00b0",
          "OPEN EAVES -- RAFTERS EXPOSED AND TREATED",
          "TILTING FILLET: 38mm TRIANGULAR SECTION",
          "PROJECTION: 300-450mm FROM WALL FACE",
          "RAFTER UNDERSIDE: TREATED WITH PRESERVATIVE"])

    drawing_title(msp, ox, oy-geo["ww"]*0.8-DIM_STEP*4.5,
                  "OPEN EAVES DETAIL  (E01)", "1:10", drg_no)
    return geo


# ═══════════════════════════════════════════════════════════════════════════
# E02: CLOSED EAVES
# ═══════════════════════════════════════════════════════════════════════════

def e02_closed_eaves(msp, ox, oy, pitch_deg=35.0, params=None, drg_no="E02"):
    """
    Closed eaves.  Source: doc p.15, Fig.10.
    Rafter feet boxed in with vertical fascia board.
    Space between fascia and wall contains ventilated soffit board.
    """
    if params is None: params = {}
    sc  = SC_EAVE
    FASCIA_W = 20.0*sc; FASCIA_D = 150.0*sc
    SOFFIT_T = 12.0*sc

    geo = _eave_rafter(msp, ox, oy, pitch_deg, sc)
    px, py = geo["px"], geo["py"]
    ux, uy = geo["ux"], geo["uy"]
    hw     = geo["hw"]
    r_eave = geo["r_eave"]

    # Soffit level = underside of rafter at eave = bottom face of rafter at eave tip
    soffit_y = r_eave[1] - py*hw   # underside of rafter at eave

    # Fascia board (vertical, at eave end of rafter)
    fa_x0 = r_eave[0] - px*hw - FASCIA_W
    fa_x1 = r_eave[0] - px*hw
    fa_y0 = soffit_y - FASCIA_D*0.3
    fa_y1 = soffit_y + FASCIA_D*0.7
    timber_fill(msp, [(fa_x0,fa_y0),(fa_x1,fa_y0),(fa_x1,fa_y1),(fa_x0,fa_y1)])

    # Soffit board (horizontal, between fascia and wall)
    soff_y0 = soffit_y - SOFFIT_T
    soff_y1 = soffit_y
    soff_x0 = fa_x0
    soff_x1 = geo["wall_x0"]
    timber_fill(msp, [(soff_x0,soff_y0),(soff_x1,soff_y0),
                       (soff_x1,soff_y1),(soff_x0,soff_y1)])

    # Ventilation gap (25mm between soffit and wall face)
    vent_gap = 25.0*sc
    ln(msp, (geo["wall_x0"], soff_y1),
            (geo["wall_x0"], soff_y1+vent_gap), "ANN")
    ln(msp, (geo["wall_x0"]-30*sc, soff_y1+vent_gap),
            (geo["wall_x0"], soff_y1+vent_gap), "ANN")

    # Cement particle board cavity closer
    ccl_t = 10.0*sc
    timber_fill(msp, [
        (geo["wall_x1"]-ccl_t, soff_y0-ccl_t*2),
        (geo["wall_x1"],       soff_y0-ccl_t*2),
        (geo["wall_x1"],       soff_y1+vent_gap),
        (geo["wall_x1"]-ccl_t, soff_y1+vent_gap),
    ])

    # Gutter (half-round) at fascia
    gutter_cx = fa_x0 + 60*sc
    gutter_r  = 50*sc
    arc(msp, gutter_cx, soff_y0, gutter_r, 180, 360, "OUTLINE")

    # Felt underlay continues to fascia
    felt_line(msp, [
        (geo["r_inner"][0]+px*hw, geo["r_inner"][1]+py*hw),
        (r_eave[0]+px*hw, r_eave[1]+py*hw),
    ])

    # Insulation between rafters (shown)
    insul_fill(msp, [
        (geo["cj_x0"]+20*sc, geo["cj_y0"]),
        (geo["cj_x1"]-20*sc, geo["cj_y0"]),
        (geo["cj_x1"]-20*sc, geo["plate_y1"]+120*sc),
        (geo["cj_x0"]+20*sc, geo["plate_y1"]+120*sc),
    ])

    # Annotations
    ann_rx = geo["cj_x1"] + 700
    ann_lx = geo["wall_x0"] - 1400

    leader(msp, (fa_x0+FASCIA_W/2, (fa_y0+fa_y1)/2),
           (ann_lx+400, (fa_y0+fa_y1)/2+80),
           ann_lx, (fa_y0+fa_y1)/2,
           ["FASCIA BOARD"])
    leader(msp, ((soff_x0+soff_x1)/2, soff_y0),
           (ann_lx+400, soff_y0-100),
           ann_lx, soff_y0-150,
           ["VENTILATED SOFFIT BOARD", "(FIXED TO CRADLING)"])
    leader(msp, (gutter_cx, soff_y0-gutter_r),
           (ann_lx+400, soff_y0-gutter_r-100),
           ann_lx, soff_y0-gutter_r-150,
           ["HALF-ROUND GUTTER", "(FIXED TO FASCIA)"])
    leader(msp, (geo["wall_x1"]-ccl_t/2, soff_y0-ccl_t),
           (ann_rx-300, soff_y0-100), ann_rx, soff_y0-150,
           ["CEMENT PARTICLE BOARD", "CAVITY CLOSER"])
    leader(msp, (geo["wall_x0"]+geo["ww"]/2, geo["plate_y0"]+geo["wpd"]/2),
           (ann_rx-300, geo["plate_y0"]+40), ann_rx, geo["plate_y0"],
           ["100 x 75 WALL PLATE"])
    leader(msp, (geo["wall_x0"], soff_y1+vent_gap/2),
           (ann_lx+400, soff_y1+vent_gap+80),
           ann_lx, soff_y1+vent_gap+120,
           ["25mm VENTILATION", "GAP + INSECT MESH"])

    dim_h(msp, geo["wall_x0"], r_eave[0],
          r_eave[1]+hw+DIM_STEP*0.7, f"{int(400)}  EAVE PROJ.")

    note(msp, geo["wall_x0"], oy-geo["ww"]*0.8-DIM_STEP*2.5,
         [f"PITCH: {int(pitch_deg)}\u00b0",
          "CLOSED EAVES -- FASCIA + VENTILATED SOFFIT",
          "FASCIA FIXED TO RAFTER FEET (FOOT PLUMB CUT)",
          "VENTILATION: 25mm CONTINUOUS GAP WITH INSECT MESH",
          "SOFFIT: 9-12mm PLYWOOD / SHEET MATERIAL"])

    drawing_title(msp, ox, oy-geo["ww"]*0.8-DIM_STEP*4.5,
                  "CLOSED EAVES DETAIL  (E02)", "1:10", drg_no)
    return geo


# ═══════════════════════════════════════════════════════════════════════════
# E03: FLUSH EAVES (no overhang)
# ═══════════════════════════════════════════════════════════════════════════

def e03_flush_eaves(msp, ox, oy, pitch_deg=35.0, params=None, drg_no="E03"):
    """
    Flush eaves.  Source: doc p.15 (cheaper variant of closed eaves).
    Rafters cut flush with wall face (or just beyond).
    Only a fascia board fixed to rafter ends.
    No soffit board.
    """
    if params is None: params = {}
    sc = SC_EAVE
    FASCIA_W = 20.0*sc; FASCIA_D = 150.0*sc

    geo = _eave_rafter(msp, ox, oy, pitch_deg, sc,
                       overhang=25.0)   # minimal overhang (just beyond wall)
    px, py = geo["px"], geo["py"]
    hw     = geo["hw"]
    r_eave = geo["r_eave"]

    soffit_y = r_eave[1] - py*hw

    # Fascia board only
    fa_x0 = r_eave[0] - px*hw - FASCIA_W
    fa_x1 = r_eave[0] - px*hw
    fa_y0 = soffit_y - FASCIA_D*0.3
    fa_y1 = soffit_y + FASCIA_D*0.7
    timber_fill(msp, [(fa_x0,fa_y0),(fa_x1,fa_y0),(fa_x1,fa_y1),(fa_x0,fa_y1)])

    # Gutter on fascia
    gutter_cx = fa_x0
    arc(msp, gutter_cx, fa_y0, 50*sc, 180, 360, "OUTLINE")

    felt_line(msp, [
        (geo["r_inner"][0]+px*hw, geo["r_inner"][1]+py*hw),
        (r_eave[0]+px*hw, r_eave[1]+py*hw),
    ])

    ann_rx = geo["cj_x1"] + 700
    ann_lx = geo["wall_x0"] - 1400
    leader(msp, (fa_x0+FASCIA_W/2, (fa_y0+fa_y1)/2),
           (ann_lx+400, (fa_y0+fa_y1)/2+80),
           ann_lx, (fa_y0+fa_y1)/2,
           ["FASCIA BOARD", "(ONLY -- NO SOFFIT)"])
    leader(msp, (gutter_cx, fa_y0-50*sc),
           (ann_lx+400, fa_y0-100*sc),
           ann_lx, fa_y0-150*sc,
           ["GUTTER ON FASCIA"])

    note(msp, geo["wall_x0"], oy-geo["ww"]*0.8-DIM_STEP*2.0,
         [f"PITCH: {int(pitch_deg)}\u00b0",
          "FLUSH EAVES -- RAFTER ENDS CUT AT WALL FACE",
          "FASCIA BOARD ONLY -- NO SOFFIT",
          "CHEAPER VARIANT OF CLOSED EAVES",
          "SPACE LEFT FOR NATURAL VENTILATION"])

    drawing_title(msp, ox, oy-geo["ww"]*0.8-DIM_STEP*4.0,
                  "FLUSH EAVES DETAIL  (E03)", "1:10", drg_no)
    return geo


# ═══════════════════════════════════════════════════════════════════════════
# E04: SPROCKET EAVES
# ═══════════════════════════════════════════════════════════════════════════

def e04_sprocket_eaves(msp, ox, oy, pitch_deg=40.0, sprocket_deg=25.0,
                        params=None, drg_no="E04"):
    """
    Sprocket eaves.  Source: doc p.19-20, Fig.16.
    Sprocket pieces at eave reduce pitch to slow rainwater velocity.
    Used on wide, steeply pitched roofs to prevent overshoot of gutter.
    Two methods: sprocket to TOP of rafter, or rafter birds-mouthed + 
    sprocket to SIDE.
    Min sprocket pitch >= min covering pitch.
    """
    if params is None: params = {}
    sc = SC_EAVE
    SPROCKET_L = 450.0*sc   # length of sprocket
    SPROCKET_D = 75.0*sc    # depth of sprocket (same as rafter depth)
    SPROCKET_W = 50.0*sc    # width

    geo = _eave_rafter(msp, ox, oy, pitch_deg, sc, overhang=400.0)
    px, py = geo["px"], geo["py"]
    ux, uy = geo["ux"], geo["uy"]
    hw     = geo["hw"]
    r_eave = geo["r_eave"]

    # Sprocket: short timber at shallower angle attached at rafter foot
    # The sprocket changes the slope at the eave
    spr_pitch = math.radians(sprocket_deg)
    sux = math.cos(spr_pitch)   # unit vector along sprocket (shallower)
    suy = math.sin(spr_pitch)
    spx, spy = -suy, sux         # perpendicular to sprocket

    # Sprocket attached at rafter bottom face, from eave end outward
    spr_start = (r_eave[0], r_eave[1] - py*hw)   # bottom of rafter at eave
    spr_end   = (spr_start[0] - sux*SPROCKET_L,
                 spr_start[1] - suy*SPROCKET_L)
    shw = SPROCKET_D / 2.0

    # Draw sprocket (shallower rectangle)
    spr_bnd = [
        (spr_start[0] + spx*shw, spr_start[1] + spy*shw),
        (spr_end[0]   + spx*shw, spr_end[1]   + spy*shw),
        (spr_end[0]   - spx*shw, spr_end[1]   - spy*shw),
        (spr_start[0] - spx*shw, spr_start[1] - spy*shw),
    ]
    timber_fill(msp, spr_bnd)

    # Tilting fillet at end of sprocket
    tf_end = spr_end
    tf_bnd = [
        (tf_end[0] + spx*shw,        tf_end[1] + spy*shw),
        (tf_end[0] + spx*shw - sux*30*sc, tf_end[1] + spy*shw - suy*30*sc),
        (tf_end[0] + spx*(shw+30*sc), tf_end[1] + spy*(shw+30*sc)),
    ]
    timber_fill(msp, tf_bnd)

    # Pitch annotations
    # Mark the steep rafter pitch angle
    arc(msp, r_eave[0], r_eave[1], 200*sc,
        0.0, pitch_deg, "DIM")
    txt(msp, f"{int(pitch_deg)}\u00b0",
        r_eave[0]+220*sc,
        r_eave[1]+60*sc,
        TH_LABEL*0.9, "DIM")

    # Mark the sprocket pitch angle
    arc(msp, spr_start[0], spr_start[1], 150*sc,
        180.0, 180.0+sprocket_deg, "DIM")
    txt(msp, f"{int(sprocket_deg)}\u00b0",
        spr_start[0]-350*sc,
        spr_start[1]+30*sc,
        TH_LABEL*0.9, "DIM")

    ann_rx = geo["cj_x1"] + 700
    ann_lx = spr_end[0] - 1200

    leader(msp, ((spr_start[0]+spr_end[0])/2, (spr_start[1]+spr_end[1])/2+shw),
           (ann_lx+400, (spr_start[1]+spr_end[1])/2+100),
           ann_lx, (spr_start[1]+spr_end[1])/2+50,
           [f"SPROCKET PIECE",
            f"75 x 50 TIMBER",
            f"AT {int(sprocket_deg)}\u00b0 PITCH"])
    leader(msp, (r_eave[0]+px*hw/2, r_eave[1]+py*hw/2),
           (ann_rx-300, r_eave[1]+hw*2+100),
           ann_rx, r_eave[1]+hw*2+50,
           [f"RAFTER AT {int(pitch_deg)}\u00b0",
            "MAIN ROOF PITCH"])
    leader(msp, tf_end,
           (ann_lx+400, tf_end[1]+80),
           ann_lx, tf_end[1]+50,
           ["TILTING FILLET"])

    ok, msg = check_pitch(sprocket_deg, "plain_tile")
    note(msp, geo["wall_x0"], oy-geo["ww"]*0.8-DIM_STEP*2.0,
         [f"MAIN PITCH: {int(pitch_deg)}\u00b0  SPROCKET PITCH: {int(sprocket_deg)}\u00b0",
          f"MIN SPROCKET PITCH >= COVERING MIN PITCH",
          f"CHECK: {msg}",
          "SPROCKET SLOWS RAINWATER VELOCITY AT GUTTER",
          "SUITABLE FOR WIDE STEEPLY PITCHED ROOFS"])

    drawing_title(msp, ox, oy-geo["ww"]*0.8-DIM_STEP*4.5,
                  "SPROCKET EAVES DETAIL  (E04)", "1:10", drg_no)
    return geo


# ═══════════════════════════════════════════════════════════════════════════
# F01: WARM DECK FLAT ROOF (eave + verge + abutment)
# ═══════════════════════════════════════════════════════════════════════════

def f01_warm_deck(msp, ox, oy, params=None, drg_no="F01"):
    """
    Warm deck flat roof.  Source: doc p.22-23, Figs 2-4.
    Insulation ABOVE decking, BELOW waterproof membrane.
    No ventilation required (insulation keeps deck above dewpoint).

    Shows eave detail + abutment detail side by side.
    """
    if params is None: params = {}
    SC = 4.0
    JOIST_D  = 200.0*SC; JOIST_W = 50.0*SC
    FIRR_H   = 25.0*SC    # firring minimum (fall achieved by firring)
    DECK_T   = 20.0*SC
    INS_T    = 80.0*SC    # rigid insulation board
    VCL_T    = 3.0*SC     # vapour control layer (above deck)
    FELT_T   = 6.0*SC     # 3-layer built-up felt
    CHIP_D   = 12.5*SC    # stone chippings
    FASCIA_W = 20.0*SC; FASCIA_D = 200.0*SC
    SOFFIT_T = 12.0*SC
    WALL_W   = 280.0*SC; WALL_HT  = 400.0*SC
    SPAN     = 1800.0*SC  # shown span

    wall_x0 = ox; wall_x1 = ox + WALL_W
    wall_y1 = oy; wall_y0 = oy - WALL_HT

    # -- Left: EAVE DETAIL ---------------------------------------------
    brick_wall(msp, wall_x0, wall_y0, wall_x1, wall_y1, break_bottom=True)

    jy0 = oy; jy1 = oy + JOIST_D
    jx0 = wall_x1; jx1 = jx0 + SPAN
    timber_fill(msp, [(jx0,jy0),(jx1,jy0),(jx1,jy1),(jx0,jy1)])

    # Firring on top of joist (creates fall)
    f0 = FIRR_H; f1 = FIRR_H * 2.5
    timber_fill(msp, [(jx0,jy1),(jx1,jy1),(jx1,jy1+f1),(jx0,jy1+f0)])
    deck_y0 = jy1 + f0; deck_y1 = deck_y0 + DECK_T
    timber_fill(msp, [(jx0,deck_y0),(jx1,deck_y0),(jx1,deck_y1),(jx0,deck_y1)])

    # VCL above deck
    vcl_y = deck_y1
    dpm_line(msp, [(jx0,vcl_y),(jx1,vcl_y)])

    # Rigid insulation board
    ins_y0 = vcl_y; ins_y1 = ins_y0 + INS_T
    insul_fill(msp, [(jx0,ins_y0),(jx1,ins_y0),(jx1,ins_y1),(jx0,ins_y1)])
    poly(msp, [(jx0,ins_y0),(jx1,ins_y0),(jx1,ins_y1),(jx0,ins_y1)],
         "OUTLINE-THIN", closed=True)

    # 3-layer felt
    felt_top = ins_y1
    for i in range(3):
        felt_line(msp, [(jx0, felt_top + i*FELT_T/3),
                         (jx1, felt_top + i*FELT_T/3)])
    felt_top += FELT_T

    # Stone chippings
    for xi in range(int(jx0+20*SC), int(jx1-20*SC), int(30*SC)):
        for yi in range(int(felt_top+5*SC), int(felt_top+CHIP_D-5*SC), int(20*SC)):
            circle(msp, xi, yi, 5*SC, "HATCH-MASONRY")

    # Metal trim + fascia at eave
    trim_x = jx0 - FASCIA_W
    steel_fill(msp, [(trim_x, felt_top+CHIP_D),(jx0, felt_top+CHIP_D),
                      (jx0, felt_top+CHIP_D-FASCIA_W*2),
                      (trim_x, felt_top+CHIP_D-FASCIA_W*2)])
    timber_fill(msp, [(trim_x-FASCIA_W, jy0),(trim_x, jy0),
                       (trim_x, felt_top+CHIP_D),(trim_x-FASCIA_W, felt_top+CHIP_D)])

    # Insulation fill between wall and deck edge
    ins_fill_pts = [(wall_x1, ins_y0),(jx0, ins_y0),
                    (jx0, ins_y1),(wall_x1, ins_y1)]
    insul_fill(msp, ins_fill_pts)

    # Break at right edge (roof continues)
    v_break(msp, jx1, jy0, felt_top+CHIP_D)

    # -- Annotations ---------------------------------------------------
    ann_rx = jx1 + 800
    ann_lx = wall_x0 - 1400

    leader(msp, (jx0+SPAN*0.5, (ins_y0+ins_y1)/2),
           (ann_rx-300, (ins_y0+ins_y1)/2+100),
           ann_rx, (ins_y0+ins_y1)/2,
           ["RIGID INSULATION BOARD", "(BELOW MEMBRANE)",
            "WARM DECK PRINCIPLE"])
    leader(msp, (jx0+SPAN*0.3, vcl_y),
           (ann_rx-300, vcl_y+100),
           ann_rx, vcl_y+50,
           ["VAPOUR CONTROL LAYER", "(VCL ABOVE DECKING)"])
    leader(msp, (jx0+SPAN*0.7, felt_top),
           (ann_rx-300, felt_top+100),
           ann_rx, felt_top+50,
           ["3-LAYER BUILT-UP", "ROOFING FELT"])
    leader(msp, (jx0+SPAN*0.5, felt_top+CHIP_D/2),
           (ann_rx-300, felt_top+CHIP_D+100),
           ann_rx, felt_top+CHIP_D+50,
           ["12.5mm STONE CHIPPINGS"])
    leader(msp, ((jx0+jx1)/2, (jy0+jy1)/2),
           (ann_lx+400, (jy0+jy1)/2+80),
           ann_lx, (jy0+jy1)/2,
           ["SOFTWOOD JOISTS"])
    leader(msp, ((jx0+jx1)/2, (jy1+deck_y0)/2),
           (ann_lx+400, (jy1+deck_y0)/2+80),
           ann_lx, (jy1+deck_y0)/2,
           ["FIRRINGS TO", "PROVIDE FALL"])
    leader(msp, ((jx0+jx1)/2, (deck_y0+deck_y1)/2),
           (ann_lx+400, (deck_y0+deck_y1)/2+80),
           ann_lx, (deck_y0+deck_y1)/2,
           ["PLYWOOD DECKING"])

    dim_v(msp, jx1+DIM_STEP*0.8, jy0, jy1, f"{int(200)} JOIST")
    dim_v(msp, jx1+DIM_STEP*1.6, ins_y0, ins_y1, f"{int(80)} INS.")
    dim_v(msp, jx1+DIM_STEP*2.4, felt_top, felt_top+CHIP_D, f"{int(12)} CHIP.")
    dim_h(msp, wall_x1, jx0, jy0-DIM_STEP*0.8, "JOIST HANGER")

    note(msp, wall_x0, oy-WALL_HT-DIM_STEP*2,
         ["WARM DECK FLAT ROOF -- EAVE DETAIL",
          "INSULATION ABOVE DECKING, BELOW MEMBRANE",
          "NO VENTILATION REQUIRED",
          "VCL: METALLISED POLYESTER PLASTERBOARD",
          "MIN FALL: 17mm/1000mm (= 1\u00b0) -- ACHIEVED BY FIRRINGS",
          "STONE CHIPPINGS: PROTECT MEMBRANE FROM UV + FIRE"])

    drawing_title(msp, wall_x1+SPAN/2, oy-WALL_HT-DIM_STEP*5,
                  "WARM DECK FLAT ROOF -- EAVE DETAIL  (F01)", "1:10", drg_no)
    return dict(joist_d=200, ins_t=80, deck_t=20)


# ═══════════════════════════════════════════════════════════════════════════
# F02: GAMBREL / MANSARD ROOF SECTION
# ═══════════════════════════════════════════════════════════════════════════

def f02_gambrel(msp, ox, oy, span=6000.0, params=None, drg_no="F02"):
    """
    Gambrel (mansard) roof.  Source: doc p.17-18, Fig.14.
    Double pitch: upper (low pitch ~30 deg) + lower (steep ~60 deg).
    Useful for maximising habitable attic space.
    The break point is where the pitch changes.
    """
    if params is None: params = {}
    LOW_PITCH  = params.get("low_pitch",  30.0)   # upper slope (low pitch)
    HIGH_PITCH = params.get("high_pitch", 60.0)   # lower slope (steep)
    BREAK_HT   = span * 0.45   # height of break from wall plate
    WALL_HT    = 600.0
    WALL_W     = 280.0
    RAFTER_D   = 125.0; RAFTER_W = 50.0

    geo = rafter_geometry(span, LOW_PITCH)
    low_rad    = math.radians(LOW_PITCH)
    high_rad   = math.radians(HIGH_PITCH)

    # Origin: wall plate level at ox, oy
    half   = span / 2.0
    # Break point: at BREAK_HT up, some fraction of span inward
    break_x = half - BREAK_HT / math.tan(high_rad)   # x from centre
    break_y  = BREAK_HT

    # Upper portion: from break point to ridge
    ridge_h_above_break = (half - break_x) * math.tan(low_rad)
    ridge_h   = BREAK_HT + ridge_h_above_break
    ridge_x   = ox + half

    # Key nodes
    N_BL = (ox,          0.0)               # bottom left (wall plate)
    N_BR = (ox + span,   0.0)               # bottom right
    N_PL = (ox + break_x, BREAK_HT)         # left break point
    N_PR = (ox + span - break_x, BREAK_HT)  # right break point
    N_R  = (ridge_x,     ridge_h)           # ridge

    # Translate all by oy
    def t(pt): return (pt[0], pt[1]+oy)
    N_BL, N_BR, N_PL, N_PR, N_R = [t(n) for n in [N_BL,N_BR,N_PL,N_PR,N_R]]

    # Walls
    wt = WALL_W
    brick_wall(msp, N_BL[0]-wt, oy-WALL_HT, N_BL[0], oy, break_bottom=True)
    brick_wall(msp, N_BR[0], oy-WALL_HT, N_BR[0]+wt, oy, break_bottom=True)

    # Wall plates
    wall_plate_section(msp, N_BL[0]-wt, oy, wt, 75.0)
    wall_plate_section(msp, N_BR[0], oy, wt, 75.0)

    # -- Rafter sections along each slope ------------------------------
    hw = RAFTER_D/2

    # Lower (steep) slope sections -- 2 symbols each side
    for side, eave, brk in [("L", N_BL, N_PL), ("R", N_BR, N_PR)]:
        pitch_s = HIGH_PITCH if side=="L" else -HIGH_PITCH
        _draw_rafter_sections(msp, eave, brk, abs(pitch_s),
                              RAFTER_W, RAFTER_D, 2, "L")
        _draw_slope_outline(msp, eave, brk, RAFTER_D, HIGH_PITCH)

    # Upper (low) slope sections
    _draw_rafter_sections(msp, N_PL, N_R, LOW_PITCH, RAFTER_W, RAFTER_D, 2, "L")
    _draw_rafter_sections(msp, N_PR, N_R, LOW_PITCH, RAFTER_W, RAFTER_D, 2, "R")
    _draw_slope_outline(msp, N_PL, N_R, RAFTER_D, LOW_PITCH)
    _draw_slope_outline(msp, N_PR, N_R, RAFTER_D, LOW_PITCH)

    # Ridge board
    _draw_ridge_board(msp, N_R[0], N_R[1])

    # Partition stud at break (shown as vertical timber)
    stud_x = N_PL[0] - RAFTER_W/2
    timber_fill(msp, [
        (stud_x,          oy),
        (stud_x+RAFTER_W, oy),
        (stud_x+RAFTER_W, N_PL[1]),
        (stud_x,          N_PL[1]),
    ])

    # Ceiling tie at break
    timber_fill(msp, [
        (N_PL[0], N_PL[1]-RAFTER_W/2),
        (N_PR[0], N_PL[1]-RAFTER_W/2),
        (N_PR[0], N_PL[1]+RAFTER_W/2),
        (N_PL[0], N_PL[1]+RAFTER_W/2),
    ])

    # Collar in upper section
    col_y = N_PL[1] + (N_R[1]-N_PL[1])*0.5
    col_xL = N_PL[0] + (N_R[0]-N_PL[0])*0.5 - 100
    col_xR = N_PR[0] + (N_R[0]-N_PR[0])*0.5 + 100
    timber_fill(msp, [(col_xL, col_y-40),(col_xR, col_y-40),
                       (col_xR, col_y+40),(col_xL, col_y+40)])

    # -- Dimensions ----------------------------------------------------
    base_y = oy - WALL_HT - DIM_STEP
    dim_h(msp, N_BL[0], N_BR[0], base_y, f"{int(span)}  SPAN")
    dim_h(msp, N_BL[0], N_PL[0], base_y-DIM_STEP,
          f"{int(N_PL[0]-N_BL[0]):.0f}")
    dim_h(msp, N_PL[0], N_PR[0], base_y-DIM_STEP,
          f"{int(N_PR[0]-N_PL[0]):.0f}")
    dim_h(msp, N_PR[0], N_BR[0], base_y-DIM_STEP,
          f"{int(N_BR[0]-N_PR[0]):.0f}")
    dim_v(msp, N_BR[0]+wt+DIM_STEP, oy, N_PL[1],
          f"{int(BREAK_HT):.0f}  BREAK HT.")
    dim_v(msp, N_BR[0]+wt+DIM_STEP*2, oy, N_R[1],
          f"{int(N_R[1]-oy):.0f}  RIDGE HT.")

    ann_rx = N_BR[0] + wt + 900
    ann_lx = N_BL[0] - wt - 1400

    leader(msp, (N_BL[0]+(N_PL[0]-N_BL[0])*0.5, (oy+N_PL[1])/2),
           (ann_lx+400, (oy+N_PL[1])/2+80),
           ann_lx, (oy+N_PL[1])/2,
           [f"LOWER SLOPE: {int(HIGH_PITCH)}\u00b0", "HIGH PITCH RAFTER"])
    leader(msp, (N_PL[0]+(N_R[0]-N_PL[0])*0.4, N_PL[1]+(N_R[1]-N_PL[1])*0.4),
           (ann_rx-300, N_PL[1]+(N_R[1]-N_PL[1])*0.4+80),
           ann_rx, N_PL[1]+(N_R[1]-N_PL[1])*0.4,
           [f"UPPER SLOPE: {int(LOW_PITCH)}\u00b0", "LOW PITCH RAFTER"])
    leader(msp, (N_PL[0], N_PL[1]),
           (ann_rx-300, N_PL[1]+150),
           ann_rx, N_PL[1]+100,
           ["BREAK POINT / PURLIN", "PARTITION STUD BELOW"])
    leader(msp, ((col_xL+col_xR)/2, col_y),
           (ann_rx-300, col_y+80),
           ann_rx, col_y,
           ["COLLAR / CEILING TIE", "AT UPPER SECTION"])

    # Pitch arcs
    arc(msp, N_BL[0], oy, span*0.12, 0.0, HIGH_PITCH, "DIM")
    txt(msp, f"{int(HIGH_PITCH)}\u00b0", N_BL[0]+span*0.13, oy+span*0.03,
        TH_LABEL*0.9, "DIM")
    arc(msp, N_PL[0], N_PL[1], span*0.08, 0.0, LOW_PITCH, "DIM")
    txt(msp, f"{int(LOW_PITCH)}\u00b0", N_PL[0]+span*0.09, N_PL[1]+span*0.02,
        TH_LABEL*0.9, "DIM")

    note(msp, N_BL[0]-wt, base_y-DIM_STEP*3,
         [f"GAMBREL / MANSARD ROOF  SPAN: {int(span)}mm",
          f"LOWER (STEEP) PITCH: {int(HIGH_PITCH)}\u00b0",
          f"UPPER (LOW) PITCH:   {int(LOW_PITCH)}\u00b0",
          "PROVIDES HABITABLE ATTIC SPACE",
          "125 x 50 RAFTERS AT 400 C/C (LOWER)",
          "125 x 50 RAFTERS AT 400 C/C (UPPER)",
          "FREQUENTLY INCORPORATES DORMERS + ROOFLIGHTS"])

    drawing_title(msp, N_BL[0]+span/2, base_y-DIM_STEP*5.5,
                  "GAMBREL / MANSARD ROOF SECTION  (F02)", "1:50", drg_no)
    return dict(span=span, break_ht=BREAK_HT, ridge_h=N_R[1]-oy,
                low_pitch=LOW_PITCH, high_pitch=HIGH_PITCH)


# ═══════════════════════════════════════════════════════════════════════════
# K01: BIRDS-MOUTH JOINT DETAIL
# ═══════════════════════════════════════════════════════════════════════════

def k01_birds_mouth(msp, ox, oy, pitch_deg=35.0, params=None, drg_no="K01"):
    """
    Birds-mouth rafter-to-wall-plate joint.  Source: doc p.11.
    The rafter is notched (birds-mouthed) over the wall plate.
    Notch depth <= 1/3 of rafter depth (structural rule).
    The rafter heel sits on the wall plate; the seat cut is horizontal.
    """
    if params is None: params = {}
    SC = 6.0   # large scale for clarity
    RAFTER_D = 100.0*SC; RAFTER_W = 50.0*SC
    WP_D = 75.0*SC; WP_W = 100.0*SC

    pitch = math.radians(pitch_deg)
    ux, uy = math.cos(pitch), math.sin(pitch)
    px, py = -uy, ux
    hw = RAFTER_D / 2.0

    # Wall plate at origin
    timber_fill(msp, [(ox, oy),(ox+WP_W, oy),(ox+WP_W, oy+WP_D),(ox, oy+WP_D)])

    # Birds-mouth notch dimensions
    # Seat = horizontal cut (= wall plate width or overhang)
    # Plumb cut = vertical
    # Notch depth <= RAFTER_D/3 (doc rule)
    max_notch = RAFTER_D / 3.0
    notch_d   = WP_D * 0.6   # notch depth <= max_notch (OK if WP_D small)
    notch_d   = min(notch_d, max_notch)

    # Rafter cross-section (sloped, with birds-mouth cut at base)
    # Rafter bottom face passes through wall plate inner edge
    # Seat point (notch bottom = wall plate top = oy+WP_D)
    seat_x = ox + WP_W; seat_y = oy + WP_D

    # Plumb cut goes down from rafter face to seat
    plumb_h = notch_d   # depth of plumb cut
    plumb_x = seat_x - ux * plumb_h / math.tan(pitch)
    # Actually: plumb cut is vertical, seat cut is horizontal
    # Plumb cut x: where rafter bottom face meets wall inner face vertical line
    plumb_cut_x = seat_x
    plumb_cut_y0 = seat_y
    plumb_cut_y1 = seat_y - notch_d

    # Rafter outline (sloped rectangle with birds-mouth removed)
    r_len = RAFTER_D * 5   # rafter shown 5× depth long
    r_start = (seat_x - ux*r_len, seat_y - uy*r_len)
    r_end   = (seat_x + ux*r_len, seat_y + uy*r_len)

    # Top face of rafter
    t0 = (r_start[0]+px*hw, r_start[1]+py*hw)
    t1 = (r_end[0]+px*hw,   r_end[1]+py*hw)
    # Bottom face (interrupted by birds-mouth)
    b0 = (r_start[0]-px*hw, r_start[1]-py*hw)
    b1 = (seat_x - ux*(notch_d/math.sin(pitch)), seat_y - py*hw)  # notch heel

    # Draw rafter without the notch region
    # Left of notch:
    timber_fill(msp, [
        t0,
        (b1[0]+px*RAFTER_D, b1[1]+py*RAFTER_D),  # approximate
        b1,
        (seat_x, seat_y),
        (plumb_cut_x, plumb_cut_y1),
        (r_start[0]+px*RAFTER_D, r_start[1]+py*RAFTER_D),
        t0,
    ])
    # Right of seat:
    timber_fill(msp, [
        (seat_x, seat_y),
        t1,
        (r_end[0]-px*hw, r_end[1]-py*hw),
        (seat_x, seat_y - py*hw*2),
    ])

    # Notch annotation lines
    # Plumb cut (vertical)
    ln(msp, (plumb_cut_x, plumb_cut_y0), (plumb_cut_x, plumb_cut_y1), "DIM")
    # Seat cut (horizontal)
    seat_len = WP_W * 0.6
    ln(msp, (seat_x - seat_len, seat_y), (seat_x, seat_y), "DIM")

    # Notch depth dimension
    dim_v(msp, plumb_cut_x + DIM_STEP*0.8, plumb_cut_y1, plumb_cut_y0,
          f"{int(notch_d/SC):.0f}  NOTCH DEPTH")
    txt(msp, f"MAX = RAFTER DEPTH / 3 = {int(RAFTER_D/3/SC):.0f}mm",
        plumb_cut_x + DIM_STEP*2, (plumb_cut_y0+plumb_cut_y1)/2,
        TH_LABEL*0.85, "ANN")

    # Pitch arc
    arc(msp, seat_x, seat_y, WP_D*2, 0.0, pitch_deg, "DIM")
    txt(msp, f"{int(pitch_deg)}\u00b0", seat_x+WP_D*2.2, seat_y+WP_D*0.5,
        TH_LABEL*0.9, "DIM")

    ann_rx = seat_x + RAFTER_D*3 + 800
    ann_lx = ox - 1400
    leader(msp, ((t0[0]+t1[0])/2, (t0[1]+t1[1])/2),
           (ann_rx-300, (t0[1]+t1[1])/2+100),
           ann_rx, (t0[1]+t1[1])/2,
           [f"RAFTER: 100 x 50 AT {int(pitch_deg)}\u00b0"])
    leader(msp, (ox+WP_W/2, oy+WP_D/2),
           (ann_lx+400, oy+WP_D/2+80), ann_lx, oy+WP_D/2,
           ["100 x 75 WALL PLATE"])
    leader(msp, (seat_x, seat_y),
           (ann_rx-300, seat_y+200), ann_rx, seat_y+150,
           ["BIRDS-MOUTH", "(SEAT + PLUMB CUT)"])
    leader(msp, (seat_x, (plumb_cut_y0+plumb_cut_y1)/2),
           (ann_lx+400, (plumb_cut_y0+plumb_cut_y1)/2+80),
           ann_lx, (plumb_cut_y0+plumb_cut_y1)/2,
           ["PLUMB CUT", "(VERTICAL)"])

    note(msp, ox, oy - WP_D*2 - DIM_STEP*2,
         ["BIRDS-MOUTH JOINT -- RAFTER TO WALL PLATE",
          "SEAT CUT: HORIZONTAL  |  PLUMB CUT: VERTICAL",
          f"NOTCH DEPTH <= 1/3 RAFTER DEPTH (= {int(RAFTER_D/3/SC):.0f}mm MAX)",
          "RAFTER NAILED TO WALL PLATE",
          "CEILING JOIST ACTS AS TIE TO RESIST OUTWARD THRUST"])

    drawing_title(msp, seat_x, oy-WP_D*2-DIM_STEP*4,
                  "BIRDS-MOUTH JOINT  (K01)", "1:5", drg_no)
    return dict(notch_depth=notch_d/SC, max_notch=RAFTER_D/SC/3)


# ═══════════════════════════════════════════════════════════════════════════
# SELF-TEST
# ═══════════════════════════════════════════════════════════════════════════
if __name__ == "__main__":
    os.makedirs("/mnt/user-data/outputs/roof_templates", exist_ok=True)

    tests = [
        ("E01", lambda m,o,y: e01_open_eaves(m,o,y,35.0,drg_no="E01")),
        ("E02", lambda m,o,y: e02_closed_eaves(m,o,y,35.0,drg_no="E02")),
        ("E03", lambda m,o,y: e03_flush_eaves(m,o,y,35.0,drg_no="E03")),
        ("E04", lambda m,o,y: e04_sprocket_eaves(m,o,y,40.0,25.0,drg_no="E04")),
        ("F01", lambda m,o,y: f01_warm_deck(m,o,y,drg_no="F01")),
        ("F02", lambda m,o,y: f02_gambrel(m,o,y,6000.0,drg_no="F02")),
        ("K01", lambda m,o,y: k01_birds_mouth(m,o,y,35.0,drg_no="K01")),
    ]

    for name, fn in tests:
        print(f"Generating {name}...", end=" ", flush=True)
        doc, msp = new_doc(name)
        fn(msp, 0.0, 0.0)
        out = f"/mnt/user-data/outputs/roof_templates/{name}.dxf"
        doc.saveas(out)
        print("saved")

    print("\nAll eave + flat roof + connection templates generated.")

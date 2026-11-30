"""
steel_truss.py -- Steel roof truss templates.

Templates:
  S01: King post truss     (<= 8m)
  S02: Queen post truss    (<= 10m)
  S03: Howe truss          (6-30m, 4-panel and 8-panel)
  S04: Pratt truss         (6-100m)
  S05: Fink / French truss (<= 10m)
  S06: Fan truss           (10-15m)
  S07: North light truss   (8-10m, asymmetric)
  S08: Bowstring truss     (to 75m)

ENGINEERING BASIS:
  Steel trusses use back-to-back mild steel angles connected at nodes
  with gusset plates (riveted, bolted, or welded).
  Standard truss: members drawn as TWIN PARALLEL LINES (back-to-back angles).
  Gusset plates: small filled rectangles at every node.
  Purlins: angle sections spanning between trusses, attached via cleats.
  Bearing: on padstone or capped universal column.

MEMBER FORCES (for annotation reference):
  Top chord (rafter): COMPRESSION
  Bottom chord (main tie): TENSION
  Verticals (posts): COMPRESSION
  Diagonals: depend on truss type --
    Howe: verticals compress, diagonals tension
    Pratt: verticals tension, diagonals compress
"""

import math
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from primitives import *

# -- Default truss parameters ---------------------------------------------
ANGLE_HW    = 10.0    # half-width of angle member for drawing (visual)
GUSSET_SZ   = 55.0    # gusset plate half-size
GUSSET_T    = 8.0     # gusset plate thickness (mm)
PAD_W       = 250.0   # padstone width
PAD_H       =  80.0   # padstone height
DIM_STEP    = 350.0


def _truss_member(msp, p1, p2, hw=ANGLE_HW, force_type=""):
    """
    Draw steel truss member as twin parallel lines + end caps.
    force_type: 'C' compression, 'T' tension (for annotation).
    """
    dx = p2[0]-p1[0]; dy = p2[1]-p1[1]
    L  = math.hypot(dx, dy)
    if L < 1: return
    ux, uy = dx/L, dy/L
    px, py = -uy, ux

    o1_s = (p1[0]+px*hw, p1[1]+py*hw)
    o1_e = (p2[0]+px*hw, p2[1]+py*hw)
    o2_s = (p1[0]-px*hw, p1[1]-py*hw)
    o2_e = (p2[0]-px*hw, p2[1]-py*hw)

    ln(msp, o1_s, o1_e, "OUTLINE")
    ln(msp, o2_s, o2_e, "OUTLINE")
    ln(msp, o1_s, o2_s, "OUTLINE-MED")
    ln(msp, o1_e, o2_e, "OUTLINE-MED")

    # Steel fill for short members
    if L < 800:
        steel_fill(msp, [o1_s, o2_s, o2_e, o1_e], "OUTLINE-MED")


def _gusset(msp, cx, cy, size=GUSSET_SZ):
    """Gusset plate -- filled steel rectangle at node."""
    steel_fill(msp, [
        (cx-size, cy-GUSSET_T*2),
        (cx+size, cy-GUSSET_T*2),
        (cx+size, cy+GUSSET_T*2),
        (cx-size, cy+GUSSET_T*2),
    ])


def _padstone(msp, cx, by):
    """Precast concrete padstone at truss bearing."""
    concrete_fill(msp, [
        (cx-PAD_W/2, by-PAD_H),
        (cx+PAD_W/2, by-PAD_H),
        (cx+PAD_W/2, by),
        (cx-PAD_W/2, by),
    ])


def _purlin_cleat(msp, cx, cy, size=30.0):
    """Small angle cleat at purlin attachment point."""
    steel_fill(msp, [
        (cx, cy),
        (cx+size*2, cy),
        (cx+size*2, cy+size*0.4),
        (cx, cy+size*0.4),
    ])
    steel_fill(msp, [
        (cx, cy),
        (cx+size*0.4, cy),
        (cx+size*0.4, cy+size*2),
        (cx, cy+size*2),
    ])


def _truss_dims_and_ann(msp, span, height, ox, oy,
                         bot_nodes, top_nodes, ann_extra=None,
                         title="STEEL ROOF TRUSS", drg_no="S00",
                         scale="1:50"):
    """Shared dimension and annotation block for all steel trusses."""
    base_y = oy - PAD_H - DIM_STEP
    ann_rx = ox + span + 900

    dim_h(msp, ox, ox+span, base_y, f"{int(span)}  SPAN")
    if len(bot_nodes) > 2:
        pw = bot_nodes[1][0] - bot_nodes[0][0]
        for i in range(1, len(bot_nodes)):
            dim_h(msp, bot_nodes[i-1][0], bot_nodes[i][0],
                  base_y - DIM_STEP*0.8, f"{int(bot_nodes[i][0]-bot_nodes[i-1][0]):.0f}")
    dim_v(msp, ox+span+DIM_STEP, oy, oy+height, f"{int(height):.0f}  HT.")

    # Standard labels
    leader(msp,
           (top_nodes[1][0], (top_nodes[0][1]+top_nodes[1][1])/2+30),
           (ann_rx-300, (top_nodes[0][1]+top_nodes[1][1])/2+100),
           ann_rx, (top_nodes[0][1]+top_nodes[1][1])/2+50,
           ["ANGLE RAFTERS", "(TOP CHORD)", "(C)"])
    leader(msp,
           (bot_nodes[1][0], bot_nodes[0][1]-PAD_H/2),
           (ann_rx-300, bot_nodes[0][1]-PAD_H-50),
           ann_rx, bot_nodes[0][1]-PAD_H-100,
           [f"{int(GUSSET_T)}mm GUSSET PLATES", "(RIVETED / BOLTED)"])
    leader(msp,
           (ox+span, oy-PAD_H/2),
           (ann_rx-300, oy-PAD_H-200),
           ann_rx, oy-PAD_H-260,
           ["PRECAST CONC.", "PADSTONE"])
    leader(msp,
           (bot_nodes[len(bot_nodes)//2][0], oy+ANGLE_HW),
           (ox-500, oy+60),
           ox-1200, oy+50,
           ["ANGLE TIES", "(MAIN TIE)", "(T)"])

    if ann_extra:
        for tip, elbow, tx, ty, lines in ann_extra:
            leader(msp, tip, elbow, tx, ty, lines)

    drawing_title(msp, ox+span/2, base_y - DIM_STEP*4.0,
                  title, scale, drg_no)


# ═══════════════════════════════════════════════════════════════════════════
# S01: KING POST TRUSS
# ═══════════════════════════════════════════════════════════════════════════

def s01_king_post(msp, ox, oy, span=7500.0, pitch_deg=30.0,
                   params=None, drg_no="S01"):
    """
    King post truss.  Source: doc p.4, Fig.3a.
    Span <= 8000mm.  Simplest truss: 2 rafters + 1 king post + 2 straining ties.
    Members: angle rafters (top chord), angle tie (bottom chord),
             king post (vertical, TENSION -- hangs the tie from apex).
    """
    height = span/2 * math.tan(math.radians(pitch_deg))
    hw     = ANGLE_HW

    N_BL   = (ox,           oy)          # bottom left
    N_BR   = (ox+span,      oy)          # bottom right
    N_APEX = (ox+span/2,    oy+height)   # apex (king post top)
    N_MID  = (ox+span/2,    oy)          # king post foot

    # Members
    _truss_member(msp, N_BL,   N_APEX, hw)   # left rafter (C)
    _truss_member(msp, N_BR,   N_APEX, hw)   # right rafter (C)
    _truss_member(msp, N_BL,   N_MID,  hw)   # left bottom chord (T)
    _truss_member(msp, N_MID,  N_BR,   hw)   # right bottom chord (T)
    _truss_member(msp, N_MID,  N_APEX, hw*0.8)  # king post (T -- in tension)

    # Gusset plates at all nodes
    for node in [N_BL, N_BR, N_APEX, N_MID]:
        _gusset(msp, *node)
    _padstone(msp, N_BL[0], N_BL[1])
    _padstone(msp, N_BR[0], N_BR[1])

    # Annotate king post as tension member
    kp_mid = (N_MID[0], (N_MID[1]+N_APEX[1])/2)

    ann_extra = [
        (kp_mid, (ox+span+600, kp_mid[1]+100),
         ox+span+900, kp_mid[1]+50,
         ["KING POST (T)", "(TENSION MEMBER)",
          "HANGS TIE FROM APEX"]),
    ]
    _truss_dims_and_ann(msp, span, height, ox, oy,
                        [N_BL, N_MID, N_BR], [N_BL, N_APEX, N_BR],
                        ann_extra,
                        "KING POST TRUSS  (S01)", drg_no)
    note(msp, ox, oy-PAD_H-DIM_STEP*4.0,
         [f"SPAN: {int(span)}mm  MAX 8000mm",
          f"PITCH: {int(pitch_deg)}\u00b0",
          "STANDARD MILD STEEL ANGLES",
          "8mm GUSSET PLATES -- BOLTED / WELDED"])
    return dict(span=span, height=height, nodes=dict(BL=N_BL,BR=N_BR,APEX=N_APEX,MID=N_MID))


# ═══════════════════════════════════════════════════════════════════════════
# S02: QUEEN POST TRUSS
# ═══════════════════════════════════════════════════════════════════════════

def s02_queen_post(msp, ox, oy, span=9000.0, pitch_deg=30.0,
                    params=None, drg_no="S02"):
    """
    Queen post truss.  Source: doc p.4, Fig.3b.
    Span <= 10000mm.  Two vertical queen posts + straining beam at top.
    The straining beam at post tops carries the ridge load.
    Queen posts are in tension (hang straining beam from rafters).
    """
    height = span/2 * math.tan(math.radians(pitch_deg))
    hw     = ANGLE_HW
    # Queen post positions at 1/3 and 2/3 along span
    q1x = ox + span/3
    q2x = ox + 2*span/3
    post_h = height * 2/3   # queen post height

    N_BL   = (ox,     oy)
    N_BR   = (ox+span, oy)
    N_Q1B  = (q1x,    oy)             # queen post 1 foot
    N_Q2B  = (q2x,    oy)             # queen post 2 foot
    N_Q1T  = (q1x,    oy+post_h)      # queen post 1 top
    N_Q2T  = (q2x,    oy+post_h)      # queen post 2 top
    N_APEX = (ox+span/2, oy+height)   # ridge

    # Rafter: from eave to Q top, Q top to ridge
    _truss_member(msp, N_BL,  N_Q1T, hw)
    _truss_member(msp, N_Q1T, N_APEX, hw)
    _truss_member(msp, N_BR,  N_Q2T, hw)
    _truss_member(msp, N_Q2T, N_APEX, hw)

    # Bottom chord
    for a, b in [(N_BL, N_Q1B), (N_Q1B, N_Q2B), (N_Q2B, N_BR)]:
        _truss_member(msp, a, b, hw)

    # Queen posts (TENSION)
    _truss_member(msp, N_Q1B, N_Q1T, hw*0.8)
    _truss_member(msp, N_Q2B, N_Q2T, hw*0.8)

    # Straining beam (horizontal, at queen post tops)
    _truss_member(msp, N_Q1T, N_Q2T, hw*1.2)

    # Diagonals from queen post tops to opposite eaves (straining ties)
    _truss_member(msp, N_BL, N_Q1T, hw*0.7)
    _truss_member(msp, N_BR, N_Q2T, hw*0.7)

    for node in [N_BL, N_BR, N_Q1B, N_Q2B, N_Q1T, N_Q2T, N_APEX]:
        _gusset(msp, *node)
    _padstone(msp, N_BL[0], N_BL[1])
    _padstone(msp, N_BR[0], N_BR[1])

    ann_extra = [
        (N_Q1T, (ox+span+600, N_Q1T[1]+100),
         ox+span+900, N_Q1T[1]+50,
         ["QUEEN POSTS (T)", "(TENSION MEMBERS)"]),
        ((N_Q1T[0]+N_Q2T[0])/2, N_Q1T[1]+hw*2,
         ox+span+900, N_Q1T[1]+hw*2+50,
         # this is a bogus leader; we'll use note instead
         [""]),
    ]
    _truss_dims_and_ann(msp, span, height, ox, oy,
                        [N_BL, N_Q1B, N_Q2B, N_BR],
                        [N_BL, N_Q1T, N_APEX, N_Q2T, N_BR],
                        None,
                        "QUEEN POST TRUSS  (S02)", drg_no)
    leader(msp, ((N_Q1T[0]+N_Q2T[0])/2, N_Q1T[1]+hw*2),
           (ox+span+600, N_Q1T[1]+hw*2+100),
           ox+span+900, N_Q1T[1]+hw*2+50,
           ["STRAINING BEAM", "(COMPRESSION)"])
    note(msp, ox, oy-PAD_H-DIM_STEP*4.5,
         [f"SPAN: {int(span)}mm  MAX 10000mm",
          f"PITCH: {int(pitch_deg)}\u00b0",
          "QUEEN POSTS IN TENSION",
          "STRAINING BEAM IN COMPRESSION"])
    return dict(span=span, height=height)


# ═══════════════════════════════════════════════════════════════════════════
# S03: HOWE TRUSS (parametric panel count)
# ═══════════════════════════════════════════════════════════════════════════

def s03_howe(msp, ox, oy, span=15000.0, pitch_deg=25.0,
              n_panels=4, params=None, drg_no="S03"):
    """
    Howe truss.  Source: doc p.4, Fig.3c.
    Span 6-30m.  4 or 8 panels per half (8 or 16 total).
    Pattern: VERTICAL members in COMPRESSION, DIAGONAL members in TENSION.
    This is opposite to Pratt -- diagonals slope toward centre from bottom.
    """
    height   = span/2 * math.tan(math.radians(pitch_deg))
    n_total  = n_panels * 2
    panel_w  = span / n_total
    hw       = ANGLE_HW

    def bot(i): return (ox + i*panel_w, oy)
    def top(i):
        if i <= n_panels:
            y = oy + (i/n_panels)*height
        else:
            y = oy + ((n_total-i)/n_panels)*height
        return (ox + i*panel_w, y)

    bot_nodes = [bot(i) for i in range(n_total+1)]
    top_nodes = [top(i) for i in range(n_total+1)]
    apex      = top_nodes[n_panels]

    # Top chord
    for i in range(n_total):
        _truss_member(msp, top_nodes[i], top_nodes[i+1], hw*1.2)

    # Bottom chord
    for i in range(n_total):
        _truss_member(msp, bot_nodes[i], bot_nodes[i+1], hw*1.5)

    # Verticals (COMPRESSION) + Diagonals (TENSION)
    for i in range(n_total):
        b  = bot_nodes[i];    bn = bot_nodes[i+1]
        t  = top_nodes[i];    tn = top_nodes[i+1]
        _truss_member(msp, b, t, hw*0.8)     # vertical (C)
        # Howe diagonal: slopes inward from bottom (T)
        if i < n_panels:
            _truss_member(msp, bn, t, hw*0.8)
        else:
            _truss_member(msp, b,  tn, hw*0.8)

    # Gussets
    for i in range(1, n_total):
        _gusset(msp, *bot_nodes[i])
        _gusset(msp, *top_nodes[i])
    _gusset(msp, *apex, size=GUSSET_SZ*1.4)
    _padstone(msp, ox, oy)
    _padstone(msp, ox+span, oy)

    # Purlin positions at top chord panel points
    for node in top_nodes[1:-1]:
        _purlin_cleat(msp, node[0]-15, node[1])

    ann_extra = [
        (top_nodes[n_panels//2], (ox+span+600, top_nodes[n_panels//2][1]+100),
         ox+span+900, top_nodes[n_panels//2][1]+50,
         ["DIAGONAL (T)", "TENSION"]),
        (bot_nodes[n_panels//2+1],
         (ox+span+600, bot_nodes[n_panels//2+1][1]+200),
         ox+span+900, bot_nodes[n_panels//2+1][1]+160,
         ["VERTICAL (C)", "COMPRESSION"]),
        (top_nodes[1], (ox+span+600, top_nodes[1][1]+100),
         ox+span+900, top_nodes[1][1]+50,
         ["ANGLE CLEAT", "(PURLIN FIXING)"]),
    ]
    _truss_dims_and_ann(msp, span, height, ox, oy,
                        bot_nodes, top_nodes, ann_extra,
                        f"HOWE TRUSS  {int(n_total)}-PANEL  (S03)", drg_no)
    note(msp, ox, oy-PAD_H-DIM_STEP*4.5,
         [f"SPAN: {int(span)}mm  RANGE 6000-30000mm",
          f"PITCH: {int(pitch_deg)}\u00b0",
          f"PANELS: {n_total} ({n_panels} PER HALF)",
          f"PANEL WIDTH: {int(panel_w):.0f}mm",
          "DIAGONALS IN TENSION -- VERTICALS IN COMPRESSION",
          "PURLINS AT PANEL POINTS ON TOP CHORD",
          "TRUSSES AT 3.0-7.5m CENTRES"])
    return dict(span=span, height=height, bot_nodes=bot_nodes, top_nodes=top_nodes)


# ═══════════════════════════════════════════════════════════════════════════
# S04: PRATT TRUSS
# ═══════════════════════════════════════════════════════════════════════════

def s04_pratt(msp, ox, oy, span=20000.0, pitch_deg=20.0,
               n_panels=5, params=None, drg_no="S04"):
    """
    Pratt truss.  Source: doc p.5, Fig.3d.
    Span 6-100m.  Pattern: DIAGONAL members in COMPRESSION,
    VERTICAL members in TENSION.
    Diagonals slope outward from centre (opposite to Howe).
    Modified Pratt: parallel chord version also available.
    """
    height  = span/2 * math.tan(math.radians(pitch_deg))
    n_total = n_panels * 2
    panel_w = span / n_total
    hw      = ANGLE_HW

    def bot(i): return (ox + i*panel_w, oy)
    def top(i):
        if i <= n_panels:
            y = oy + (i/n_panels)*height
        else:
            y = oy + ((n_total-i)/n_panels)*height
        return (ox + i*panel_w, y)

    bot_nodes = [bot(i) for i in range(n_total+1)]
    top_nodes = [top(i) for i in range(n_total+1)]
    apex      = top_nodes[n_panels]

    for i in range(n_total):
        _truss_member(msp, top_nodes[i], top_nodes[i+1], hw*1.2)
    for i in range(n_total):
        _truss_member(msp, bot_nodes[i], bot_nodes[i+1], hw*1.5)

    for i in range(n_total):
        b  = bot_nodes[i];    bn = bot_nodes[i+1]
        t  = top_nodes[i];    tn = top_nodes[i+1]
        _truss_member(msp, b, t, hw*0.8)     # vertical (T)
        # Pratt diagonal: slopes outward from centre (C)
        if i < n_panels:
            _truss_member(msp, b, tn, hw*0.8)
        else:
            _truss_member(msp, bn, t, hw*0.8)

    for i in range(1, n_total):
        _gusset(msp, *bot_nodes[i])
        _gusset(msp, *top_nodes[i])
    _gusset(msp, *apex, size=GUSSET_SZ*1.4)
    _padstone(msp, ox, oy)
    _padstone(msp, ox+span, oy)

    _truss_dims_and_ann(msp, span, height, ox, oy,
                        bot_nodes, top_nodes, None,
                        f"PRATT TRUSS  (S04)", drg_no)
    ann_rx = ox+span+900
    leader(msp,
           (bot_nodes[n_panels//2+1][0], (bot_nodes[0][1]+top_nodes[n_panels//2+1][1])/2),
           (ann_rx-300, (bot_nodes[0][1]+top_nodes[n_panels//2+1][1])/2+80),
           ann_rx, (bot_nodes[0][1]+top_nodes[n_panels//2+1][1])/2,
           ["DIAGONALS (C)", "COMPRESSION"])
    leader(msp,
           (bot_nodes[n_panels][0], (bot_nodes[0][1]+top_nodes[n_panels][1])/2),
           (ann_rx-300, (bot_nodes[0][1]+top_nodes[n_panels][1])/2+80),
           ann_rx, (bot_nodes[0][1]+top_nodes[n_panels][1])/2+40,
           ["VERTICALS (T)", "TENSION"])
    note(msp, ox, oy-PAD_H-DIM_STEP*4.0,
         [f"SPAN: {int(span)}mm  RANGE 6000-100000mm",
          f"PITCH: {int(pitch_deg)}\u00b0",
          f"PANELS: {n_total}  PANEL WIDTH: {int(panel_w):.0f}mm",
          "DIAGONALS IN COMPRESSION -- VERTICALS IN TENSION"])
    return dict(span=span, height=height, bot_nodes=bot_nodes, top_nodes=top_nodes)


# ═══════════════════════════════════════════════════════════════════════════
# S05: FINK / FRENCH TRUSS
# ═══════════════════════════════════════════════════════════════════════════

def s05_fink(msp, ox, oy, span=9000.0, pitch_deg=35.0,
              params=None, drg_no="S05"):
    """
    Fink (French) truss.  Source: doc p.5, Fig.3e.
    Span <= 10m.  W-bracing pattern (same as trussed rafter but in steel).
    Very efficient for its weight -- most common small-span steel truss.
    """
    height = span/2 * math.tan(math.radians(pitch_deg))
    hw     = ANGLE_HW

    N0 = (ox,        oy)          # left eave
    N1 = (ox+span,   oy)          # right eave
    N2 = (ox+span/2, oy+height)   # apex

    # W-nodes at 1/3 along top chord from each end
    def top_pt(frac, from_left=True):
        s = N0 if from_left else N1
        return (s[0]+frac*(N2[0]-s[0]), s[1]+frac*(N2[1]-s[1]))

    N3 = top_pt(1/3, True)    # left W-node
    N4 = top_pt(1/3, False)   # right W-node

    # Bottom nodes at 1/3 and 2/3
    N5 = (ox+span/3,   oy)
    N6 = (ox+2*span/3, oy)

    # Top chords
    _truss_member(msp, N0, N3, hw*1.2)
    _truss_member(msp, N3, N2, hw*1.2)
    _truss_member(msp, N1, N4, hw*1.2)
    _truss_member(msp, N4, N2, hw*1.2)
    # Bottom chord
    _truss_member(msp, N0, N5, hw*1.5)
    _truss_member(msp, N5, N6, hw*1.5)
    _truss_member(msp, N6, N1, hw*1.5)
    # Web members (W-bracing)
    _truss_member(msp, N3, N5, hw*0.8)
    _truss_member(msp, N4, N6, hw*0.8)
    _truss_member(msp, N5, N2, hw*0.8)
    _truss_member(msp, N6, N2, hw*0.8)

    for node in [N0,N1,N2,N3,N4,N5,N6]:
        _gusset(msp, *node)
    _padstone(msp, N0[0], N0[1])
    _padstone(msp, N1[0], N1[1])

    _truss_dims_and_ann(msp, span, height, ox, oy,
                        [N0,N5,N6,N1], [N0,N3,N2,N4,N1], None,
                        "FINK (FRENCH) TRUSS  (S05)", drg_no)
    note(msp, ox, oy-PAD_H-DIM_STEP*4.0,
         [f"SPAN: {int(span)}mm  MAX 10000mm",
          f"PITCH: {int(pitch_deg)}\u00b0",
          "W-BRACING (FINK) PATTERN",
          "EFFICIENT FOR SMALL SPANS",
          "GUSSET PLATES 8mm THICK"])
    return dict(span=span, height=height,
                nodes=dict(N0=N0,N1=N1,N2=N2,N3=N3,N4=N4,N5=N5,N6=N6))


# ═══════════════════════════════════════════════════════════════════════════
# S06: FAN TRUSS
# ═══════════════════════════════════════════════════════════════════════════

def s06_fan(msp, ox, oy, span=12000.0, pitch_deg=28.0,
             n_fan=3, params=None, drg_no="S06"):
    """
    Fan truss.  Source: doc p.5, Fig.3g.
    Span 10-15m.  Multiple fan struts from a central node.
    The fan struts radiate from the bottom chord midpoint to
    several points along the top chord.
    """
    height  = span/2 * math.tan(math.radians(pitch_deg))
    hw      = ANGLE_HW

    N_BL   = (ox,        oy)
    N_BR   = (ox+span,   oy)
    N_APEX = (ox+span/2, oy+height)
    N_FAN  = (ox+span/2, oy)    # fan hub on bottom chord

    # Top chord nodes -- equal spacing
    n_seg = n_fan + 1
    top_L = [(ox + i/n_seg * span/2,
              oy + (i/n_seg) * height)
             for i in range(n_seg+1)]
    top_R = [(ox + span/2 + i/n_seg * span/2,
              oy + (1-i/n_seg) * height)
             for i in range(n_seg+1)]

    # Top chord
    for i in range(n_seg):
        _truss_member(msp, top_L[i], top_L[i+1], hw*1.2)
        _truss_member(msp, top_R[i], top_R[i+1], hw*1.2)

    # Bottom chord
    _truss_member(msp, N_BL, N_FAN, hw*1.5)
    _truss_member(msp, N_FAN, N_BR, hw*1.5)

    # Fan struts from N_FAN to each internal top chord node
    for tL in top_L[1:-1]:
        _truss_member(msp, N_FAN, tL, hw*0.8)
    for tR in top_R[1:-1]:
        _truss_member(msp, N_FAN, tR, hw*0.8)

    # End verticals
    _truss_member(msp, N_BL, top_L[0], hw*0.8)
    _truss_member(msp, N_BR, top_R[0], hw*0.8)

    # Gussets
    for node in [N_BL, N_BR, N_FAN, N_APEX]+top_L[1:-1]+top_R[1:-1]:
        _gusset(msp, *node)
    _padstone(msp, N_BL[0], N_BL[1])
    _padstone(msp, N_BR[0], N_BR[1])

    _truss_dims_and_ann(msp, span, height, ox, oy,
                        [N_BL, N_FAN, N_BR],
                        [N_BL]+top_L+[N_APEX]+top_R[::-1]+[N_BR],
                        None, "FAN TRUSS  (S06)", drg_no)
    ann_rx = ox+span+900
    leader(msp, (N_FAN[0], N_FAN[1]+GUSSET_SZ),
           (ann_rx-300, N_FAN[1]+200), ann_rx, N_FAN[1]+150,
           ["FAN HUB", "(ALL WEB MEMBERS", "MEET HERE)"])
    note(msp, ox, oy-PAD_H-DIM_STEP*4.5,
         [f"SPAN: {int(span)}mm  RANGE 10000-15000mm",
          f"PITCH: {int(pitch_deg)}\u00b0",
          f"FAN STRUTS: {n_fan*2} (RADIATING FROM MIDPOINT)",
          "PURLINS AT TOP CHORD PANEL POINTS"])
    return dict(span=span, height=height)


# ═══════════════════════════════════════════════════════════════════════════
# S07: NORTH LIGHT TRUSS (asymmetric)
# ═══════════════════════════════════════════════════════════════════════════

def s07_north_light(msp, ox, oy, span=9000.0, pitch_deg=30.0,
                     glazing_deg=90.0, params=None, drg_no="S07"):
    """
    North light truss.  Source: doc p.5, Fig.3h.  Span 8-10m.
    Asymmetric: one steep/vertical glazed face (north-facing),
    one shallow sloped opaque face (south-facing).
    Glazed face captures diffuse north light -- no direct solar glare.
    Long spans use multiple north-light frames in series.
    """
    height     = span * math.tan(math.radians(pitch_deg)) * 0.4
    hw         = ANGLE_HW
    glaze_rise = height * 1.5   # glazed face is steeper

    # Nodes
    N_BL   = (ox,         oy)              # left eave (low)
    N_BR   = (ox+span,    oy)              # right eave (low)
    N_APEX = (ox+span*0.6, oy+height)      # ridge (offset to right)
    N_GLAZ = (ox+span,    oy+glaze_rise)   # top of glazed face (right)
    N_BOT  = (ox+span*0.6, oy)             # bottom chord node below apex

    # Sloped (opaque) top chord
    _truss_member(msp, N_BL, N_APEX, hw*1.2)

    # Vertical/steep glazed face chord
    _truss_member(msp, N_BR, N_GLAZ, hw*1.2)

    # Ridge chord (from apex to glazed face top)
    _truss_member(msp, N_APEX, N_GLAZ, hw*1.0)

    # Bottom chord
    _truss_member(msp, N_BL, N_BOT, hw*1.5)
    _truss_member(msp, N_BOT, N_BR, hw*1.5)

    # Web members
    _truss_member(msp, N_BOT, N_APEX, hw*0.8)
    _truss_member(msp, N_BOT, N_GLAZ, hw*0.8)
    mid_top = ((N_BL[0]+N_APEX[0])/2, (N_BL[1]+N_APEX[1])/2)
    mid_bot = ((N_BL[0]+N_BOT[0])/2, N_BL[1])
    _truss_member(msp, mid_bot, mid_top, hw*0.8)

    for node in [N_BL, N_BR, N_APEX, N_GLAZ, N_BOT, mid_bot, mid_top]:
        _gusset(msp, *node)
    _padstone(msp, N_BL[0], N_BL[1])
    _padstone(msp, N_BR[0], N_BR[1])

    # Glazing indication (dashed line on steep face)
    n_glaz_div = 5
    for i in range(n_glaz_div+1):
        t = i/n_glaz_div
        gx = N_BR[0] + t*(N_GLAZ[0]-N_BR[0])
        gy = N_BR[1] + t*(N_GLAZ[1]-N_BR[1])
        # Short tick perpendicular = glazing bar
        ln(msp, (gx-30, gy), (gx+30, gy), "HATCH-STEEL")

    # Dimensions
    base_y = oy - PAD_H - DIM_STEP
    dim_h(msp, ox, ox+span, base_y, f"{int(span)}  SPAN")
    dim_v(msp, ox+span+DIM_STEP, oy, oy+height,
          f"{int(height):.0f}  ROOF HT.")
    dim_v(msp, ox+span+DIM_STEP*2, oy, oy+glaze_rise,
          f"{int(glaze_rise):.0f}  GLAZE HT.")

    ann_rx = ox+span+900
    leader(msp, (N_APEX[0], N_APEX[1]+GUSSET_SZ),
           (ann_rx-300, N_APEX[1]+200), ann_rx, N_APEX[1]+150,
           ["RIDGE (APEX)"])
    leader(msp, ((N_BR[0]+N_GLAZ[0])/2+hw*2, (N_BR[1]+N_GLAZ[1])/2),
           (ann_rx-300, (N_BR[1]+N_GLAZ[1])/2+100),
           ann_rx, (N_BR[1]+N_GLAZ[1])/2,
           ["GLAZED FACE", "(NORTH-FACING)",
            "DIFFUSE LIGHT"])
    leader(msp, ((N_BL[0]+N_APEX[0])/2, (N_BL[1]+N_APEX[1])/2+hw*2),
           (ox-500, (N_BL[1]+N_APEX[1])/2+100),
           ox-1200, (N_BL[1]+N_APEX[1])/2+50,
           ["OPAQUE SLOPE", f"ROOF SHEETING"])

    drawing_title(msp, ox+span/2, base_y-DIM_STEP*4.0,
                  "NORTH LIGHT TRUSS  (S07)", "1:50", drg_no)
    note(msp, ox, base_y-DIM_STEP*5.5,
         [f"SPAN: {int(span)}mm  RANGE 8000-10000mm",
          "ASYMMETRIC -- GLAZED FACE NORTH",
          "SERIES OF FRAMES FOR LONG SPANS",
          "ELIMINATES DIRECT SOLAR GLARE"])
    return dict(span=span, height=height, glaze_rise=glaze_rise)


# ═══════════════════════════════════════════════════════════════════════════
# S08: BOWSTRING TRUSS
# ═══════════════════════════════════════════════════════════════════════════

def s08_bowstring(msp, ox, oy, span=18000.0, depth_ratio=1/6,
                   params=None, drg_no="S08"):
    """
    Bowstring truss.  Source: doc p.43, Fig.27.
    Span to 75m.  Curved upper chord (bow), straight bottom chord (string).
    Depth-to-span ratio: 1:6 to 1:8 (top chord radius ~= span).
    Web members: vertical + diagonal (Warren-type with verticals).
    Older form (Belfast truss): interlacing struts -- not detailed here.
    """
    height  = span * depth_ratio   # truss depth at mid-span
    n_segs  = 8                    # number of top chord segments
    hw      = ANGLE_HW

    # Bottom chord: straight, horizontal
    bot_nodes = [(ox + i*span/n_segs, oy) for i in range(n_segs+1)]

    # Top chord: arc, radius = span (approx)
    # Arc equation: y = height - (x - cx)^2 / (2*R) where R = span
    cx   = ox + span/2
    R    = span    # radius of curvature
    # For each top node x, y = oy + height - (x-cx)^2/R
    top_nodes = []
    for i in range(n_segs+1):
        x = ox + i*span/n_segs
        y = oy + height - (x-cx)**2 / R
        top_nodes.append((x, y))

    # Top chord arcs
    for i in range(n_segs):
        _truss_member(msp, top_nodes[i], top_nodes[i+1], hw*1.2)

    # Bottom chord
    for i in range(n_segs):
        _truss_member(msp, bot_nodes[i], bot_nodes[i+1], hw*1.5)

    # Web members (Warren with verticals)
    for i in range(n_segs+1):
        _truss_member(msp, bot_nodes[i], top_nodes[i], hw*0.8)
        if i < n_segs:
            _truss_member(msp, bot_nodes[i+1], top_nodes[i], hw*0.8)

    for i in range(n_segs+1):
        _gusset(msp, *bot_nodes[i])
        _gusset(msp, *top_nodes[i])
    _padstone(msp, ox, oy)
    _padstone(msp, ox+span, oy)

    # Dimension the rise
    base_y = oy - PAD_H - DIM_STEP
    dim_h(msp, ox, ox+span, base_y, f"{int(span)}  SPAN")
    dim_v(msp, ox+span+DIM_STEP, oy, top_nodes[n_segs//2][1],
          f"{int(top_nodes[n_segs//2][1]-oy):.0f}  RISE")

    ann_rx = ox+span+900
    leader(msp, top_nodes[n_segs//4],
           (ann_rx-300, top_nodes[n_segs//4][1]+100),
           ann_rx, top_nodes[n_segs//4][1]+50,
           ["LAMINATED BOWSTRING", "(CURVED UPPER CHORD)"])
    leader(msp, (bot_nodes[n_segs//2][0], oy+hw*2),
           (ann_rx-300, oy+200), ann_rx, oy+150,
           ["LAMINATED TIE", "(BOTTOM CHORD)"])
    leader(msp, (bot_nodes[1][0]+hw, (bot_nodes[1][1]+top_nodes[1][1])/2),
           (ox-500, (bot_nodes[1][1]+top_nodes[1][1])/2+80),
           ox-1200, (bot_nodes[1][1]+top_nodes[1][1])/2+50,
           ["WEB MEMBERS", "(VERTICAL + DIAGONAL)"])

    drawing_title(msp, ox+span/2, base_y-DIM_STEP*4.0,
                  "BOWSTRING TRUSS  (S08)", "1:100", drg_no)
    note(msp, ox, base_y-DIM_STEP*5.5,
         [f"SPAN: {int(span)}mm  (TO 75000mm)",
          f"DEPTH AT APEX: {int(height):.0f}mm  (RATIO 1:{int(1/depth_ratio)})",
          "RADIUS OF CURVATURE ~= SPAN",
          "DEPTH:SPAN RATIO 1:6 TO 1:8"])
    return dict(span=span, height=height,
                bot_nodes=bot_nodes, top_nodes=top_nodes)


# ═══════════════════════════════════════════════════════════════════════════
# SELF-TEST
# ═══════════════════════════════════════════════════════════════════════════
if __name__ == "__main__":
    os.makedirs("/mnt/user-data/outputs/roof_templates", exist_ok=True)

    tests = [
        ("S01", lambda m,o,y: s01_king_post(m,o,y,7500,drg_no="S01")),
        ("S02", lambda m,o,y: s02_queen_post(m,o,y,9000,drg_no="S02")),
        ("S03_4p", lambda m,o,y: s03_howe(m,o,y,15000,25.0,4,drg_no="S03")),
        ("S03_8p", lambda m,o,y: s03_howe(m,o,y,20000,20.0,8,drg_no="S03b")),
        ("S04", lambda m,o,y: s04_pratt(m,o,y,25000,18.0,6,drg_no="S04")),
        ("S05", lambda m,o,y: s05_fink(m,o,y,9000,35.0,drg_no="S05")),
        ("S06", lambda m,o,y: s06_fan(m,o,y,12000,28.0,drg_no="S06")),
        ("S07", lambda m,o,y: s07_north_light(m,o,y,9000,30.0,drg_no="S07")),
        ("S08", lambda m,o,y: s08_bowstring(m,o,y,18000,drg_no="S08")),
    ]
    for name, fn in tests:
        print(f"Generating {name}...", end=" ")
        doc, msp = new_doc(name)
        fn(msp, 0.0, 0.0)
        out = f"/mnt/user-data/outputs/roof_templates/{name}.dxf"
        doc.saveas(out)
        print(f"saved → {out}")

    print("\nAll steel truss templates generated.")

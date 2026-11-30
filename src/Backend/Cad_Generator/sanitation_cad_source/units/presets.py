from units.box import RCBox, Pipe, Opening, BoxReinf, Partition, Port, BarSpec

def reference_2306_304(reinforced=False):
    """Drg 2306/304 Section E-E.  Values flagged ASSUMED are NOT read from the sheet."""
    ch = RCBox(
        name="DRG 2306/304 - INSPECTION CHAMBER", section_name="E-E",
        gl_level=52840, level_prefix="V",
        clear_len=1600, clear_wid=1800, floor_level=50990,
        t_wall=200, t_base=325, t_roof=200, t_gran=40, t_blind=75,
        openings=[Opening(600, 450)],
        pipes=[Pipe("R", 52240, 150, "in"), Pipe("L", 51090, 150, "out")],
        assumptions=[
            "ASSUMED: internal length 1600 / width 1800 (plan dims 1600 and 700+400+700 read from low-res scan)",
            "ASSUMED: pipe plan offsets (centred); sheet shows them offset",
            "ASSUMED: opening 600x450 and blinding projection 75",
            "NOT MODELLED: raised inlet shelf (325 RC slab / 40 grano / 75 blinding at V52240) on right of sheet",
            "NOT MODELLED: two vertical slots in section centre (purpose illegible)",
        ])
    if reinforced:
        ch.reinf = BoxReinf()
    return ch


def septic_tank_two_chamber(users=20, reinforced=True, liters_per_head=None):
    """Two-compartment septic tank with a baffle wall and transfer ports.
    Sizing here is a DEFAULT, UNVERIFIED rule of thumb; supply `capacity_m3`
    from your local code for real work (see units/sizing.py)."""
    from units.sizing import septic_sizing
    sz = septic_sizing(users, liters_per_head=liters_per_head)
    W = sz["width"]
    L1, L2 = sz["len1"], sz["len2"]
    t_part = 150.0
    clear_len = L1 + t_part + L2
    gl = 100000.0
    liquid_depth = sz["liquid_depth"]
    floor = gl - 400 - 150 - liquid_depth - 300   # inlet 400 below GL; floor below working level
    out_inv = floor + liquid_depth + 40 - 40
    ch = RCBox(
        name=f"SEPTIC TANK {users} USERS (2 COMPARTMENT)", section_name="A-A", scale=25,
        gl_level=gl, level_prefix="", clear_len=clear_len, clear_wid=W, floor_level=floor,
        t_wall=200, t_base=250, t_roof=200, t_gran=0, t_blind=75,
        openings=[Opening(600, 450, x0=(L1 - 600) / 2), Opening(600, 450, x0=L1 + t_part + (L2 - 600) / 2)],
        partitions=[Partition(x=L1, t=t_part, top_gap=300,
                              ports=[Port(invert=floor + liquid_depth * 0.5, dia=100)])],
        pipes=[Pipe("L", out_inv + 50, 100, "in"), Pipe("R", out_inv, 100, "out")],
        draw_liquid=True, liquid_level=out_inv, check_free_drop=False,
        assumptions=[f"DEFAULT UNVERIFIED sizing: {sz['basis']}"])
    if reinforced:
        ch.reinf = BoxReinf(wall_v=BarSpec(10, 200), wall_h=BarSpec(10, 200), base_x=BarSpec(10, 200),
                            base_y=BarSpec(10, 200), roof_x=BarSpec(10, 200), roof_y=BarSpec(10, 200),
                            part_v=BarSpec(10, 200), part_h=BarSpec(10, 200))
    return ch, sz


def anaerobic_baffled_reactor(n_chambers=4, chamber_len=900.0, width=1200.0, liquid_depth=1500.0,
                              reinforced=True):
    """ABR: alternating hanging / rising baffles forcing up- and down-flow.
    Dimensions are inputs (no hydraulic design is performed)."""
    t_part = 150.0
    gl = 100000.0
    floor = gl - 400 - liquid_depth - 300
    clear_len = n_chambers * chamber_len + (n_chambers - 1) * t_part
    parts = []
    for k in range(n_chambers - 1):
        x = (k + 1) * chamber_len + k * t_part
        if k % 2 == 0:
            parts.append(Partition(x=x, t=t_part, kind="hanging", bottom_gap=250))
        else:
            parts.append(Partition(x=x, t=t_part, kind="rising", top_gap=250 + 300))
    out_inv = floor + liquid_depth
    ch = RCBox(name=f"ANAEROBIC BAFFLED REACTOR ({n_chambers} CHAMBERS)", section_name="A-A", scale=25,
               gl_level=gl, level_prefix="", clear_len=clear_len, clear_wid=width, floor_level=floor,
               t_wall=200, t_base=250, t_roof=200, t_gran=0, t_blind=75,
               openings=[Opening(600, 450, x0=k * (chamber_len + t_part) + (chamber_len - 600) / 2) for k in range(n_chambers)],
               partitions=parts,
               pipes=[Pipe("L", out_inv + 50, 100, "in"), Pipe("R", out_inv, 100, "out")],
               draw_liquid=True, liquid_level=out_inv, check_free_drop=False,
               assumptions=["ABR baffle gaps and chamber sizes are inputs; no hydraulic design is performed"])
    if reinforced:
        ch.reinf = BoxReinf(wall_v=BarSpec(10, 200), wall_h=BarSpec(10, 200), base_x=BarSpec(10, 200),
                            base_y=BarSpec(10, 200), roof_x=BarSpec(10, 200), roof_y=BarSpec(10, 200),
                            part_v=BarSpec(10, 200), part_h=BarSpec(10, 200))
    return ch

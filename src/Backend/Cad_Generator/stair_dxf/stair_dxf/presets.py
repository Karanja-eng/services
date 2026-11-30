from model import StairParams, Balustrade

DRG1 = StairParams(
    name="drg1", drg_no="DRG No. 1",
    floor_to_floor=2700, riser=150, going=250,
    flight_width=1350, well_gap=300, wall_t=200,
    landing_depth=1350, hall_depth=1600, far_end="break", landing_side="left",
    waist_t=150, landing_t=150, floor_t=300, ground_t=150,
    cover=25, main_dia=12, main_spacing=200, dist_dia=10, dist_per_step=1,
    landing_dia=12, landing_spacing=None, floor_dia=12, floor_spacing=None, ground_dia=10,
    tread_finish_t=32, riser_finish_t=20, plaster_t=12, nosing_w=40, nosing_h=15,
    bal=Balustrade(100, 38, "100 x 38 mm H/W handrail", 50, 15, "50 x 15 mm m.s. rail",
                   20, 600, "600 x 20 x 20 mm m.s. balusters", 25, 1100, "1100 x 25 x 25 mm m.s. standard",
                   "50 x 6 mm m.s. plate welded on top of all balusters and standards"),
    stated={"going_total": 2000, "plan_width": 3400, "landing_to_last_riser": 3350},
    assumptions=(
        "waist thickness 150 mm: not dimensioned on reference; taken equal to the 150 mm landing slab",
        "ground slab 150 mm and ground finish = tread finish 32 mm: not shown / required for equal risers",
        "landing finish = 32 mm for the same reason (equal risers)",
        "cover 25 mm: not stated; suspended-slab default",
        "bar type plain round (mm dia + M.S. notation); hooks not drawn, anchorage NOT_VERIFIED",
        "slabs built the full wall thickness into the masonry (reference shows slab passing into wall)",
        "main bar at soffit layer, distribution bar on top of it (Detail K)",
        "ground slab bar at mid-depth (position not shown)",
        "one baluster per tread; standards at flight ends only; bottom rail height derived "
        "as 1100 - 600 - 38 above the pitch line",
        "the '300' at first-floor slab taken as slab thickness; it could be an upstand/edge depth",
        "'33550' on first floor plan read as 3350 = landing 1350 + going 2000 (matches the other chains)",
    ),
    unresolved=(
        "dashed lines inside the plan walls: purpose unreadable, not drawn",
        "hatched footing / wall at right of section A-A: no dimensions, not drawn (far end is a break)",
        "spacing of floor-slab and landing bars not stated: stated as 'both ways' only",
    ),
)

DRG2 = StairParams(
    name="drg2", drg_no="DRG No. 02",
    floor_to_floor=3150, riser=175, going=225,
    flight_width=1200, well_gap=215, wall_t=215,
    landing_depth=1200, hall_depth=1200, far_end="wall", landing_side="right",
    waist_t=150, landing_t=150, floor_t=150, ground_t=150,
    cover=25, main_dia=12, main_spacing=250, dist_dia=10, dist_per_step=2,
    landing_dia=12, landing_spacing=125, floor_dia=12, floor_spacing=125, ground_dia=10,
    tread_finish_t=25, riser_finish_t=25, plaster_t=12, nosing_w=40, nosing_h=20,
    bal=Balustrade(50, 20, "50 x 20 m.s. handrail", 50, 15, "50 x 15 m.s. bottom rail",
                   20, 600, "20 x 20 x 600 m.s. balusters", 25, 1100, "25 x 25 x 1100 m.s. standards"),
    stated={"going_total": 1800, "plan_length": 4630, "plan_width": 3065},
    assumptions=(
        "floor-to-floor 3150 derived: 18 risers x 175 (9 per flight, 8 treads x 225 = 1800 stated)",
        "waist, landing, floor and ground slab thickness 150 mm: none legible on the reference",
        "riser finish 25 mm: only '25 mm terrazzo' stated",
        "cover 25 mm, plain bars, slab bearing = wall thickness (as DRG 1)",
        "well gap 215 read from the first-floor plan chain 215-1200-215-1200-215",
    ),
    unresolved=(
        "printed overall width 3065 vs chain sum 3045 (20 mm); template uses the chain",
        "'175 / 75' dimensions at the landing and '960' at the upper floor: purpose unreadable, not used",
        "handwritten notes on the photo (landing / edge painting) not transcribed with confidence",
    ),
)

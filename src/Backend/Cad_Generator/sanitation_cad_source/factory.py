"""Single entry point: make(kind, **params) -> unit with .build().

Unsupported kinds raise Unsupported with the reason rather than drawing a
guess.  Supported kinds are listed in KINDS."""
from units.digester import FixedDomeDigester, RingBeam, Unsupported
from units.box import RCBox, Pipe, Opening, Partition, Port, BoxReinf, BarSpec
from units.soakpit import SoakPit, SlabReinf
from units.others import LeachTrench, FloatingDrumDigester, TubularBagDigester
from units import presets

KINDS = {
    "inspection_chamber": lambda **k: presets.reference_2306_304(**k),
    "box": lambda **k: RCBox(**k),
    "septic_tank_two_chamber": lambda **k: presets.septic_tank_two_chamber(**k)[0],
    "anaerobic_baffled_reactor": lambda **k: presets.anaerobic_baffled_reactor(**k),
    "soak_pit": lambda **k: SoakPit(**k),
    "vip_latrine_pit": lambda **k: SoakPit(**{**dict(has_inlet=False, opening_kind="squat", opening_w=300.0,
                                                    opening_dia=450.0, vent_dia=110.0, vent_x=450.0, surround_t=0.0,
                                                    base_gravel=0.0), **k}),
    "leach_trench": lambda **k: LeachTrench(**k),
    "biodigester_fixed_dome": lambda **k: FixedDomeDigester(**k),
    "biodigester_deenbandhu": lambda **k: FixedDomeDigester(**{**dict(kind="deenbandhu", h_cyl=600.0, rise_floor=450.0,
                                                                        inlet_level_above_base=100.0, inlet_slope_deg=20.0,
                                                                        chamber_floor_above_base=200.0), **k}),
    "biodigester_floating_drum": lambda **k: FloatingDrumDigester(**k),
    "biodigester_tubular_bag": lambda **k: TubularBagDigester(**k),
}

UNSUPPORTED = {
    "imhoff_tank": "sloping-bottom sludge compartment and slot geometry not templated",
    "anaerobic_filter": "media zone and false floor not templated (use box + manual detailing)",
    "grease_trap": "not templated (a hanging-baffle RCBox is the nearest supported shape)",
    "evapotranspiration_bed": "not templated",
    "twin_pit_latrine": "generate two vip_latrine_pit sheets; the pit-switching junction box is not templated",
    "ecosan_latrine": "not templated",
    "biodigester_prefabricated": "manufacturer units: no generic geometry",
    "circular_septic_tank": "circular tank with baffles not templated",
}


def make(kind, **params):
    if kind in UNSUPPORTED:
        raise Unsupported(f"'{kind}' unsupported: {UNSUPPORTED[kind]}")
    if kind not in KINDS:
        raise Unsupported(f"unknown kind '{kind}'. supported: {', '.join(sorted(KINDS))}")
    return KINDS[kind](**params)

"""Sizing helpers.  EVERY number here is a DEFAULT / rule of thumb that is NOT
verified against a standard in this workspace.  Pass real values to override."""
import math


def septic_sizing(users, liters_per_head=None, desludge_years=2, capacity_m3=None,
                  width=None, liquid_depth=None, ratio12=2.0 / 3.0, len_to_width_min=2.0):
    """Two-compartment tank: volume V = max(2.0 m3 minimum, users*q*1.0 day + sludge).
    DEFAULTS (UNVERIFIED): q = 120 L/head/day if not given; sludge 40 L/head/yr;
    retention 24 h; 2.0 m3 minimum clear volume; liquid depth 1.2-1.8 m."""
    q = liters_per_head or 120.0
    sludge = 40.0 * desludge_years * users / 1000.0
    liquid = users * q / 1000.0
    V = capacity_m3 if capacity_m3 else max(2.0, liquid + sludge)
    depth = liquid_depth or (1.5 if V < 6 else 1.8)
    area = V / (depth / 1.0) * 1.0   # m2
    w = width or max(0.9, math.sqrt(area / (len_to_width_min * 1.0)))
    L = area / w
    L1 = L * (1 - ratio12) if False else L * (2.0 / 3.0)
    L2 = L - L1
    L2 = max(L2, 1.0)           # DEFAULT: second compartment >= 1.0 m clear (UNVERIFIED)
    r = lambda v: math.ceil(v * 1000 / 50.0) * 50.0
    return dict(volume_m3=V, width=r(w), len1=r(L1), len2=r(L2), liquid_depth=depth * 1000.0,
                basis=f"q={q:.0f} L/hd/d, 24 h retention + {desludge_years} yr sludge @40 L/hd/yr, min 2.0 m3; "
                      f"first compartment 2/3 of length; override with capacity_m3",
                sludge_m3=sludge)


def soakpit_sizing(flow_l_per_day, infiltration_l_per_m2_per_day, depth_m=None, dia_m=None,
                   include_base=False):
    """Soak pit infiltration area A = Q / rate.  `infiltration_l_per_m2_per_day` is a
    REQUIRED INPUT (from the site percolation test); no default is assumed.
    Give either depth_m or dia_m; the other is solved from the side-wall area
    (base ignored unless include_base)."""
    if infiltration_l_per_m2_per_day <= 0 or flow_l_per_day <= 0:
        raise ValueError("flow and infiltration rate must be > 0")
    A = flow_l_per_day / infiltration_l_per_m2_per_day
    if depth_m and not dia_m:
        D = (A / (math.pi * depth_m)) if not include_base else _solve_dia(A, depth_m)
        return dict(area_m2=A, dia_m=D, depth_m=depth_m)
    if dia_m and not depth_m:
        base = math.pi * dia_m ** 2 / 4 if include_base else 0.0
        H = max(A - base, 0.0) / (math.pi * dia_m)
        return dict(area_m2=A, dia_m=dia_m, depth_m=H)
    raise ValueError("give exactly one of depth_m or dia_m")


def _solve_dia(A, H):
    # pi*D*H + pi*D^2/4 = A
    a, b, c = math.pi / 4, math.pi * H, -A
    return (-b + math.sqrt(b * b - 4 * a * c)) / (2 * a)


def digester_volume(feed_kg_per_day, retention_days, solids_fraction_dilution=1.0,
                    density_kg_per_m3=1000.0, gas_holder_fraction=None):
    """Digester liquid volume V = daily slurry feed * retention.  All inputs required
    except density (water ~1000 kg/m3, ASSUMED for dilute slurry).  The gas holder
    fraction is a DESIGN INPUT; none is assumed."""
    slurry_m3 = feed_kg_per_day * solids_fraction_dilution / density_kg_per_m3
    V = slurry_m3 * retention_days
    out = dict(slurry_m3_per_day=slurry_m3, liquid_volume_m3=V)
    if gas_holder_fraction is not None:
        out["gas_holder_m3"] = V * gas_holder_fraction
    return out


def leach_trench_length(flow_l_per_day, infiltration_l_per_m2_per_day, trench_w_m, sidewall_depth_m=0.0):
    """Total trench length L = Q / (rate * effective width).  Rate is a REQUIRED site input.
    Effective width = trench base width + 2 * sidewall gravel depth (set 0 to credit the base only)."""
    if min(flow_l_per_day, infiltration_l_per_m2_per_day, trench_w_m) <= 0:
        raise ValueError("flow, rate and width must be > 0")
    return flow_l_per_day / (infiltration_l_per_m2_per_day * (trench_w_m + 2 * sidewall_depth_m))

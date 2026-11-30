import sys
from units.digester import FixedDomeDigester, RingBeam
from kernel.render import render_png
kind = sys.argv[1] if len(sys.argv) > 1 else "chinese"
if kind == "chinese":
    dg = FixedDomeDigester(name="FIXED DOME BIODIGESTER (CHINESE)", reinf=RingBeam())
else:
    dg = FixedDomeDigester(name="DEENBANDHU BIODIGESTER", kind="deenbandhu", h_cyl=600, dia=2400, rise_dome=600, rise_floor=450, inlet_level_above_base=100, inlet_slope_deg=20, chamber_floor_above_base=200, reinf=RingBeam())
d = dg.build()
n = f"out/dig_{kind}"
d.save(n + ".dxf"); render_png(n + ".dxf", n + ".png")
print(d.audit_text()[-2200:])

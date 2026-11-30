from units.others import LeachTrench, FloatingDrumDigester, TubularBagDigester
from kernel.render import render_png
for nm, u in (("leach", LeachTrench()), ("floating", FloatingDrumDigester()), ("tubular", TubularBagDigester())):
    d = u.build()
    d.save(f"out/{nm}.dxf"); render_png(f"out/{nm}.dxf", f"out/{nm}.png")
    print("==", nm); print(d.audit_text().split("ISSUES")[-1])

import sys
from units.presets import reference_2306_304
from kernel.render import render_png
rf = len(sys.argv) > 1 and sys.argv[1] == "r"
ch = reference_2306_304(rf)
d = ch.build()
n = "out/chamber_ref_reinf" if rf else "out/chamber_ref"
d.save(n + ".dxf"); render_png(n + ".dxf", n + ".png")
print(d.audit_text())

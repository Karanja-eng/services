from units.presets import anaerobic_baffled_reactor
from kernel.render import render_png
ch = anaerobic_baffled_reactor(4)
d = ch.build()
d.save("out/abr.dxf"); render_png("out/abr.dxf","out/abr.png")
print(d.audit_text()[-1500:])

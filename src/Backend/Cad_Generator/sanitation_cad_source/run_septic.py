from units.presets import septic_tank_two_chamber
from kernel.render import render_png
ch, sz = septic_tank_two_chamber(20)
print(sz)
d = ch.build()
d.save("out/septic_2c.dxf"); render_png("out/septic_2c.dxf","out/septic_2c.png")
print(d.audit_text()[-2500:])

import sys
from units.soakpit import SoakPit, SlabReinf
from units.sizing import soakpit_sizing
from kernel.render import render_png
sz = soakpit_sizing(1200, 80, depth_m=3.0)      
print(sz)
dia = round(sz["dia_m"]*1000/50)*50
pit = SoakPit(name="SOAK PIT (LINED)", mode="lined", dia_int=dia, depth=3000, reinf=SlabReinf(),
              water_table_depth=6000)
d = pit.build()
d.save("out/soak_lined.dxf"); render_png("out/soak_lined.dxf","out/soak_lined.png")
print(d.audit_text()[-1800:])

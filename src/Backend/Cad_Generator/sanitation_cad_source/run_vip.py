from units.soakpit import SoakPit, SlabReinf
from kernel.render import render_png
pit = SoakPit(name="VIP LATRINE PIT", mode="lined", dia_int=1400, depth=2500, lining_t=215, honeycomb=True,
              slab_t=150, opening_kind="squat", opening_dia=450, opening_w=300, vent_dia=110, vent_x=450, vent_h=2000,
              has_inlet=False, surround_t=0, base_gravel=0, reinf=SlabReinf())
d = pit.build()
d.save("out/vip.dxf"); render_png("out/vip.dxf","out/vip.png")
print(d.audit_text().split("ISSUES")[-1])

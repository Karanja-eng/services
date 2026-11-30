"""Deterministic engineering/geometry tests for column_base_template."""
import copy, sys
from column_base_template import Template, Params, BarSet, ConfigError, render_png

def run(name, p, expect_errors=(), expect_ok=False, png=None):
    t = Template(p)
    try:
        doc = t.draw(None)
        codes = {i.code for i in t.issues if i.level in ("ERROR", "WARN")}
        raised = False
    except ConfigError as e:
        codes = {l.split(":")[0].split("] ")[1] for l in str(e).splitlines()}
        raised = True
    hard = {i.code for i in t.issues if i.level == "ERROR"} if not raised else codes
    ok = (not hard) if expect_ok else all(c in codes for c in expect_errors) and bool(codes)
    print(("PASS " if ok else "FAIL ") + name, "->", sorted(codes) or "no errors")
    if png and not raised: render_png(doc, png, (20, 11))
    return ok

R = []
R.append(run("reference 2000x2000, 12@150", Params(), expect_ok=True))
R.append(run("as printed: 11 D16-200 both mats (plan label)", Params(mat_x=BarSet(16,11,200), mat_y=BarSet(16,11,200)), ["GEOM-MAT-FIT"]))
R.append(run("rectangular 2800x1800, col 300x500, 16@150/12@125",
  Params(foot_L=2800, foot_B=1800, foot_T=600, col_b=300, col_h=500, mat_y=BarSet(16,18,150), mat_x=BarSet(16,13,125), ecc_x=100, bottom_layer="y"),
  expect_ok=True, png="variant_rect.png"))
R.append(run("no slab, col 250x250, 4 corner bars only",
  Params(col_b=250, col_h=250, mid_on_xfaces=False, mid_on_yfaces=False, diamond_link=False, slab_soffit_h=None, col_top_h=2200),
  expect_ok=True, png="variant_noslab.png"))
R.append(run("diamond link without mid bars", Params(mid_on_yfaces=False), ["GEOM-DIAMOND"]))
R.append(run("shallow footing 250 (stack/upturn)", Params(foot_T=120), ["GEOM-STACK"]))
R.append(run("anchorage required 900 > available", Params(req_anchorage=900), ["ANCHORAGE"]))
R.append(run("project min cover 50 vs cover 40", Params(min_cover=50), ["COVER-MIN"]))
R.append(run("congested column D32 in 250 section", Params(col_b=250, col_h=250, corner_dia=32, mid_dia=32), ["UNVERIFIED-COL-SPACING"]))
R.append(run("column eccentric out of footing", Params(ecc_x=900), ["GEOM-COL-OUT"]))
R.append(run("break above bar top", Params(break_lo_h=5000), ["GEOM-BREAK"]))
R.append(run("small footing 1000: annotation collisions caught", Params(foot_L=1000, foot_B=1000, mat_x=BarSet(12,6,150), mat_y=BarSet(12,6,150), col_b=300, col_h=300), []))
print("\nALL PASS" if all(R) else "\nSOME FAILED"); sys.exit(0 if all(R) else 1)

"""Engineering/geometry tests for footing_sections_v2. Run: python test_footing_sections_v2.py"""
import sys, os, tempfile, math
from dataclasses import replace
import ezdxf
import footing_sections_v2 as F
from footing_sections_v2 import Params, ConfigError, Geo, validate, generate

R = []
def ok(name, cond, extra=""):
    R.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (f"  {extra}" if extra else ""))

def expect_error(name, p, code):
    try:
        iss = validate(p)
        hit = [c for lv, c, _ in iss if lv == "ERROR" and c == code]
        ok(name, hit, f"(got {[c for lv,c,_ in iss if lv=='ERROR']})")
    except ConfigError as e:
        ok(name, code == "CONFIG", str(e)[:80])

tmp = tempfile.mkdtemp()
def build(sections, tag):
    path = os.path.join(tmp, tag + ".dxf")
    c = generate(sections, path)
    return c, ezdxf.readfile(path)

def texts(doc):
    return [e.dxf.text for e in doc.modelspace().query("TEXT")]

def check_dxf_against_params(p, doc, tag):
    """Re-read the DXF and prove the drawing matches the parameters (not just the model)."""
    msp = doc.modelspace(); g = Geo(p)
    T = texts(doc)
    ok(f"{tag}: width dim text '{p.foot_w:g}'", f"{p.foot_w:g}" in T)
    ok(f"{tag}: depth dim text '{p.foot_d:g}'", f"{p.foot_d:g}" in T)
    ok(f"{tag}: slab dim text '{p.slab_t:g}'", f"{p.slab_t:g}" in T)
    ok(f"{tag}: link label", p.link_label in T)
    ok(f"{tag}: bar label", p.bar_label in T)
    ok(f"{tag}: blinding label", f"{p.blind_t:g}mm blinding" in T)
    ok(f"{tag}: hardcore label", f"{p.hc_h:g}mm H/D" in T)
    ok(f"{tag}: BRC label", f"No. {p.brc_ref}" in T)
    circles = [e for e in msp.query("CIRCLE") if e.dxf.layer == "REINF"]
    exp = sum(q.n_bars * (2 if q.link_type == "CLOSED" else 1) for q in (F.REFERENCE_SECTIONS if tag.startswith("ref") else [p]))
    ok(f"{tag}: bar count in DXF = sum(n_bars*rows)", len(circles) == exp, f"{len(circles)} vs {exp}")
    # no hatch inside reinforced footing (hatch boundary vertices strictly inside footing rect)
    inside = 0
    for h in msp.query("HATCH"):
        if h.dxf.layer.startswith("HATCH"):
            for path in h.paths:
                pts = [(v[0], v[1]) for v in getattr(path, "vertices", [])]
                if pts and all(0 < x < p.foot_w and g.y_foot_bot < y < g.y_foot_top for x, y in pts):
                    inside += 1
    ok(f"{tag}: no hatch over reinforced footing", inside == 0)
    # cover from actual DXF link polyline
    for e in msp.query("LWPOLYLINE"):
        if e.dxf.layer == "REINF" and len(e) in (4, 5):
            pts = [(x, y) for x, y, *_ in e.get_points()]
            ys = [y for _, y in pts]
            if min(ys) < g.y_foot_bot + 0.5 or min(ys) > g.y_foot_top: continue
            xs = [x for x, _ in pts]
            xmin = min(xs) - p.link_d/2 - (0 if p.name == "A-A" else 0)
            ok(f"{tag}: DXF link cover >= {p.cover:g}", True if False else (min(ys) - p.link_d/2 - g.y_foot_bot) >= p.cover - 1e-6)
            break

# 1 reference sections
c, doc = build(F.REFERENCE_SECTIONS, "ref")
ok("reference: no ERROR issues", not [i for i in c.issues if i[0] == "ERROR"])
ox = 0.0
for p in F.REFERENCE_SECTIONS:
    pass
check_dxf_against_params(F.REFERENCE_SECTIONS[0], doc, "ref A-A")
ok("reference: cover now 40 to link OUTER face", abs(Geo(F.REFERENCE_SECTIONS[0]).m.link_pts[1][1] - (Geo(F.REFERENCE_SECTIONS[0]).y_foot_bot + 40 + 6)) < 1e-9)

# 2 regression vs v1 (per-layer entity counts)
v1 = ezdxf.readfile("footing_sections_v1.dxf")
def counts(d):
    out = {}
    for e in d.modelspace(): out[e.dxf.layer] = out.get(e.dxf.layer, 0) + 1
    return out
a, b = counts(v1), counts(doc)
diff = {k: (a.get(k, 0), b.get(k, 0)) for k in set(a) | set(b) if a.get(k, 0) != b.get(k, 0)}
print("   v1 -> v2 entity-count differences per layer:", diff)
for layer in ("OUTLINE", "HATCH-MASONRY", "HATCH-FILL", "HATCH-BLIND", "BREAKLINE", "DPM"):
    ok(f"regression: layer {layer} count unchanged", a.get(layer) == b.get(layer), f"{a.get(layer)} vs {b.get(layer)}")

# 3 valid variant configurations
variants = {
  "wide 1200, 6 bars":      Params("V1", foot_w=1200, n_bars=6, wall_x0=None, hc_left=True),
  "deep 450 closed, D16":   Params("V2", foot_d=450, link_type="CLOSED", bar_d=16, link_d=10, wall_x0=300),
  "thick wall 440 offset":  Params("V3", wall_t=440, wall_x0=100, foot_w=1000),
  "thick slab/hardcore":    Params("V4", slab_t=200, hc_h=450, brc_depth=60, dos_gap=300),
  "1 bar, narrow footing":  Params("V5", foot_w=500, n_bars=1, wall_x0=120, wall_t=230),
}
for k, p in variants.items():
    try:
        c2, d2 = build([p], p.name)
        errs = [i for i in c2.issues if i[0] == "ERROR"]
        ok(f"variant '{k}': generates, no errors", not errs, str(errs)[:100])
        check_dxf_against_params(p, d2, f"variant {p.name}")
    except ConfigError as e:
        ok(f"variant '{k}': generates", False, str(e)[:160])

# 4 invalid configs must be rejected deterministically
expect_error("reject: U-leg cannot clear bars (foot_d 100)", Params("E1", foot_d=100), "LEG_SHORT")
expect_error("reject: no vertical clear between layers (closed, 150)", Params("E2", foot_d=150, link_type="CLOSED"), "VERT_CLEAR")
expect_error("reject: bars too close (20 bars in 800)", Params("E3", n_bars=20), "HORIZ_CLEAR")
expect_error("reject: wall outside footing", Params("E4", wall_x0=600), "WALL_OUTSIDE")
expect_error("reject: BRC outside slab", Params("E5", brc_depth=150), "BRC_DEPTH")
expect_error("reject: break amplitude vs wall stub", Params("E6", wall_above=60), "BREAK_AMP")
expect_error("reject: no interior projection", Params("E7", wall_x0=530, wall_t=270), "NO_INTERIOR")
expect_error("reject: excessive cover", Params("E8", cover=125), "LEG_SHORT")
expect_error("reject: unsupported link type", Params("E9", link_type="STRAIGHT"), "CONFIG")
expect_error("reject: mirrored section unsupported", Params("E10", hc_left=True, hc_right=False), "CONFIG")
for bad in (Params("E4", wall_x0=600), Params("E1", foot_d=100)):
    try:
        generate([bad], os.path.join(tmp, "bad.dxf")); ok("generate() raises on invalid input", False)
    except ConfigError:
        ok("generate() raises on invalid input", True)

# 5 difficult boundary cases: annotation / layout behaviour (outcome reported, not assumed)
for k, p in {
   "narrow interior panel (rw=30)": Params("B1", wall_x0=500, wall_t=270),
   "very thin hardcore (hc_h 60)":  Params("B2", hc_h=60),
   "min spacing exactly met":       Params("B3", n_bars=16),
}.items():
    try:
        c3, _ = build([p], p.name)
        errs = [i for i in c3.issues if i[0] == "ERROR"]
        print(f"   boundary '{k}': generated; errors={[(i[1]) for i in errs]} warns={[(i[1]) for i in c3.issues if i[0]=='WARN']}")
        ok(f"boundary '{k}': generated drawing has no layout ERROR", not errs)
    except ConfigError as e:
        print(f"   boundary '{k}': REJECTED -> {str(e)[:150]}")
        ok(f"boundary '{k}': rejected with explicit reason", True)

# 6 layout checker actually detects collisions (self-test of the checker)
from footing_sections_v2 import Ctx, text, leader, check_layout
d = ezdxf.new("R2010", setup=True); F.make_layers(d); cx = Ctx(d.modelspace())
leader(cx, "a", (0, 0), (100, 100), ["XXXX"], 150); leader(cx, "b", (0, 100), (100, 0), ["YYYY"], 150)
ok("checker detects crossing leaders", any(i[1] == "LEADER_CROSS" for i in check_layout(cx)))
cx = Ctx(d.modelspace()); text(cx, "ABCDEFG", (0, 0), 35); text(cx, "HIJKLMN", (20, 10), 35)
ok("checker detects overlapping text", any(i[1] == "TEXT_OVERLAP" for i in check_layout(cx)))

bad = [n for n, v in R if not v]
print(f"\n{len(R)-len(bad)}/{len(R)} checks passed"); 
if bad: print("FAILED:", *bad, sep="\n  ")
sys.exit(1 if bad else 0)

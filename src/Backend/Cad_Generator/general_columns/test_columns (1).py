"""Boundary / negative tests for gen_columns_dxf. Each case reloads the module."""
import importlib, io, contextlib
import gen_columns_dxf as g0

def run(label, patch=None, cols=None, expect=None):
    g = importlib.reload(g0)
    for k, v in (patch or {}).items():
        setattr(g, k, v)
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            doc, errs = g.build(cols(g) if cols else None, out="/tmp/work/_test.dxf")
        warns = [m for l, m in g.CHECKS if l == "WARN" and "14 Y8" not in m]
        res = f"errors={len(errs)} warns={len(warns)}"
        detail = (errs[:2] + warns[:1])
    except Exception as e:
        res, detail = "EXCEPTION", [repr(e)]
    ok = "OK " if expect is None or (expect == "pass" and res.startswith("errors=0")) or \
         (expect == "fail" and (res == "EXCEPTION" or not res.startswith("errors=0"))) or \
         (expect == "warn" and "warns=0" not in res) else "BAD"
    print(f"[{ok}] {label:<46} {res}")
    for d in detail:
        print("        ", d)

def sq(W, D, layout, diamond):
    def f(g):
        st = [g.storey(W, D, layout, "x", diamond, str(W), str(D)) for _ in range(g.N_STOREYS)]
        return [dict(name="T", title="T", xe=2600, storeys=st)]
    return f

run("baseline C1/C2", expect="pass")
run("cover 10 < bar dia", {"COVER": 10}, expect="warn")
run("lap 60D exceeds drawn segment", {"LAP_F": 60}, expect="fail")
run("former 6D (bigger bend radius)", {"LINK_FORMER_F": 6}, expect="pass")
run("200x400 6D16 (as C1)", cols=sq(200, 400, "6", False), expect="pass")
run("300x500 8D16 + diamond (non-square)", cols=sq(300, 500, "8", True), expect="fail")
run("150x400 6D16 (valid, narrow)", cols=sq(150, 400, "6", False), expect="pass")
run("120x400 6D16 (bar spacing too small)", cols=sq(120, 400, "6", False), expect="warn")
run("250x250 8D16 + diamond (tail meets tie)", cols=sq(250, 250, "8", True), expect="fail")
run("300x300 4+4 D20 + diamond (tail meets tie)", cols=sq(300, 300, "4+4", True), expect="fail")
run("360x360 8D16 + diamond (clears)", cols=sq(360, 360, "8", True), expect="pass")
run("200x200 4+4 D20 + diamond (congested)", cols=sq(200, 200, "4+4", True), expect="fail")
run("180x180 8D16 + diamond (congested)", cols=sq(180, 180, "8", True), expect="fail")

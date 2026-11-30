"""Run the generator under varied inputs, each in a fresh interpreter; report check results."""
import subprocess, sys, json, textwrap
CASES = {
 "default":               {},
 "10 risers, 3.0m floor": dict(N_RISERS=10, FLIGHT_RUN=2475.0, H_FLOOR=3000.0, FLOOR_W=1200.0),
 "waist 175":             dict(WAIST=175.0, FLOOR_W=1200.0),
 "2 storeys":             dict(N_STOREYS=2),
 "cover 40":              dict(COVER=40.0),
 "wide landing 1500":     dict(LANDING_RUN=1500.0),
 "EXPECT FAIL waist 100": dict(WAIST=100.0),
 "EXPECT FAIL cover 60":  dict(COVER=60.0),
 "EXPECT FAIL floor 600": dict(FLOOR_W=600.0),
}
RUN = textwrap.dedent('''
    import importlib.util, json, sys, io, contextlib
    spec = importlib.util.spec_from_file_location("sd", "stair_dxf.py")
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    kw = json.loads(sys.argv[1]); name = sys.argv[2]
    m.configure(OUT_DXF="/tmp/_t.dxf", **kw)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        res = m.main()
    cfg = m.check_config()
    print(json.dumps({"config": cfg, "bars": [str(b) for b in res["bars"]], "labels": [str(b) for b in res["labels"]],
                      "riser": round(m.RISE,1), "tread": round(m.TREAD,1)}))
''')
for name, kw in CASES.items():
    p = subprocess.run([sys.executable, "-c", RUN, json.dumps(kw), name], capture_output=True, text=True)
    if p.returncode:
        print(f"{name:26s} CRASH: {p.stderr.strip().splitlines()[-1]}"); continue
    r = json.loads(p.stdout.strip().splitlines()[-1])
    status = "PASS" if not (r["config"] or r["bars"] or r["labels"]) else "ISSUES"
    print(f"{name:26s} R={r['riser']} G={r['tread']}  {status}  config={len(r['config'])} bars={len(r['bars'])} labels={len(r['labels'])}")
    for x in (r["config"] + r["bars"] + r["labels"])[:3]: print("      -", x)

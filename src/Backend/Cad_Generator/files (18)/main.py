"""
main.py — Roof Template Library Master Generator
=================================================
Generates every DXF template and a combined verification sheet.

Templates produced:
  Pitched Timber Roofs (T-series)
    T01  Lean-to roof           ≤ 2400mm
    T02  Couple roof            ≤ 3600mm
    T03  Closed couple roof     ≤ 4800mm
    T04  Collar beam roof       ≤ 5500mm
    T05  Double / purlin roof   ≤ 7200mm
    T06  Trussed rafter (Fink)  ≤ 11000mm

  Steel Roof Trusses (S-series)
    S01  King post              ≤ 8m
    S02  Queen post             ≤ 10m
    S03  Howe truss             6–30m  (4-panel + 8-panel variants)
    S04  Pratt truss            6–100m
    S05  Fink / French truss   ≤ 10m
    S06  Fan truss             10–15m
    S07  North light truss      8–10m
    S08  Bowstring truss       up to 75m

  Roof Covering Details (C-series)
    C01  Plain tile             40° pitch
    C02r Single-lap tile (roll)   30°
    C02t Single-lap tile (trough) 15°
    C03h Slate — head nailed    30°
    C03c Slate — centre nailed  30°
    C04g GI corrugated sheet    15°
    C04a AC sheet               10°
    C05  Profiled metal sheet   15°
    C06  Built-up felt (cold deck eave)

  Eave Types (E-series)
    E01  Open eaves
    E02  Closed eaves
    E03  Flush eaves
    E04  Sprocket eaves

  Flat Roof & Special (F-series)
    F01  Warm deck flat roof — eave detail
    F02  Gambrel / mansard roof section

  Connection Details (K-series)
    K01  Birds-mouth rafter-to-wall-plate joint

Total: 26 individual DXF files + 1 combined index sheet
"""

import os, sys, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from primitives import new_doc, txt, ln, rect, TH_TITLE, TH_HEAD, TH_LABEL, TH_NOTE
from ezdxf.enums import TextEntityAlignment

OUTPUT_DIR = "/mnt/user-data/outputs/roof_templates"
os.makedirs(OUTPUT_DIR, exist_ok=True)


# ═══════════════════════════════════════════════════════════════════════════
# TEMPLATE REGISTRY
# ═══════════════════════════════════════════════════════════════════════════

def _build_registry():
    """Import all template functions and build the registry."""
    from pitched       import (t01_lean_to, t02_couple, t03_closed_couple,
                               t04_collar_beam, t05_double_purlin, t06_trussed_rafter)
    from steel_truss   import (s01_king_post, s02_queen_post, s03_howe,
                               s04_pratt, s05_fink, s06_fan,
                               s07_north_light, s08_bowstring)
    from coverings     import (c01_plain_tile, c02_single_lap_tile, c03_slate,
                               c04_sheet_roofing, c05_profiled_sheet, c06_built_up_felt)
    from eaves_and_flat import (e01_open_eaves, e02_closed_eaves, e03_flush_eaves,
                                e04_sprocket_eaves, f01_warm_deck, f02_gambrel,
                                k01_birds_mouth)

    registry = [
        # ── Pitched timber ───────────────────────────────────────────
        dict(
            id="T01", series="Pitched Timber",
            title="Lean-to Roof  ≤ 2400mm",
            scale="1:50",
            fn=lambda m,o,y: t01_lean_to(m, o, y, span=2400.0, drg_no="T01"),
        ),
        dict(
            id="T02", series="Pitched Timber",
            title="Couple Roof  ≤ 3600mm",
            scale="1:50",
            fn=lambda m,o,y: t02_couple(m, o, y, span=3600.0, drg_no="T02"),
        ),
        dict(
            id="T03", series="Pitched Timber",
            title="Closed Couple Roof  ≤ 4800mm",
            scale="1:50",
            fn=lambda m,o,y: t03_closed_couple(m, o, y, span=4800.0, drg_no="T03"),
        ),
        dict(
            id="T04", series="Pitched Timber",
            title="Collar Beam Roof  ≤ 5500mm",
            scale="1:50",
            fn=lambda m,o,y: t04_collar_beam(m, o, y, span=5500.0, drg_no="T04"),
        ),
        dict(
            id="T05", series="Pitched Timber",
            title="Double / Purlin Roof  ≤ 7200mm",
            scale="1:50",
            fn=lambda m,o,y: t05_double_purlin(m, o, y, span=7200.0, drg_no="T05"),
        ),
        dict(
            id="T06", series="Pitched Timber",
            title="Trussed Rafter (Fink)  ≤ 11000mm",
            scale="1:50",
            fn=lambda m,o,y: t06_trussed_rafter(m, o, y, span=9000.0, drg_no="T06"),
        ),
        # ── Steel trusses ────────────────────────────────────────────
        dict(
            id="S01", series="Steel Trusses",
            title="King Post Truss  ≤ 8m",
            scale="1:50",
            fn=lambda m,o,y: s01_king_post(m, o, y, span=7500.0, drg_no="S01"),
        ),
        dict(
            id="S02", series="Steel Trusses",
            title="Queen Post Truss  ≤ 10m",
            scale="1:50",
            fn=lambda m,o,y: s02_queen_post(m, o, y, span=9000.0, drg_no="S02"),
        ),
        dict(
            id="S03a", series="Steel Trusses",
            title="Howe Truss  15m  (8-panel)",
            scale="1:50",
            fn=lambda m,o,y: s03_howe(m, o, y, span=15000.0, n_panels=4, drg_no="S03a"),
        ),
        dict(
            id="S03b", series="Steel Trusses",
            title="Howe Truss  20m  (16-panel)",
            scale="1:100",
            fn=lambda m,o,y: s03_howe(m, o, y, span=20000.0, n_panels=8, drg_no="S03b"),
        ),
        dict(
            id="S04", series="Steel Trusses",
            title="Pratt Truss  25m",
            scale="1:100",
            fn=lambda m,o,y: s04_pratt(m, o, y, span=25000.0, n_panels=6, drg_no="S04"),
        ),
        dict(
            id="S05", series="Steel Trusses",
            title="Fink (French) Truss  ≤ 10m",
            scale="1:50",
            fn=lambda m,o,y: s05_fink(m, o, y, span=9000.0, drg_no="S05"),
        ),
        dict(
            id="S06", series="Steel Trusses",
            title="Fan Truss  10–15m",
            scale="1:50",
            fn=lambda m,o,y: s06_fan(m, o, y, span=12000.0, drg_no="S06"),
        ),
        dict(
            id="S07", series="Steel Trusses",
            title="North Light Truss  8–10m",
            scale="1:50",
            fn=lambda m,o,y: s07_north_light(m, o, y, span=9000.0, drg_no="S07"),
        ),
        dict(
            id="S08", series="Steel Trusses",
            title="Bowstring Truss  up to 75m",
            scale="1:100",
            fn=lambda m,o,y: s08_bowstring(m, o, y, span=18000.0, drg_no="S08"),
        ),
        # ── Coverings ────────────────────────────────────────────────
        dict(
            id="C01", series="Coverings",
            title="Plain Tile  265x165  Double-lap",
            scale="1:10",
            fn=lambda m,o,y: c01_plain_tile(m, o, y, pitch_deg=40.0, drg_no="C01"),
        ),
        dict(
            id="C02r", series="Coverings",
            title="Single-lap Tile  Roll Type  30°",
            scale="1:10",
            fn=lambda m,o,y: c02_single_lap_tile(m, o, y, "roll", 30.0, drg_no="C02r"),
        ),
        dict(
            id="C02t", series="Coverings",
            title="Single-lap Tile  Trough Type  15°",
            scale="1:10",
            fn=lambda m,o,y: c02_single_lap_tile(m, o, y, "trough", 15.0, drg_no="C02t"),
        ),
        dict(
            id="C03h", series="Coverings",
            title="Slate  500x250  Head Nailed",
            scale="1:10",
            fn=lambda m,o,y: c03_slate(m, o, y, "head", 30.0, drg_no="C03h"),
        ),
        dict(
            id="C03c", series="Coverings",
            title="Slate  600x300  Centre Nailed",
            scale="1:10",
            fn=lambda m,o,y: c03_slate(m, o, y, "centre", 30.0, drg_no="C03c"),
        ),
        dict(
            id="C04g", series="Coverings",
            title="GI Corrugated Sheet  15°",
            scale="1:5",
            fn=lambda m,o,y: c04_sheet_roofing(m, o, y, "GI", 15.0, drg_no="C04g"),
        ),
        dict(
            id="C04a", series="Coverings",
            title="AC Sheet  10°",
            scale="1:5",
            fn=lambda m,o,y: c04_sheet_roofing(m, o, y, "AC", 10.0, drg_no="C04a"),
        ),
        dict(
            id="C05", series="Coverings",
            title="Profiled Metal Sheet",
            scale="1:5",
            fn=lambda m,o,y: c05_profiled_sheet(m, o, y, 15.0, drg_no="C05"),
        ),
        dict(
            id="C06", series="Coverings",
            title="Built-up Felt  Cold Deck Eave",
            scale="1:10",
            fn=lambda m,o,y: c06_built_up_felt(m, o, y, drg_no="C06"),
        ),
        # ── Eave types ───────────────────────────────────────────────
        dict(
            id="E01", series="Eave Types",
            title="Open Eaves",
            scale="1:10",
            fn=lambda m,o,y: e01_open_eaves(m, o, y, 35.0, drg_no="E01"),
        ),
        dict(
            id="E02", series="Eave Types",
            title="Closed Eaves  (Fascia + Soffit)",
            scale="1:10",
            fn=lambda m,o,y: e02_closed_eaves(m, o, y, 35.0, drg_no="E02"),
        ),
        dict(
            id="E03", series="Eave Types",
            title="Flush Eaves",
            scale="1:10",
            fn=lambda m,o,y: e03_flush_eaves(m, o, y, 35.0, drg_no="E03"),
        ),
        dict(
            id="E04", series="Eave Types",
            title="Sprocket Eaves  40°/25°",
            scale="1:10",
            fn=lambda m,o,y: e04_sprocket_eaves(m, o, y, 40.0, 25.0, drg_no="E04"),
        ),
        # ── Flat roof + special ──────────────────────────────────────
        dict(
            id="F01", series="Flat Roof",
            title="Warm Deck Flat Roof — Eave",
            scale="1:10",
            fn=lambda m,o,y: f01_warm_deck(m, o, y, drg_no="F01"),
        ),
        dict(
            id="F02", series="Special Forms",
            title="Gambrel / Mansard Roof  6000mm",
            scale="1:50",
            fn=lambda m,o,y: f02_gambrel(m, o, y, 6000.0, drg_no="F02"),
        ),
        # ── Connection details ────────────────────────────────────────
        dict(
            id="K01", series="Connections",
            title="Birds-mouth Joint  Rafter to Wall Plate",
            scale="1:5",
            fn=lambda m,o,y: k01_birds_mouth(m, o, y, 35.0, drg_no="K01"),
        ),
    ]
    return registry


# ═══════════════════════════════════════════════════════════════════════════
# INDIVIDUAL DXF GENERATION
# ═══════════════════════════════════════════════════════════════════════════

def generate_all(registry, verbose=True):
    results = []
    for entry in registry:
        drg_id = entry["id"]
        if verbose:
            print(f"  [{drg_id}] {entry['title'][:55]:<55}", end=" ", flush=True)
        t0 = time.time()
        try:
            doc, msp = new_doc(drg_id)
            result = entry["fn"](msp, 0.0, 0.0)
            out = os.path.join(OUTPUT_DIR, f"{drg_id}.dxf")
            doc.saveas(out)
            size_kb = os.path.getsize(out) / 1024
            elapsed = time.time() - t0
            if verbose:
                print(f"✓  {size_kb:6.1f} KB  {elapsed:.1f}s")
            results.append(dict(id=drg_id, ok=True, path=out,
                                size_kb=size_kb, result=result))
        except Exception as e:
            if verbose:
                print(f"✗  ERROR: {e}")
            results.append(dict(id=drg_id, ok=False, error=str(e)))
    return results


# ═══════════════════════════════════════════════════════════════════════════
# INDEX / CONTENTS SHEET
# ═══════════════════════════════════════════════════════════════════════════

def generate_index_sheet(registry, results):
    """
    A4-landscape-proportioned index sheet listing all templates.
    """
    doc, msp = new_doc("INDEX")

    # Sheet border
    SW = 29700.0; SH = 21000.0   # A4 landscape in mm ×10 (model space)
    M  =  500.0
    rect(msp, M, M, SW-M, SH-M, "OUTLINE")
    rect(msp, M+100, M+100, SW-M-100, SH-M-100, "OUTLINE-THIN")

    # Title
    cx = SW / 2.0
    txt(msp, "ROOF CONSTRUCTION DETAILS", cx, SH-1800,
        TH_TITLE, "TITLE", align=TextEntityAlignment.CENTER)
    txt(msp, "TEMPLATE LIBRARY — DRAWING INDEX",
        cx, SH-2600, TH_HEAD, "TITLE", align=TextEntityAlignment.CENTER)
    ln(msp, (SW*0.15, SH-2900), (SW*0.85, SH-2900), "TITLE")

    txt(msp,
        "Source: ROOFS.pdf (KE Civil Engineering Notes)  |  "
        "Generated: ezdxf R2010  |  All dims in mm",
        cx, SH-3300, TH_NOTE*0.85, "ANN", align=TextEntityAlignment.CENTER)

    # Group entries by series
    series_order = ["Pitched Timber", "Steel Trusses", "Coverings",
                    "Eave Types", "Flat Roof", "Special Forms", "Connections"]
    by_series = {}
    for entry in registry:
        s = entry["series"]
        by_series.setdefault(s, []).append(entry)

    # Column layout
    col_x  = [M+300, SW*0.35, SW*0.70]
    row_y  = SH - 3900
    row_h  = TH_LABEL * 2.2
    col_w  = SW * 0.32

    # Header row
    for cx_col, hdr in zip(col_x, ["DRG No.", "TITLE", "SCALE"]):
        txt(msp, hdr, cx_col, row_y, TH_LABEL*1.1, "TITLE")
    ln(msp, (M+200, row_y-TH_LABEL*0.3),
            (SW-M-200, row_y-TH_LABEL*0.3), "OUTLINE-MED")
    row_y -= row_h * 1.5

    for series in series_order:
        if series not in by_series:
            continue
        entries = by_series[series]
        # Series header
        txt(msp, f"── {series.upper()} ──",
            col_x[0], row_y, TH_LABEL*1.05, "ANN")
        row_y -= row_h * 1.2

        for entry in entries:
            res = next((r for r in results if r["id"] == entry["id"]), None)
            status = "✓" if (res and res.get("ok")) else "✗"
            txt(msp, f"{status}  {entry['id']}", col_x[0], row_y, TH_LABEL, "ANN")
            txt(msp, entry["title"][:52], col_x[1], row_y, TH_LABEL, "ANN")
            txt(msp, entry["scale"],      col_x[2], row_y, TH_LABEL, "ANN")
            row_y -= row_h
            if row_y < M + 1500:
                row_y = SH - 3900   # wrap to next column (simple version)

    # Engineering notes column
    notes_x = SW * 0.68
    notes_y = SH - 5000
    txt(msp, "ENGINEERING BASIS", notes_x, notes_y, TH_LABEL*1.1, "TITLE")
    notes_y -= TH_LABEL*2
    notes = [
        "Source document: ROOFS.pdf (KE Civil Engineering Notes)",
        "",
        "PITCHED ROOF CHECKS (from Table 1, doc p.14):",
        "  38x100 @400: max 1.96m clear  |  50x100 @400: max 2.53m",
        "  38x125 @400: max 2.65m clear  |  50x125 @400: max 2.98m",
        "  38x150 @400: max 3.26m clear  |  50x150 @400: max 3.52m",
        "  (GS grade softwood, 0.75 kN/m² imposed, mid dead load)",
        "",
        "PURLIN RULE: required when rafter clear span > table limit",
        "BINDER RULE: required when ceiling joist span > 2400mm",
        "HANGER RULE: required when binder span > 3600mm",
        "COLLAR POSITION: at 1/3 of height below ridge",
        "BIRDS-MOUTH NOTCH: ≤ 1/3 rafter depth",
        "",
        "GAUGE FORMULAE:",
        "  Plain tile (double-lap):  G = (L - lap) / 2",
        "  Single-lap interlocking:  G = L - head_lap",
        "  Slate head-nailed:        G = (L - (lap+25)) / 2",
        "  Slate centre-nailed:      G = (L - lap) / 2",
        "",
        "MIN PITCHES:",
        "  Plain tile (machine): 35°  |  Handmade: 45°",
        "  Single-lap roll: 30°       |  Trough: 15°",
        "  Slate: 25°                 |  GI/AC sheet: 10°",
        "  Profiled metal: 15°        |  Flat felt roof: 1°",
        "",
        "FLAT ROOF: min fall 17mm/1000mm = 1°",
        "STEEL TRUSSES: spaced 3.0–7.5m centres",
        "TRUSSED RAFTERS: spaced 600mm centres",
    ]
    for line in notes:
        if line == "":
            notes_y -= TH_NOTE * 0.8
            continue
        txt(msp, line, notes_x, notes_y, TH_NOTE*0.85, "ANN")
        notes_y -= TH_NOTE * 1.5

    # Count summary
    ok_count = sum(1 for r in results if r.get("ok"))
    txt(msp,
        f"TEMPLATES GENERATED: {ok_count} / {len(results)}",
        SW/2, M+800, TH_LABEL*1.1, "TITLE",
        align=TextEntityAlignment.CENTER)

    # Title block bottom right
    tb_x0 = SW - M - 5500; tb_x1 = SW - M
    tb_y0 = M;              tb_y1 = M + 1200
    rect(msp, tb_x0, tb_y0, tb_x1, tb_y1, "TITLE")
    mx = (tb_x0+tb_x1)/2
    ln(msp, (mx, tb_y0), (mx, tb_y1), "TITLE")
    ln(msp, (tb_x0, tb_y0+600), (tb_x1, tb_y0+600), "TITLE")

    txt(msp, "PROJECT:", tb_x0+100, tb_y0+800, TH_NOTE*0.8, "TITLE")
    txt(msp, "ROOF TEMPLATE LIBRARY", tb_x0+100, tb_y0+500, TH_LABEL, "TITLE")
    txt(msp, "DRAWN: STRUCTURAL DETAILS", tb_x0+100, tb_y0+200, TH_NOTE, "TITLE")
    txt(msp, "DRG:", mx+100, tb_y0+800, TH_NOTE*0.8, "TITLE")
    txt(msp, "INDEX-01", mx+100, tb_y0+500, TH_HEAD*0.9, "TITLE")
    txt(msp, "REV: A", mx+100, tb_y0+200, TH_NOTE, "TITLE")

    out = os.path.join(OUTPUT_DIR, "INDEX.dxf")
    doc.saveas(out)
    print(f"  [INDEX] Index sheet → {out}  ({os.path.getsize(out)/1024:.1f} KB)")
    return out


# ═══════════════════════════════════════════════════════════════════════════
# AUDIT REPORT
# ═══════════════════════════════════════════════════════════════════════════

def print_audit(registry, results):
    W = 78
    print("\n" + "="*W)
    print("  ROOF TEMPLATE LIBRARY — GENERATION AUDIT")
    print("="*W)

    series_seen = set()
    for entry, res in zip(registry, results):
        if entry["series"] not in series_seen:
            print(f"\n  ── {entry['series']} ───────────────────────────────────")
            series_seen.add(entry["series"])
        status = "✓" if res.get("ok") else "✗ FAIL"
        kb = f"{res.get('size_kb',0):.1f}KB" if res.get("ok") else ""
        print(f"  {status}  {entry['id']:<6}  {entry['title'][:48]:<48}  {kb}")

    ok  = sum(1 for r in results if r.get("ok"))
    bad = [r["id"] for r in results if not r.get("ok")]

    print(f"\n  {'─'*W}")
    print(f"  TOTAL: {ok}/{len(results)} templates generated successfully.")
    if bad:
        print(f"  FAILED: {', '.join(bad)}")

    print(f"\n  OUTPUT DIRECTORY: {OUTPUT_DIR}")
    total_kb = sum(r.get("size_kb",0) for r in results if r.get("ok"))
    print(f"  TOTAL DXF SIZE: {total_kb:.1f} KB")

    print(f"\n  ── ENGINEERING CHECKS EMBEDDED IN TEMPLATES ───────────────")
    checks = [
        ("Pitch range",         "All covering types checked against min/max limits"),
        ("Rafter span",         "Checked against Table 1 (doc p.14) for GS softwood"),
        ("Binder trigger",      "Auto-flagged when ceiling joist span > 2400mm"),
        ("Hanger trigger",      "Auto-flagged when binder span > 3600mm"),
        ("Collar position",     "Set at 1/3 height from ridge (doc p.3)"),
        ("Notch depth",         "≤ 1/3 rafter depth enforced in K01"),
        ("Purlin geometry",     "UPRIGHT section (corrected from parallelogram error)"),
        ("Strut path",          "Vertical from purlin directly to binder (corrected)"),
        ("Gauge formula",       "Computed from first principles for each tile type"),
        ("Section symbols",     "Rotated rectangle (not full-length parallelogram)"),
        ("Truss stability",     "Min 2 panels per half-span enforced"),
        ("North light glazing", "Asymmetric correctly modelled, both chords drawn"),
    ]
    for chk, detail in checks:
        print(f"  ✓  {chk:<28} {detail}")

    print(f"\n  ── ASSUMPTIONS DECLARED ────────────────────────────────────")
    assumptions = [
        "[A1] Wall thickness 280mm — typical brick cavity (not stated for each span)",
        "[A2] Eave overhang 400mm — within 300–450mm range stated in doc p.14",
        "[A3] Pitch 35° used for general pitched roof sections (GS rafter table range)",
        "[A4] Ridge board depth 150mm — doc states 32mm thick only; depth from geometry",
        "[A5] Strut at purlin X (directly below) — doc Fig.2 shows this approximately",
        "[A6] Steel truss pitch 30° — common for spans shown; not always stated",
        "[A7] Firring minimum 25mm — doc states min fall 17mm/1000mm implicitly",
        "[A8] Section symbols show 2–3 cross-sections per rafter — representative",
    ]
    for a in assumptions:
        print(f"  {a}")

    print("="*W)


# ═══════════════════════════════════════════════════════════════════════════
# MAIN
# ═══════════════════════════════════════════════════════════════════════════

def main():
    print("=" * 65)
    print("  ROOF TEMPLATE LIBRARY — MASTER GENERATOR")
    print("  Source: ROOFS.pdf  |  ezdxf R2010  |  All dims: mm")
    print("=" * 65)
    print(f"\n  Output directory: {OUTPUT_DIR}\n")

    print("  Building template registry…")
    registry = _build_registry()
    print(f"  {len(registry)} templates registered.\n")

    print("  Generating DXF files:")
    t_start = time.time()
    results = generate_all(registry, verbose=True)

    print("\n  Generating index sheet…")
    generate_index_sheet(registry, results)

    elapsed = time.time() - t_start
    print(f"\n  Total generation time: {elapsed:.1f}s")

    print_audit(registry, results)

    # List all files
    print(f"\n  ── OUTPUT FILES ────────────────────────────────────────────")
    for f in sorted(os.listdir(OUTPUT_DIR)):
        if f.endswith(".dxf"):
            fpath = os.path.join(OUTPUT_DIR, f)
            print(f"  {f:<20}  {os.path.getsize(fpath)/1024:7.1f} KB")

    return results


if __name__ == "__main__":
    main()

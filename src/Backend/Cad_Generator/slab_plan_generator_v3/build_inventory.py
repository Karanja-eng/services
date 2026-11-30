"""
Builds inventory_S.json (wing G-M) from the curated transcription of the
rectified photo (reference_rectified_GM.png) + detected tag dots.

Curated numbers are MEASURED on the rectified photo (+-60 mm).  Straight bars
are then *snapped* by rule so that every free end respects cover from slab
edges and openings (engineering rule, not a photo reading).
"""
import json, sys
from dataclasses import asdict
from slab_model import Params, Bar, Zone, TagLine, point_in_poly, straight_runs

P = Params()
XS = P.span_x                       # 21700: mirror axis (grid 4) for the half-plan items
LEFT_END = -60                      # bars run into the edge beam, ends drawn ~60 mm past grid 1 (MEASURED)
RIGHT_END = XS + 60


def mx(x):                          # mirror x about grid 4
    return XS - x


bars = []

# ---------------- E-W solid bars: (u, x0, x1) left half, mirrored to right half --------------
EW_SYM = [(640, LEFT_END, 8270), (2050, 3400, 8230), (2365, LEFT_END, 4040), (2850, 2517, 4920),
          (4750, LEFT_END, 8380), (5270, 3380, 8640), (6300, 2517, 4920), (7022, 3411, 8567),
          (7320, 3611, 8944), (7450, LEFT_END, 4067), (8190, LEFT_END, 3770), (8780, LEFT_END, 3770)]
for u, a, b in EW_SYM:
    bars.append(Bar("B", "EW", u, a, b))
    bars.append(Bar("B", "EW", u, mx(b), mx(a)))

# E-W solid bars that cross the centre line (explicit, both ends measured)
for u, a, b in [(7760, 8222, 13478), (8065, 8211, 13444), (5090, 7920, 13780), (6270, 7000, 14700)]:
    bars.append(Bar("B", "EW", u, a, b))
bars.append(Bar("B", "EW", 3990, 2540, 10700, note="laps with cranked bar at grid 4"))
bars.append(Bar("B", "EW", 6550, 3620, 10780, note="laps with cranked bar at grid 4"))
# cranked bars: tail laps past the end of the left bar, jogs ~100 mm in plan  (see crank1/crank2 zooms)
bars.append(Bar("CR", "EW", 3995, pts=[(10470, 4100), (10990, 4100), (11200, 3995), (mx(2540), 3995)]))
bars.append(Bar("CR", "EW", 6545, pts=[(10560, 6635), (10780, 6635), (11000, 6545), (mx(3620), 6545)]))

# E-W hollow top bars (bent down into the support at the closed end)
for u, a, b, cap in [(2100, 6944, 8233, "a1"), (2435, LEFT_END, 1180, "a0"),
                     (7535, LEFT_END, 1190, "a0"), (8130, 2530, 3770, "a1")]:
    bars.append(Bar("T", "EW", u, a, b, cap=cap, width=70))
    bars.append(Bar("T", "EW", u, mx(b), mx(a), cap={"a0": "a1", "a1": "a0"}[cap], width=70))

# ---------------- N-S bars (explicit per half: the plan is NOT symmetric for these) ---------------
NS_SOLID = [(450, 20, 9330), (1240, 2970, 5830), (1770, 30, 9320), (2020, 30, 9330), (3245, 10, 9360),
            (4200, 0, 7840), (6450, 0, 7845), (7650, 0, 7845), (8610, 3790, 7330), (10394, 3733, 7322),
            (11283, 3733, 7322), (13056, 3767, 7322), (14022, 0, 7845), (16261, 0, 7856), (17489, 0, 7856),
            (18450, 10, 9378), (19780, 30, 9389), (20011, 0, 9389), (20450, 2950, 5880),
            (21255, 0, 9378), (9622, 3744, 8633), (12222, 3744, 8644)]
for x, a, b in NS_SOLID:
    bars.append(Bar("B", "NS", x, a, b))

NS_HOLLOW = [  # (x, width, u0, u1, cap)
    (1965, 110, 30, 1330, "a0"), (1900, 60, 8060, 9300, "a1"), (6385, 90, 3150, 7840, "a1"),
    (6385, 90, 25, 1300, "a0"), (9570, 100, 3790, 5045, "a0"), (9560, 120, 6050, 8645, "a1"),
    (12150, 100, 3790, 5040, "a0"), (12160, 120, 6050, 8645, "a1"), (16205, 110, 3060, 7860, "a1"),
    (16205, 110, 25, 1270, "a0"), (19950, 100, 30, 1300, "a0"), (19800, 60, 8050, 9300, "a1")]
for x, w, a, b, cap in NS_HOLLOW:
    bars.append(Bar("T", "NS", x, a, b, cap=cap, width=w))

# ---------------- snap straight-bar ends to cover (rule) ----------------
poly = P.slab_polygon()
OP = P.opening()
ST = P.stair()


def free_intervals(axis, pos):
    """Slab cross-section along an E-W (u=pos) or N-S (x=pos) line, minus the opening."""
    xs = set()
    n = len(poly)
    for i in range(n):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % n]
        if axis == "EW" and y1 == y2:
            continue
        if axis == "EW" and min(y1, y2) <= pos < max(y1, y2):
            xs.add(x1)
        if axis == "NS" and x1 == x2:
            continue
        if axis == "NS" and min(x1, x2) <= pos < max(x1, x2):
            xs.add(y1)
    xs = sorted(xs)
    iv = [(xs[i], xs[i + 1]) for i in range(0, len(xs) - 1, 2)]
    out = []
    for a, b in iv:
        cuts = [(a, b)]
        for R in (OP, ST):
            new = []
            for c0, c1 in cuts:
                if axis == "EW" and R[2] <= pos <= R[3]:
                    new += [(c0, min(c1, R[0])), (max(c0, R[1]), c1)]
                elif axis == "NS" and R[0] <= pos <= R[1]:
                    new += [(c0, min(c1, R[2])), (max(c0, R[3]), c1)]
                else:
                    new.append((c0, c1))
            cuts = [c for c in new if c[1] > c[0]]
        out += [(c, d) for c, d in cuts if d > c]
    return [(a + P.cover, b - P.cover) for a, b in out]


moved = []
for b in bars:
    if b.kind != "B":
        continue
    mid = (b.a0 + b.a1) / 2
    cand = [iv for iv in free_intervals(b.axis, b.pos) if iv[0] <= mid <= iv[1]]
    if not cand:
        continue
    lo, hi = cand[0]
    n0, n1 = max(b.a0, lo), min(b.a1, hi)
    if (n0, n1) != (b.a0, b.a1):
        moved.append((b.axis, b.pos, (b.a0, b.a1), (n0, n1)))
        b.a0, b.a1 = n0, n1
# cranked bars: tails and ends also snapped on x
for b in bars:
    if b.kind == "CR":
        for k in (0, -1):
            x, u = b.pts[k]
            iv = [i for i in free_intervals("EW", u) if i[0] <= x <= i[1]]
            if not iv:
                lo, hi = free_intervals("EW", u)[-1] if x > 0 else free_intervals("EW", u)[0]
                b.pts[k] = (min(max(x, lo), hi), u)

# ---------------- U bars: the hollow loop is the U END of a continuing bar, not a separate bar ---------------
# On site one length of bar (stock 12 m) is bent into a hairpin at one end; the rest of the span carries on
# straight and laps with the next bar.  So: each one-ended hollow loop is merged with the straight bar that
# runs along it (same axis, within 130 mm across, covering the loop) into ONE polyline  tip -> turn -> far end.
# Loops closed at BOTH ends have no continuation on the photo: one bar with a U turn at each end.
def pt(axis, a, p):
    return (a, p) if axis == "EW" else (p, a)


def merge_u(bars):
    """One straight bar can carry a U turn at its low end, at its high end, or at both; the span between them
    is the same bar.  A hollow loop is matched to the nearest straight bar (<=130 mm across) that runs on past
    the loop's open (tip) side.  Loops that find no bar stay as stand-alone hairpins with the legs drawn on the photo."""
    W = 2 * max(P.bar_dia.values())
    loops = [(i, t) for i, t in enumerate(bars) if t.kind == "T" and t.cap in ("a0", "a1")]
    solids = {i: s for i, s in enumerate(bars) if s.kind == "B"}
    low, high, used_loops = {}, {}, set()
    for ti, t in loops:
        best = None
        for si, s in solids.items():
            if s.axis != t.axis or abs(s.pos - t.pos) > 130:
                continue
            if t.cap == "a0":
                ok = si not in low and s.a0 <= t.a0 + 150 and s.a1 > t.a1 + 300
            else:
                ok = si not in high and s.a1 >= t.a1 - 150 and s.a0 < t.a0 - 300
            if ok and (best is None or abs(s.pos - t.pos) < best[0]):
                best = (abs(s.pos - t.pos), si)
        if best:
            (low if t.cap == "a0" else high)[best[1]] = (ti, t)
            used_loops.add(ti)
    out = []
    for si, s in solids.items():
        lo, hi = low.get(si), high.get(si)
        # stock-length rule: a bar cannot exceed the 12 m it is cut from.  If both U ends do not fit,
        # the loop with the longer return leg is NOT part of this bar: it stays a separate hairpin that laps it.
        def total(l, h):
            n = s.a1 - s.a0
            for t in (l, h):
                if t:
                    n += (t[1].a1 - t[1].a0) + max(t[1].width, W)
            return n
        while (lo or hi) and total(lo, hi) > P.stock_length:
            if lo and hi:
                drop = lo if (lo[1].a1 - lo[1].a0) > (hi[1].a1 - hi[1].a0) else hi
            else:
                drop = lo or hi
            used_loops.discard(drop[0])
            lo, hi = (None if drop is lo else lo), (None if drop is hi else hi)
        lo, hi = (lo[1] if lo else None), (hi[1] if hi else None)
        if not (lo or hi):
            out.append(s)
            continue
        w = lambda t: max(t.width, W)
        pts = []
        if lo:
            rl = s.pos + (w(lo) if lo.pos >= s.pos else -w(lo))
            pts += [pt(s.axis, lo.a1, rl), pt(s.axis, lo.a0, rl), pt(s.axis, lo.a0, s.pos)]
        else:
            pts += [pt(s.axis, s.a0, s.pos)]
        if hi:
            rh = s.pos + (w(hi) if hi.pos >= s.pos else -w(hi))
            pts += [pt(s.axis, hi.a1, s.pos), pt(s.axis, hi.a1, rh), pt(s.axis, hi.a0, rh)]
        else:
            pts += [pt(s.axis, s.a1, s.pos)]
        ends = ("low+high" if lo and hi else "low" if lo else "high")
        out.append(Bar("U", s.axis, s.pos, pts=[list(p) for p in pts], dots=s.dots,
                       note=f"one bar, U turn at {ends} end(s), span carries on"))
    for ti, t in enumerate(bars):
        if t.kind == "T" and ti not in used_loops:
            w = max(t.width, W)
            c, o = (t.a0, t.a1) if t.cap == "a0" else (t.a1, t.a0)       # closed end, open (tip) end
            pts = [pt(t.axis, o, t.pos + w), pt(t.axis, c, t.pos + w), pt(t.axis, c, t.pos), pt(t.axis, o, t.pos)]
            out.append(Bar("U", t.axis, t.pos, pts=[list(p) for p in pts],
                           note=f"stand-alone hairpin closed at {t.cap}; no continuing bar found on the photo"))
    out += [x for x in bars if x.kind == "CR"]
    return out


n_before = len(bars)
bars = merge_u(bars)
print(f"U-bar merge: {n_before} items -> {len(bars)} bars ({sum(b.kind == 'U' for b in bars)} continuous U bars)")

# ---------------- tag dots detected on the photo, attached to the bar they sit on --------------
dots = json.load(open("photo_dots_GM.json"))
for b in bars:
    for (dx, du) in dots:
        if b.kind == "CR":
            continue
        if b.kind == "U":                                   # dots as full (x,u) points on any run of the bar
            for ax, pos, r0, r1 in straight_runs(b):
                perp, along = ((du, dx) if ax == "EW" else (dx, du))
                if abs(perp - pos) <= 70 and r0 <= along <= r1:
                    p = [dx, pos] if ax == "EW" else [pos, du]
                    if all(abs(p[0] - q[0]) + abs(p[1] - q[1]) > 150 for q in b.dots):
                        b.dots.append([round(p[0]), round(p[1])])
            continue
        perp, along = (du, dx) if b.axis == "EW" else (dx, du)
        if abs(perp - b.pos) <= 70 and b.a0 - 60 <= along <= b.a1 + 60:
            along = min(max(along, b.a0), b.a1)
            if all(abs(along - d) > 150 for d in b.dots):
                b.dots.append(round(along))

# ---------------- zone markers (distribution zones with circled counts) ----------------------
zones = []
def Z(axis, pos, a0, a1, s, n, label=""):
    zones.append(Zone(axis, pos, a0, a1, s, n, label))

for x in (2390, 4780, 5375, 15239, 17110, 20800):
    Z("NS", x, 200, 4200, 200, 21, f"x{x} upper")
for x in (4780, 5375, 15239, 16660, 17110):
    Z("NS", x, 4610, 5810, 200, 7, f"x{x} (7)")
    Z("NS", x, 6030, 7630, 200, 9, f"x{x} (9)")
Z("NS", 2390, 4550, 9150, 200, 24, "x2390 (24)")
Z("NS", 922, 245, 995, 250, 4, "x922 (4)")
Z("NS", 19430, 200, 950, 250, 4, "x19430 (4)")
Z("EW", 3200, 3900, 8100, 200, 22, "u3200 L (22)")
Z("EW", 3200, 13650, 17850, 200, 22, "u3200 R (22)")
Z("EW", 5640, 50, 3650, 200, 19, "u5640 L (19)")
Z("EW", 5640, 18100, 21700, 200, 19, "u5640 R (19)")
Z("EW", 5640, 8400, 10800, 200, 13, "u5640 C1 (13)")
Z("EW", 5640, 11000, 13400, 200, 13, "u5640 C2 (13)")
for x in (450, 3285, 4230, 7650, 8610, 10390, 11280, 13056, 14022, 17489, 18450, 21255):
    Z("EW", 6705, x - 375, x + 375, 250, 4, f"T2 (4) at x{x}")

tags = []
for x, lab in [(922, "D8 T2 @ 250"), (2390, "D10 B1 @ 200"), (4780, "D10 T1 @ 200"), (5375, "D10 B2 @ 200"),
               (8983, "D10 B2 @ 200"), (9878, "D10 B1 @ 200"), (11820, "D8 T2 @ 250"), (12611, "D10 T1 @ 200"),
               (15239, "D10 B2 @ 200"), (16660, "D8 T2 @ 250"), (17110, "D10 T1 @ 200"),
               (19430, "D8 T2 @ 250"), (20800, "D10 B1 @ 200")]:
    tags.append(TagLine("NS", x, lab))
for u, lab in [(3206, "D10 B1 @ 200"), (3744, "D10 T1 @ 200"), (5645, "D10 B2 @ 200"), (6705, "D8 T2 @ 250")]:
    tags.append(TagLine("EW", u, lab))

json.dump(dict(bars=[asdict(b) for b in bars], zones=[asdict(z) for z in zones],
               tags=[asdict(t) for t in tags]), open("inventory_S.json", "w"), indent=1)
print(f"{len(bars)} bars, {len(zones)} zones, {len(tags)} tags; {len(moved)} straight-bar ends snapped to cover")
for m in moved:
    print("  snapped", m)

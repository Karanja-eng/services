import type { RecogInput, RecogResult, RecogOptions, RawEntity, Vec2, Box2, WallElement, DoorElement, WindowElement, UnresolvedItem, BIMElement, MaterialId, Polygon, Discipline } from './bim-contract';
import { add2, sub2, mul2, dot2, cross2, len2, dist2, angleOf, bounds2, boxInflate, createSpatialIndex, projectOnPolyline, pointAtDistance, polylineLength, bulgePolyline } from './geom-core';
import type { SpatialIndex } from './geom-core';
import { polygonBoolean, strokePolyline } from './geom-poly';

type Seg = { a: Vec2; b: Vec2; h: string; lay: string; used: boolean; fp: boolean };
type Arc = { c: Vec2; r: number; s: number; e: number; h: string; lay: string; used: boolean };
type Fixed = { path: Vec2[]; bulges?: number[]; closed: boolean };
type Piece = { a: Vec2; b: Vec2; t: number; t0: number; lay: string; ev: number; h: string[]; faces: number[]; bul: number; fx?: Fixed; src: string; gaps: [Vec2, Vec2, boolean][] };
type Op = { kind: 'door' | 'window'; op: string; w: number; ht?: number; sill?: number; hk: number; s: number; p: Vec2; rot: number; hinge: 'left' | 'right'; sw: 1 | -1; ev: number; h: string[]; lay: string; tag?: string };
type Tag = { kind?: 'door' | 'window'; mark?: string; w?: number; h?: number; sill?: number; dbl: boolean };
type WRec = { el: WallElement; tp: Vec2[]; L: number; t: number; p: Piece };

const DEF: RecogOptions = { wallHeight: 3.0, minWallThickness: 0.05, maxWallThickness: 0.6, doorHeight: 2.1, windowSill: 0.9, windowHeight: 1.2, snapTol: 0.005 };
const PI = Math.PI, S3 = Math.sin(3 * PI / 180), S10 = Math.sin(10 * PI / 180), C10 = Math.cos(10 * PI / 180), MAXGAP = 2.4;
const COMMON = [0.075, 0.1, 0.115, 0.15, 0.2, 0.225, 0.23, 0.3];
const WALL_RX = /WALL|MUR|PARTITION|BLK|BRICK|MASONRY/i;
const fin = (n: number) => Number.isFinite(n);
const ok = (p: Vec2) => fin(p.x) && fin(p.y);
const un = (v: Vec2): Vec2 => { const l = len2(v); return l > 1e-12 ? mul2(v, 1 / l) : { x: 1, y: 0 }; };
const lp = (v: Vec2): Vec2 => ({ x: -v.y, y: v.x });
const mid = (a: Vec2, b: Vec2): Vec2 => mul2(add2(a, b), 0.5);
const bx = (pts: Vec2[], d = 0): Box2 => boxInflate(bounds2(pts), d);
const at = (c: Vec2, r: number, a: number): Vec2 => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
const srt = (ix: SpatialIndex<number>, b: Box2) => ix.search(b).sort((x, y) => x - y);
const lx = (p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 | null => { const d = cross2(u, v); if (Math.abs(d) < 1e-12) return null; return add2(p, mul2(u, cross2(sub2(q, p), v) / d)); };
const snapT = (t: number) => COMMON.find(c => Math.abs(c - t) <= 0.005 + 1e-9) ?? Math.round(t * 1000) / 1000;
const mm = (v: number) => (v > 10 ? v / 1000 : v);
const conf = (ev: number) => Math.round(Math.min(0.95, 0.3 + 0.15 * ev) * 100) / 100;
const matOf = (l: string): MaterialId => (/BRICK/i.test(l) ? 'brick' : /CONC|(^|[-_ ])RC([-_ ]|$)/i.test(l) ? 'concrete' : /STONE/i.test(l) ? 'stone' : 'blockwork');
const clHint = (e: RawEntity) => /CENT|DASHDOT|PHANTOM/i.test(e.linetype ?? '') || /(^|[-_ ])(CL|CTR|AXIS)([-_ ]|$)|CENTRE|CENTER/i.test(e.layer);

function arcB(a: Vec2, b: Vec2, k: number) {
  const c = add2(mid(a, b), mul2(lp(sub2(b, a)), (1 - k * k) / (4 * k))), r = dist2(c, a);
  let s = angleOf(sub2(a, c)), e = angleOf(sub2(b, c));
  if (k < 0) [s, e] = [e, s];
  while (e <= s) e += 2 * PI;
  return { c, r, s, e };
}

export function parseTag(s: string): Tag {
  const u = s.toUpperCase(), r: Tag = { dbl: /DOUBLE|DBL|(^|[^A-Z])DD([^A-Z]|$)/.test(u) };
  const k = /(?:^|[^A-Z])(DOOR|PORTE|DR|D|WINDOW|FENETRE|WDW|WIN|W)[-_ ]?(\d*)(?![A-Z])/.exec(u);
  if (k) { r.kind = /^(DOOR|PORTE|DR|D)$/.test(k[1]) ? 'door' : 'window'; r.mark = k[1] + k[2]; }
  const z = /(\d+(?:\.\d+)?)\s*[X×*]\s*(\d+(?:\.\d+)?)/.exec(u);
  if (z) { r.w = mm(+z[1]); r.h = mm(+z[2]); }
  const sl = /SILL\s*[:=]?\s*(\d+(?:\.\d+)?)/.exec(u);
  if (sl) r.sill = mm(+sl[1]);
  return r;
}

export function recognizeWallsAndOpenings(inp: RecogInput): RecogResult {
  const o: RecogOptions = { ...DEF }, oo = o as unknown as Record<string, number>;
  for (const [k, v] of Object.entries(inp.options ?? {})) if (k in DEF && typeof v === 'number' && fin(v) && v >= 0) oo[k] = v;
  if (o.maxWallThickness < o.minWallThickness) o.maxWallThickness = o.minWallThickness;
  const sc = fin(inp.unitScale) && inp.unitScale > 0 ? inp.unitScale : 1, tol = Math.max(o.snapTol, 1e-6), fid = inp.sourceFileId, mx = o.maxWallThickness;
  const stats: Record<string, number> = { entities: inp.entities.length, unionFailed: 0 };
  const P = (p: { x: number; y: number }): Vec2 => ({ x: p.x * sc, y: p.y * sc });
  const lays = inp.layers ?? {}, vis = (l: string) => { const L = lays[l]; return !L || !(L.frozen || L.off); };
  const disc = (l: string): Discipline => { try { return inp.layerDiscipline(l); } catch { return 'unknown'; } };
  const wlc = new Map<string, boolean>();
  const isWall = (l: string) => { let v = wlc.get(l); if (v === undefined) { const d = disc(l); v = (d === 'architectural' || d === 'structural' || d === 'unknown') && WALL_RX.test(l); wlc.set(l, v); } return v; };
  const segs: Seg[] = [], all: Seg[] = [], arcs: Arc[] = [], dArcs: Arc[] = [], circ: Arc[] = [], pieces: Piece[] = [];
  const cls: { pts: Vec2[]; bul: number[]; closed: boolean; e: RawEntity }[] = [];
  const ins: { p: Vec2; rot: number; tag: Tag; sx: number; h: string; lay: string }[] = [], texts: { p: Vec2; tag: Tag; h: string }[] = [];
  const mk = (a: Vec2, b: Vec2, t0: number, l: string, ev: number, h: string[], src: string, fx?: Fixed, bul = 0, faces: number[] = []): Piece =>
    ({ a, b, t: snapT(t0), t0, lay: l, ev, h, faces, bul, fx, src, gaps: [] });
  const addPoly = (pts: Vec2[], bul: number[], closed: boolean, e: RawEntity, w: boolean, fp: boolean) => {
    const n = pts.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = pts[i], b = pts[(i + 1) % n], k = fin(bul[i]) ? bul[i] : 0;
      if (!ok(a) || !ok(b) || dist2(a, b) < 1e-6) continue;
      if (Math.abs(k) > 1e-6) { const ar: Arc = { ...arcB(a, b, k), h: e.handle, lay: e.layer, used: false }; if (w) arcs.push(ar); dArcs.push(ar); }
      else { const s: Seg = { a, b, h: e.handle, lay: e.layer, used: false, fp }; all.push(s); if (w) segs.push(s); }
    }
  };
  const rectFp = (q: Vec2[], e: RawEntity): boolean => {
    let p = q; if (p.length === 5 && dist2(p[0], p[4]) < 1e-6) p = p.slice(0, 4);
    if (p.length !== 4 || p.some(v => !ok(v))) return false;
    const L = [0, 1, 2, 3].map(i => dist2(p[i], p[(i + 1) % 4])), u0 = sub2(p[1], p[0]), u1 = sub2(p[2], p[1]);
    if (Math.abs(dot2(u0, u1)) > 0.01 * L[0] * L[1] || Math.abs(L[0] - L[2]) > tol * 2 || Math.abs(L[1] - L[3]) > tol * 2) return false;
    const sh = L[0] <= L[1] ? 0 : 1, t = L[sh];
    if (t < o.minWallThickness - tol || t > mx + tol || L[1 - sh] < t * 1.2) return false;
    const m = (i: number) => mid(p[i % 4], p[(i + 1) % 4]);
    pieces.push(mk(m(sh), m(sh + 2), t, e.layer, 3, [e.handle], 'footprint'));
    return true;
  };
  const thick = (pts: Vec2[], bul: number[], closed: boolean, t: number, e: RawEntity, ev: number, src: string) => {
    if (pts.length < 2 || pts.some(p => !ok(p))) return;
    if (closed) { pieces.push(mk(pts[0], pts[pts.length - 1], t, e.layer, ev, [e.handle], src, { path: pts, bulges: bul.some(b => fin(b) && b !== 0) ? pts.map((_, i) => (fin(bul[i]) ? bul[i] : 0)) : undefined, closed: true })); return; }
    for (let i = 0; i < pts.length - 1; i++) if (dist2(pts[i], pts[i + 1]) > 1e-6) pieces.push(mk(pts[i], pts[i + 1], t, e.layer, ev, [e.handle], src, undefined, fin(bul[i]) ? bul[i] : 0));
  };

  for (const e of inp.entities) {
    if (!e || !vis(e.layer)) continue;
    const w = isWall(e.layer);
    switch (e.type) {
      case 'LINE': { const pts = [P(e.a), P(e.b)]; if (w && clHint(e)) cls.push({ pts, bul: [], closed: false, e }); else addPoly(pts, [], false, e, w, false); break; }
      case 'POLYLINE': {
        const pts = (e.points ?? []).map(P), bul = e.bulges ?? [], wd = (fin(e.width) ? e.width : 0) * sc; if (pts.length < 2) break;
        if (w && wd >= o.minWallThickness - tol && wd <= mx + tol) { thick(pts, bul, e.closed, wd, e, 2, 'thick'); break; }
        if (w && clHint(e)) { cls.push({ pts, bul, closed: e.closed, e }); break; }
        if (w && e.closed && !bul.some(b => b) && rectFp(pts, e)) break;
        addPoly(pts, bul, e.closed, e, w, w && e.closed); break;
      }
      case 'HATCH': if (!w) break;
        for (const L of e.loops ?? []) { const pts = L.points.map(P); if (pts.length < 3) continue; if (!L.bulges.some(b => b) && rectFp(pts, e)) continue; addPoly(pts, L.bulges, true, e, true, true); }
        break;
      case 'SOLID': { if (!w) break; const q = e.points.map(P), pts = q.length === 4 ? [q[0], q[1], q[3], q[2]] : q; if (pts.length >= 3 && !rectFp(pts, e)) addPoly(pts, [], true, e, true, true); break; }
      case 'ARC': {
        const c = P(e.center), r = e.radius * sc; if (!ok(c) || !(r > 0) || !fin(e.start) || !fin(e.end)) break;
        let en = e.end; while (en <= e.start) en += 2 * PI; while (en - e.start > 2 * PI) en -= 2 * PI;
        const ar: Arc = { c, r, s: e.start, e: en, h: e.handle, lay: e.layer, used: false }; if (w) arcs.push(ar); dArcs.push(ar); break;
      }
      case 'CIRCLE': { const c = P(e.center); if (w && ok(c) && e.radius > 0) circ.push({ c, r: e.radius * sc, s: 0, e: 2 * PI, h: e.handle, lay: e.layer, used: false }); break; }
      case 'INSERT': { const p = P(e.position); if (ok(p)) ins.push({ p, rot: fin(e.rotation) ? e.rotation : 0, tag: parseTag(`${e.blockName} ${Object.values(e.attributes ?? {}).join(' ')}`), sx: Math.abs(e.scale?.x ?? 1), h: e.handle, lay: e.layer }); break; }
      case 'TEXT': { const p = P(e.position); if (ok(p) && typeof e.content === 'string') texts.push({ p, tag: parseTag(e.content), h: e.handle }); break; }
      default: break;
    }
  }

  const pIx = createSpatialIndex<number>(1); segs.forEach((s, i) => pIx.insert(bx([s.a, s.b]), i));
  const cand: [number, number, number, number, number][] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i], L = dist2(s.a, s.b), u = un(sub2(s.b, s.a)); if (L < o.minWallThickness) continue;
    for (const j of srt(pIx, bx([s.a, s.b], mx + tol))) {
      if (j <= i) continue; const q = segs[j], Lq = dist2(q.a, q.b); if (Math.abs(cross2(u, un(sub2(q.b, q.a)))) > S3) continue;
      const o1 = cross2(u, sub2(q.a, s.a)), o2 = cross2(u, sub2(q.b, s.a)); if (o1 * o2 < 0) continue;
      const d = Math.abs(o1 + o2) / 2; if (d < o.minWallThickness - tol || d > mx + tol) continue;
      const s1 = dot2(sub2(q.a, s.a), u), s2 = dot2(sub2(q.b, s.a), u), lo = Math.max(0, Math.min(s1, s2)), hi = Math.min(L, Math.max(s1, s2));
      if (hi - lo < 0.5 * Math.min(L, Lq)) continue;
      cand.push([i, j, d, lo, hi]);
    }
  }
  const bi = segs.map(() => -1), bd = segs.map(() => Infinity);
  cand.forEach(([i, j, d], k) => { if (d < bd[i] - 1e-9) { bd[i] = d; bi[i] = k; } if (d < bd[j] - 1e-9) { bd[j] = d; bi[j] = k; } });
  cand.forEach(([i, j, , lo, hi], k) => {
    if (bi[i] !== k && bi[j] !== k) return;
    const s = segs[i], q = segs[j], u = un(sub2(s.b, s.a)), off = (cross2(u, sub2(q.a, s.a)) + cross2(u, sub2(q.b, s.a))) / 2, n = lp(u);
    const A = add2(add2(s.a, mul2(u, lo)), mul2(n, off / 2)), B = add2(add2(s.a, mul2(u, hi)), mul2(n, off / 2));
    pieces.push(mk(A, B, Math.abs(off), s.lay, s.fp && q.fp ? 3 : 2, [s.h, q.h], 'pair', undefined, 0, [i, j])); s.used = q.used = true;
  });
  stats.pairs = cand.length;

  const ringPairs = (list: Arc[], full: boolean) => {
    const ix = createSpatialIndex<number>(1); list.forEach((a, i) => ix.insert(bx([a.c], 0.01), i));
    for (let i = 0; i < list.length; i++) {
      const A = list[i]; if (A.used) continue;
      for (const j of srt(ix, bx([A.c], 0.02))) {
        if (j <= i) continue; const B = list[j]; if (B.used || dist2(A.c, B.c) > 0.01) continue;
        const dr = Math.abs(A.r - B.r); if (dr < o.minWallThickness - tol || dr > mx + tol) continue;
        let lo = 0, hi = -1;
        for (const k of [-1, 0, 1]) { const l = Math.max(A.s, B.s + 2 * PI * k), h = Math.min(A.e, B.e + 2 * PI * k); if (h - l > hi - lo) { lo = l; hi = h; } }
        if (hi - lo < 0.5 * Math.min(A.e - A.s, B.e - B.s)) continue;
        const r = (A.r + B.r) / 2; A.used = B.used = true;
        if (full || hi - lo >= 2 * PI - 1e-3) { const p0 = at(A.c, r, 0), p1 = at(A.c, r, PI); pieces.push(mk(p0, p1, dr, A.lay, 2, [A.h, B.h], 'ring', { path: [p0, p1], bulges: [1, 1], closed: true })); }
        else pieces.push(mk(at(A.c, r, lo), at(A.c, r, hi), dr, A.lay, 2, [A.h, B.h], 'arc-pair', undefined, Math.tan((hi - lo) / 4)));
        break;
      }
    }
  };
  ringPairs(arcs, false); ringPairs(circ, true);
  for (const c of cls) {
    if (polylineLength(c.pts, c.closed) < 0.3) { for (let i = 0; i + 1 < c.pts.length; i++) { const s: Seg = { a: c.pts[i], b: c.pts[i + 1], h: c.e.handle, lay: c.e.layer, used: false, fp: false }; segs.push(s); all.push(s); } continue; }
    thick(c.pts, c.bul, c.closed, /EXT/i.test(c.e.layer) ? 0.2 : /INT|PART/i.test(c.e.layer) ? 0.1 : 0.15, c.e, 1, 'centreline');
  }

  const kept: Piece[] = [], kIx = createSpatialIndex<number>(1);
  for (const p of pieces) {
    if (p.fx || p.bul) { kept.push(p); continue; }
    if (dist2(p.a, p.b) < 0.05) continue;
    const u = un(sub2(p.b, p.a)), m = mid(p.a, p.b); let dup = -1;
    for (const k of srt(kIx, bx([m], mx))) {
      const q = kept[k], v = un(sub2(q.b, q.a)); if (Math.abs(cross2(u, v)) > S3) continue;
      const sm = dot2(sub2(m, q.a), v); if (sm < -tol || sm > dist2(q.a, q.b) + tol) continue;
      if ([m, p.a, p.b].every(z => Math.abs(cross2(v, sub2(z, q.a))) <= q.t / 2 + tol)) { dup = k; break; }
    }
    if (dup >= 0) { kept[dup].ev++; kept[dup].h.push(...p.h); continue; }
    kIx.insert(bx([p.a, p.b]), kept.length); kept.push(p);
  }

  const st = kept.filter(p => !p.fx && !p.bul), cur = kept.filter(p => p.fx || p.bul);
  const sIx = createSpatialIndex<number>(1); st.forEach((p, i) => sIx.insert(bx([p.a, p.b]), i));
  const par = st.map((_, i) => i), find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const jIx = createSpatialIndex<number>(1), juncs: Vec2[] = [];
  for (let i = 0; i < st.length; i++) {
    const A = st[i], u = un(sub2(A.b, A.a)), La = dist2(A.a, A.b);
    for (const j of srt(sIx, bx([A.a, A.b], MAXGAP))) {
      if (j <= i) continue; const B = st[j];
      if (Math.abs(cross2(u, un(sub2(B.b, B.a)))) > S3 || Math.abs(A.t - B.t) > 0.011) continue;
      if (Math.abs(cross2(u, sub2(B.a, A.a))) > 0.03 || Math.abs(cross2(u, sub2(B.b, A.a))) > 0.03) continue;
      const s1 = dot2(sub2(B.a, A.a), u), s2 = dot2(sub2(B.b, A.a), u), lo = Math.min(s1, s2), hi = Math.max(s1, s2), g = Math.max(lo - La, -hi);
      if (g > MAXGAP) continue;
      if (g > 0.05) {
        const g0 = lo > La ? La : hi, g1 = lo > La ? lo : 0, G0 = add2(A.a, mul2(u, g0)), G1 = add2(A.a, mul2(u, g1));
        let junc = A.faces.some(f => B.faces.includes(f));
        if (!junc) {
          const sides = new Set<number>();
          for (const k of srt(sIx, bx([G0, G1], mx * 2))) {
            if (k === i || k === j) continue; const X = st[k]; if (Math.abs(cross2(u, un(sub2(X.b, X.a)))) < S10) continue;
            for (const [e, f] of [[X.a, X.b], [X.b, X.a]]) {
              const se = dot2(sub2(e, A.a), u), oe = cross2(u, sub2(e, A.a));
              if (se > g0 + 0.01 && se < g1 - 0.01 && Math.abs(oe) <= A.t / 2 + X.t + tol) sides.add(Math.sign(cross2(u, sub2(f, A.a)) - oe));
            }
          }
          if (sides.size === 1) continue;
          junc = sides.size === 2;
        }
        if (junc) { jIx.insert(bx([G0, G1]), juncs.length); juncs.push(mid(G0, G1)); }
      }
      par[find(j)] = find(i);
    }
  }
  const grp = new Map<number, number[]>(); st.forEach((_, i) => { const r = find(i), g = grp.get(r); if (g) g.push(i); else grp.set(r, [i]); });
  const M: Piece[] = [];
  for (const mem of grp.values()) {
    let b0 = mem[0]; for (const k of mem) if (dist2(st[k].a, st[k].b) > dist2(st[b0].a, st[b0].b) + 1e-9) b0 = k;
    const B = st[b0], u = un(sub2(B.b, B.a)), n = lp(u), iv: [number, number][] = [], h: string[] = [], faces: number[] = [];
    let off = 0, ws = 0, ev = 0;
    for (const k of mem) {
      const q = st[k], s1 = dot2(sub2(q.a, B.a), u), s2 = dot2(sub2(q.b, B.a), u), L = Math.abs(s2 - s1);
      iv.push([Math.min(s1, s2), Math.max(s1, s2)]); off += cross2(u, sub2(mid(q.a, q.b), B.a)) * L; ws += L; ev += q.ev; h.push(...q.h); faces.push(...q.faces);
    }
    iv.sort((x, y) => x[0] - y[0] || x[1] - y[1]); off = ws > 0 ? off / ws : 0;
    const base = add2(B.a, mul2(n, off)), pt = (s: number) => add2(base, mul2(u, s));
    let e = iv[0][1], top = e; for (const x of iv) top = Math.max(top, x[1]);
    const P0 = mk(pt(iv[0][0]), pt(top), B.t0, B.lay, Math.min(ev, 6), h, B.src, undefined, 0, faces);
    for (const [a, b] of iv) {
      if (a - e > 0.05) { const G0 = pt(e), G1 = pt(a), m = mid(G0, G1); P0.gaps.push([G0, G1, !srt(jIx, bx([m], 0.05)).some(k => dist2(juncs[k], m) < 0.05)]); }
      e = Math.max(e, b);
    }
    M.push(P0);
  }
  const mIx = createSpatialIndex<number>(1); M.forEach((p, i) => mIx.insert(bx([p.a, p.b], mx), i));
  for (let i = 0; i < M.length; i++) for (const end of [0, 1]) {
    const p = M[i], E = end ? p.b : p.a, F = end ? p.a : p.b, u = un(sub2(E, F)); let best: Vec2 | null = null, bd2 = Infinity;
    for (const j of srt(mIx, bx([E], mx * 1.5 + tol))) {
      if (j === i) continue; const q = M[j], v = un(sub2(q.b, q.a)); if (Math.abs(cross2(u, v)) < S10) continue;
      const X = lx(F, u, q.a, v); if (!X) continue;
      const r = Math.max(p.t, q.t) * 1.5 + tol, d = dist2(E, X), sx = dot2(sub2(X, q.a), v);
      if (d <= r && d < bd2 && sx >= -r && sx <= dist2(q.a, q.b) + r && dot2(sub2(X, F), u) > 0.05) { bd2 = d; best = X; }
    }
    if (best) { if (end) p.b = best; else p.a = best; }
  }

  const W: WRec[] = [];
  for (const p of [...M, ...cur]) {
    const path = p.fx ? p.fx.path : [p.a, p.b], bulges = p.fx ? p.fx.bulges : p.bul ? [p.bul, 0] : undefined, closed = p.fx ? p.fx.closed : false;
    if (path.some(v => !ok(v))) continue;
    const tp = bulges ? bulgePolyline(path, bulges, closed, 0.01) : path, L = polylineLength(tp, closed); if (!(L > 0.05)) continue;
    const d = disc(p.lay), n = W.length;
    const el: WallElement = { id: `${fid}:wall:${n}`, kind: 'wall', name: `Wall ${n + 1}`, discipline: d === 'structural' ? 'structural' : 'architectural', storeyId: inp.storeyId, layer: p.lay,
      material: matOf(p.lay), ifcClass: 'IfcWall', props: { sourceThickness: Math.round(p.t0 * 1e6) / 1e6, evidence: p.ev, source: p.src, loopId: null }, source: { fileId: fid, handle: p.h[0] },
      confidence: conf(p.ev), path, ...(bulges ? { bulges } : {}), closed, thickness: p.t, height: o.wallHeight, baseOffset: 0, justification: 'center', function: 'partition', finishes: [] };
    W.push({ el, tp, L, t: p.t, p });
  }
  let rings: { r: Vec2[]; b: Box2 }[] = [];
  if (W.length) try {
    const fps: Polygon[] = W.flatMap(w => strokePolyline(w.tp, w.t, w.el.closed, 'square', 'miter'));
    rings = polygonBoolean(fps.slice(0, 1), fps.slice(1), 'union').filter(g => g.outer.length > 2).map(g => ({ r: g.outer, b: bx(g.outer, 0.05) }));
  } catch { stats.unionFailed = 1; }
  const vown = new Map<string, number>(), vdeg = new Map<string, number>(), wp = W.map((_, i) => i), wf = (i: number): number => { while (wp[i] !== i) { wp[i] = wp[wp[i]]; i = wp[i]; } return i; };
  const key = (v: Vec2) => `${Math.round(v.x / 0.02)},${Math.round(v.y / 0.02)}`;
  W.forEach((w, i) => {
    const q = pointAtDistance(w.tp, w.L / 2, w.el.closed), n = lp(un(q.tangent)), fs = [add2(q.point, mul2(n, w.t / 2)), sub2(q.point, mul2(n, w.t / 2))];
    const ext = rings.some(R => fs.some(f => f.x >= R.b.min.x && f.x <= R.b.max.x && f.y >= R.b.min.y && f.y <= R.b.max.y && projectOnPolyline(f, R.r, true).dist <= 0.02 + tol));
    w.el.function = ext ? 'external' : w.t >= 0.2 - 1e-9 || disc(w.el.layer) === 'structural' ? 'load_bearing' : 'partition';
    if (w.el.closed) { w.el.props.loopId = `L${i}`; return; }
    for (const v of [w.el.path[0], w.el.path[w.el.path.length - 1]]) { const k = key(v), ow = vown.get(k); vdeg.set(k, (vdeg.get(k) ?? 0) + 1); if (ow === undefined) vown.set(k, i); else wp[wf(i)] = wf(ow); }
  });
  const cmp = new Map<number, { n: number; open: boolean }>();
  W.forEach((w, i) => { if (w.el.closed) return; const r = wf(i), c = cmp.get(r) ?? { n: 0, open: false }; c.n++; for (const v of [w.el.path[0], w.el.path[w.el.path.length - 1]]) if ((vdeg.get(key(v)) ?? 0) < 2) c.open = true; cmp.set(r, c); });
  W.forEach((w, i) => { const c = cmp.get(wf(i)); if (!w.el.closed && c && !c.open && c.n >= 3) w.el.props.loopId = `L${wf(i)}`; });

  const wIx = createSpatialIndex<number>(1); W.forEach((w, i) => wIx.insert(bx(w.tp, w.t), i));
  const host = (p: Vec2, f = 1) => {
    let r: { k: number; s: number; d: number } | null = null;
    for (const k of srt(wIx, bx([p], mx))) { const w = W[k], q = projectOnPolyline(p, w.tp, w.el.closed); if (q.dist <= w.t * f + 0.02 && (!r || q.dist < r.d)) r = { k, s: q.along, d: q.dist }; }
    return r;
  };
  const tan = (k: number, s: number) => { const w = W[k], q = pointAtDistance(w.tp, Math.min(Math.max(s, 0), w.L), w.el.closed); return { p: q.point, u: un(q.tangent) }; };
  const aIx = createSpatialIndex<number>(1); all.forEach((s, i) => aIx.insert(bx([s.a, s.b]), i));
  const ops: Op[] = [], byH = new Map<number, Op[]>(), addOp = (c: Op) => { ops.push(c); const l = byH.get(c.hk); if (l) l.push(c); else byH.set(c.hk, [c]); };
  W.forEach((w, k) => {
    for (const [G0, G1, isOp] of w.p.gaps) {
      if (!isOp) continue;
      const s0 = projectOnPolyline(G0, w.tp, false).along, s1 = projectOnPolyline(G1, w.tp, false).along, a = Math.min(s0, s1), b = Math.max(s0, s1), gw = b - a, { u } = tan(k, (a + b) / 2);
      let wc = 0, jc = 0; const hs: string[] = [];
      for (const i of srt(aIx, bx([G0, G1], w.t))) {
        const s = all[i], d = sub2(s.b, s.a), Ls = len2(d), c = Math.abs(cross2(u, un(d))), q = projectOnPolyline(mid(s.a, s.b), w.tp, false);
        if (q.dist > w.t / 2 + tol * 2) continue;
        if (c <= S3 && q.along > a - tol && q.along < b + tol && Ls >= 0.6 * gw) { wc++; s.used = true; hs.push(s.h); }
        else if (c >= C10 && Ls <= w.t * 1.2 + tol && (Math.abs(q.along - a) < 0.03 || Math.abs(q.along - b) < 0.03)) { jc++; s.used = true; }
      }
      addOp({ kind: wc ? 'window' : 'door', op: wc ? 'casement' : 'opening', w: gw, hk: k, s: (a + b) / 2, p: G0, rot: 0, hinge: 'left', sw: 1, ev: 1 + Math.min(jc, 2) + (wc ? 1 : 0), h: hs, lay: w.el.layer });
    }
  });
  const ac: Op[] = [];
  for (const ar of dArcs) {
    const sw = ar.e - ar.s; if (ar.used || sw < 80 * PI / 180 || sw > 100 * PI / 180 || ar.r < 0.4 || ar.r > 1.6) continue;
    const hh = host(ar.c); if (!hh) continue;
    const { u, p: hp } = tan(hh.k, hh.s), A = at(ar.c, ar.r, ar.s), B = at(ar.c, ar.r, ar.e), w = W[hh.k];
    const [cl, op] = Math.abs(cross2(u, un(sub2(A, ar.c)))) <= Math.abs(cross2(u, un(sub2(B, ar.c)))) ? [A, B] : [B, A];
    const sa = projectOnPolyline(cl, w.tp, w.el.closed).along, hs = [ar.h]; let ev = 2; ar.used = true;
    for (const i of srt(aIx, bx([ar.c], 0.05))) { const s = all[i]; if (Math.min(dist2(s.a, ar.c), dist2(s.b, ar.c)) < 0.02 && Math.abs(dist2(s.a, s.b) - ar.r) <= 0.15 * ar.r) { ev++; s.used = true; hs.push(s.h); break; } }
    ac.push({ kind: 'door', op: 'single', w: Math.abs(sa - hh.s), hk: hh.k, s: (sa + hh.s) / 2, p: ar.c, rot: 0, hinge: hh.s < sa ? 'left' : 'right', sw: cross2(u, sub2(op, hp)) >= 0 ? 1 : -1, ev, h: hs, lay: ar.lay });
  }
  ac.sort((x, y) => x.hk - y.hk || x.s - y.s);
  for (let i = 0; i + 1 < ac.length; i++) {
    const x = ac[i], y = ac[i + 1];
    if (x.op !== 'single' || y.op !== 'single' || x.hk !== y.hk || x.hinge !== 'left' || y.hinge !== 'right' || x.sw !== y.sw || Math.abs(x.s + x.w / 2 - (y.s - y.w / 2)) > 0.1) continue;
    const lo = x.s - x.w / 2, hi = y.s + y.w / 2; x.op = 'double'; x.s = (lo + hi) / 2; x.w = hi - lo; x.ev += y.ev; x.h.push(...y.h); y.op = 'x';
  }
  for (const a of ac) {
    if (a.op === 'x') continue;
    const g = (byH.get(a.hk) ?? []).find(c => c.op === 'opening' && Math.abs(a.s - c.s) <= c.w / 2);
    if (g && Math.abs(g.w - a.w) <= Math.max(0.15, 0.25 * a.w)) Object.assign(g, { kind: 'door', op: a.op, hinge: a.hinge, sw: a.sw, ev: g.ev + a.ev, h: [...g.h, ...a.h], lay: a.lay });
    else addOp(a);
  }
  for (const it of ins) {
    const tg = it.tag, kind = tg.kind; if (!kind) continue;
    const hh = host(it.p), sw0 = it.sx * sc, c = hh ? (byH.get(hh.k) ?? []).find(q => Math.abs(hh.s - q.s) <= q.w / 2 + 0.1) : undefined;
    if (c) {
      c.kind = kind; c.op = kind === 'window' ? 'casement' : tg.dbl ? 'double' : c.op === 'opening' || c.op === 'casement' ? 'single' : c.op;
      c.ev += 2; c.h.push(it.h); c.tag = tg.mark; if (tg.w !== undefined) c.w = tg.w; if (tg.h !== undefined) c.ht = tg.h; if (tg.sill !== undefined) c.sill = tg.sill;
    } else addOp({ kind, op: kind === 'door' ? (tg.dbl ? 'double' : 'single') : 'casement', w: tg.w ?? (sw0 >= 0.4 && sw0 <= 3.5 ? sw0 : kind === 'door' ? 0.9 : 1.2), ht: tg.h, sill: tg.sill,
      hk: hh ? hh.k : -1, s: hh ? hh.s : 0, p: it.p, rot: it.rot, hinge: 'left', sw: 1, ev: 2, h: [it.h], lay: it.lay, tag: tg.mark });
  }
  ops.forEach(c => { if (c.hk >= 0) c.p = tan(c.hk, c.s).p; });
  const cIx = createSpatialIndex<number>(2); ops.forEach((c, i) => cIx.insert(bx([c.p]), i));
  const prs: [number, number, number][] = [];
  texts.forEach((t, ti) => { if (!t.tag.kind && t.tag.w === undefined) return; for (const ci of srt(cIx, bx([t.p], 2))) { const d = dist2(t.p, ops[ci].p); if (d <= 2) prs.push([d, ti, ci]); } });
  prs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const tu = new Set<number>(), cu = new Set<number>();
  for (const [, ti, ci] of prs) {
    if (tu.has(ti) || cu.has(ci)) continue; tu.add(ti); cu.add(ci); const c = ops[ci], tg = texts[ti].tag;
    if (tg.kind && tg.kind !== c.kind) { c.kind = tg.kind; c.op = tg.kind === 'door' ? 'single' : 'casement'; } else if (tg.kind === 'door' && c.op === 'opening') c.op = 'single';
    if (tg.w !== undefined) c.w = tg.w; if (tg.h !== undefined) c.ht = tg.h; if (tg.sill !== undefined) c.sill = tg.sill; if (tg.mark) c.tag = tg.mark; c.ev++; c.h.push(texts[ti].h);
  }

  const occ = new Map<number, [number, number][]>(), fin2: { c: Op; pos: Vec2; rot: number; hid: string | null; dist: number; t: number; cf: number }[] = [];
  const order = ops.map((c, i) => ({ c, i, cf: conf(c.ev) })).sort((x, y) => y.cf - x.cf || x.c.hk - y.c.hk || x.c.s - y.c.s || x.i - y.i);
  for (const { c, cf } of order) {
    if (!fin(c.w) || c.w <= 0.05) continue;
    let pos = c.p, rot = c.rot, hid: string | null = null, dist = 0, t = 0.2;
    if (c.hk >= 0) {
      const w = W[c.hk]; c.w = Math.min(c.w, w.L); const hw = c.w / 2, s = Math.min(Math.max(c.s, hw), w.L - hw), oc = occ.get(c.hk) ?? [];
      if (oc.some(([a, b]) => s - hw + 0.005 < b && s + hw - 0.005 > a)) continue;
      oc.push([s - hw, s + hw]); occ.set(c.hk, oc); const q = tan(c.hk, s); pos = q.p; rot = angleOf(q.u); hid = w.el.id; dist = s; t = w.t;
    }
    fin2.push({ c, pos, rot, hid, dist, t, cf });
  }
  fin2.sort((x, y) => x.c.hk - y.c.hk || x.dist - y.dist || x.pos.x - y.pos.x || x.pos.y - y.pos.y);
  const els: BIMElement[] = W.map(w => w.el); let nd = 0, nw = 0;
  for (const { c, pos, rot, hid, dist, t, cf } of fin2) {
    const base = { storeyId: inp.storeyId, layer: c.lay, discipline: 'architectural' as const, props: { evidence: c.ev, tag: c.tag ?? null, hostThickness: t }, source: { fileId: fid, ...(c.h[0] ? { handle: c.h[0] } : {}) },
      confidence: cf, hostWallId: hid, distance: dist, position: pos, rotation: rot, width: c.w, swingSide: c.sw, hinge: c.hinge, frameWidth: 0.05, frameDepth: Math.min(t, 0.1) };
    if (c.kind === 'door') {
      const op: DoorElement['operation'] = c.op === 'double' ? 'double' : c.op === 'opening' ? 'opening' : 'single';
      const d: DoorElement = { ...base, id: `${fid}:door:${nd}`, kind: 'door', name: c.tag ?? `Door ${nd + 1}`, material: 'timber', ifcClass: 'IfcDoor', height: c.ht ?? o.doorHeight, sillHeight: 0, familyId: `door.${op}`, operation: op };
      els.push(d); nd++;
    } else {
      const wn: WindowElement = { ...base, id: `${fid}:window:${nw}`, kind: 'window', name: c.tag ?? `Window ${nw + 1}`, material: 'glass', ifcClass: 'IfcWindow', height: c.ht ?? o.windowHeight, sillHeight: c.sill ?? o.windowSill, familyId: 'window.casement', operation: 'casement', panes: c.w > 1.2 + 1e-9 ? 2 : 1 };
      els.push(wn); nw++;
    }
  }

  const ur = new Map<string, { lay: string; pts: Vec2[] }>(), addU = (h: string, lay: string, pts: Vec2[]) => { const x = ur.get(h); if (x) x.pts.push(...pts); else ur.set(h, { lay, pts: [...pts] }); };
  const expl = (p: Vec2) => !!host(p, 0.5);
  for (const s of segs) if (!s.used && !(expl(s.a) && expl(s.b))) addU(s.h, s.lay, [s.a, s.b]);
  for (const a of arcs) if (!a.used) addU(a.h, a.lay, [at(a.c, a.r, a.s), at(a.c, a.r, (a.s + a.e) / 2), at(a.c, a.r, a.e)]);
  for (const c of circ) if (!c.used) addU(c.h, c.lay, [{ x: c.c.x - c.r, y: c.c.y - c.r }, { x: c.c.x + c.r, y: c.c.y + c.r }]);
  const unresolved: UnresolvedItem[] = [...ur].map(([h, v], i) => ({ id: `${fid}:unres:${i}`, sourceFileId: fid, handle: h, layer: v.lay, reason: 'wall-layer linework not explained by any recognised wall or opening', bounds: bounds2(v.pts), suggestedKind: 'wall', confidence: 0.2 }));
  Object.assign(stats, { wallSegments: segs.length, walls: W.length, doors: nd, windows: nw, unresolved: unresolved.length });
  return { elements: els, unresolved, grids: [], stats };
}

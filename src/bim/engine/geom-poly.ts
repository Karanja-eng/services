import type { Vec2, Polygon, Box2 } from './bim-contract';
import { add2, sub2, mul2, dot2, cross2, len2, createSpatialIndex, TOL } from './geom-core';

type R = Vec2[]; type Seg = [Vec2, Vec2]; type St = 'in' | 'out' | 'edge';
const PI2 = Math.PI * 2, SN = 1e-9;
const V = (x: number, y: number): Vec2 => ({ x, y });
const fin = (p: Vec2 | undefined): p is Vec2 => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const pp = (v: Vec2) => V(-v.y, v.x);
const nrm = (v: Vec2) => { const l = len2(v); return l > 0 ? V(v.x / l, v.y / l) : V(0, 0); };
const dst = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const ar3 = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const rot = (u: Vec2, a: number) => { const c = Math.cos(a), s = Math.sin(a); return V(u.x * c - u.y * s, u.x * s + u.y * c); };
const bbx = (ps: Vec2[], e = 0): Box2 => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of ps) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); } return { min: V(x0 - e, y0 - e), max: V(x1 + e, y1 + e) }; };
const inBox = (b: Box2, p: Vec2) => p.x >= b.min.x && p.x <= b.max.x && p.y >= b.min.y && p.y <= b.max.y;
const segDist = (p: Vec2, a: Vec2, b: Vec2) => { const d = sub2(b, a), l = dot2(d, d), t = l > 0 ? Math.max(0, Math.min(1, dot2(sub2(p, a), d) / l)) : 0; return dst(p, add2(a, mul2(d, t))); };
const li = (p1: Vec2, d1: Vec2, p2: Vec2, d2: Vec2): Vec2 | null => { const den = cross2(d1, d2); return Math.abs(den) < 1e-15 ? null : add2(p1, mul2(d1, cross2(sub2(p2, p1), d2) / den)); };

export function polyArea(pts: Vec2[]): number {
  const n = pts.length; if (n < 3) return 0; const o = pts[0]; let s = 0;
  for (let i = 1; i < n - 1; i++) s += (pts[i].x - o.x) * (pts[i + 1].y - o.y) - (pts[i + 1].x - o.x) * (pts[i].y - o.y);
  return Number.isFinite(s) ? s / 2 : 0;
}
export function ensureCCW(pts: Vec2[]): Vec2[] { return polyArea(pts) < 0 ? pts.slice().reverse() : pts.slice(); }
export function ensureCW(pts: Vec2[]): Vec2[] { return polyArea(pts) > 0 ? pts.slice().reverse() : pts.slice(); }
export function polygonCentroid(pg: Polygon): Vec2 {
  const out = (pg.outer ?? []).filter(fin); if (!out.length) return V(0, 0);
  const rings = [ensureCCW(out), ...(pg.holes ?? []).map(h => ensureCW(h.filter(fin)))], o = out[0]; let A = 0, cx = 0, cy = 0;
  for (const r of rings) for (let i = 0; i < r.length; i++) { const a = sub2(r[i], o), b = sub2(r[(i + 1) % r.length], o), c = a.x * b.y - b.x * a.y; A += c; cx += (a.x + b.x) * c; cy += (a.y + b.y) * c; }
  if (Math.abs(A) < 1e-18) { const s = out.reduce((m, p) => add2(m, p), V(0, 0)); return mul2(s, 1 / out.length); }
  return V(o.x + cx / (3 * A), o.y + cy / (3 * A));
}
function pir(p: Vec2, r: R, tol: number): St {
  let c = false; const n = r.length;
  for (let i = 0, j = n - 1; i < n; j = i++) { const a = r[i], b = r[j]; if (segDist(p, a, b) <= tol) return 'edge';
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; }
  return c ? 'in' : 'out';
}
export function pointInPolygon(p: Vec2, pg: Polygon): St {
  if (!fin(p) || !pg?.outer) return 'out'; const o = pir(p, pg.outer, TOL); if (o !== 'in') return o;
  for (const h of pg.holes ?? []) { const s = pir(p, h, TOL); if (s === 'edge') return 'edge'; if (s === 'in') return 'out'; }
  return 'in';
}
export function simplifyPolyline(pts: Vec2[], tol: number, closed = false): Vec2[] {
  const t = Number.isFinite(tol) && tol > 0 ? tol : 0, r: Vec2[] = [];
  for (const p of pts ?? []) { if (!fin(p) || (r.length && dst(r[r.length - 1], p) <= t)) continue;
    while (r.length >= 2 && segDist(r[r.length - 1], r[r.length - 2], p) <= t) r.pop();
    if (!r.length || dst(r[r.length - 1], p) > t) r.push(p); }
  if (closed) { let ch = true; while (ch && r.length >= 3) { ch = false; const n = r.length;
    if (dst(r[n - 1], r[0]) <= t || segDist(r[n - 1], r[n - 2], r[0]) <= t) { r.pop(); ch = true; } else if (segDist(r[0], r[n - 1], r[1]) <= t) { r.shift(); ch = true; } } }
  return r;
}
const sg = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0);
const onS = (p: Vec2, a: Vec2, b: Vec2) => Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
function touch(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o1 = sg(ar3(a, b, c)), o2 = sg(ar3(a, b, d)), o3 = sg(ar3(c, d, a)), o4 = sg(ar3(c, d, b));
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onS(c, a, b)) || (o2 === 0 && onS(d, a, b)) || (o3 === 0 && onS(a, c, d)) || (o4 === 0 && onS(b, c, d));
}
export function isSimplePolygon(pts: Vec2[]): boolean {
  const r = (pts ?? []).filter(fin), n = r.length; if (n < 3 || n !== pts.length || Math.abs(polyArea(r)) < 1e-18) return false;
  const ix = createSpatialIndex<number>(); for (let i = 0; i < n; i++) ix.insert(bbx([r[i], r[(i + 1) % n]]), i);
  for (let i = 0; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; if (dst(a, b) === 0) return false;
    for (const j of ix.search(bbx([a, b]))) { if (j <= i) continue; const c = r[j], d = r[(j + 1) % n];
      if (j === i + 1 || (i === 0 && j === n - 1)) { const nx = j === i + 1, s = nx ? b : a, o1 = nx ? a : b, o2 = nx ? d : c, u = sub2(o1, s), w = sub2(o2, s);
        if (Math.abs(cross2(u, w)) <= 1e-12 * len2(u) * len2(w) && dot2(u, w) > 0) return false; }
      else if (touch(a, b, c, d)) return false; } }
  return true;
}

interface Arr { P: Vec2[]; E: [number, number][] }
function arrange(segs: Seg[], tol: number): Arr {
  const S = segs.filter(s => s && fin(s[0]) && fin(s[1]) && dst(s[0], s[1]) > tol); let L = 0; for (const s of S) L += dst(s[0], s[1]);
  const cs = Math.max(tol * 10, S.length ? L / S.length : 1), si = createSpatialIndex<number>(cs); S.forEach((s, i) => si.insert(bbx(s, tol), i));
  const T: number[][] = S.map(() => [0, 1]);
  const onT = (p: Vec2, a: Vec2, b: Vec2, o: number[]) => { const d = sub2(b, a), t = dot2(sub2(p, a), d) / dot2(d, d); if (t > 0 && t < 1 && dst(p, add2(a, mul2(d, t))) <= tol) o.push(t); };
  for (let i = 0; i < S.length; i++) { const [a, b] = S[i], d1 = sub2(b, a);
    for (const j of si.search(bbx(S[i], tol))) { if (j <= i) continue; const [c, e] = S[j], d2 = sub2(e, c);
      onT(c, a, b, T[i]); onT(e, a, b, T[i]); onT(a, c, e, T[j]); onT(b, c, e, T[j]);
      const den = cross2(d1, d2); if (Math.abs(den) > 1e-12 * len2(d1) * len2(d2)) { const w = sub2(c, a), t = cross2(w, d2) / den, u = cross2(w, d1) / den; if (t > 0 && t < 1 && u > 0 && u < 1) { T[i].push(t); T[j].push(u); } } } }
  const P: Vec2[] = [], ni = createSpatialIndex<number>(cs);
  const node = (p: Vec2) => { const q = V(Math.round(p.x * 1e9) / 1e9, Math.round(p.y * 1e9) / 1e9); let k = -1;
    for (const m of ni.search(bbx([q], tol))) if (dst(P[m], q) <= tol && (k < 0 || m < k)) k = m;
    if (k >= 0) return k; P.push(q); ni.insert(bbx([q]), P.length - 1); return P.length - 1; };
  const E: [number, number][] = [], seen = new Set<string>();
  S.forEach((s, i) => { const t = T[i].sort((x, y) => x - y); let pv = node(s[0]);
    for (let k = 1; k < t.length; k++) { const n = node(t[k] === 1 ? s[1] : add2(s[0], mul2(sub2(s[1], s[0]), t[k]))); if (n === pv) continue;
      const key = pv < n ? pv + ',' + n : n + ',' + pv; if (!seen.has(key)) { seen.add(key); E.push([pv, n]); } pv = n; } });
  return { P, E };
}
function trace(P: Vec2[], D: [number, number][]): number[][] {
  const out: number[][] = P.map(() => []), an = D.map(([a, b]) => Math.atan2(P[b].y - P[a].y, P[b].x - P[a].x)); D.forEach(([a], i) => out[a].push(i));
  const used = new Uint8Array(D.length), rings: number[][] = [];
  const nx = (e: number) => { const al = an[e] + Math.PI; let best = -1, bv = Infinity;
    for (const f of out[D[e][1]]) { let x = (al - an[f]) % PI2; if (x < 0) x += PI2; if (x < 1e-12) x = PI2; if (x < bv) { bv = x; best = f; } } return best; };
  for (let s = 0; s < D.length; s++) { if (used[s]) continue; const r: number[] = []; let e = s, ok = true;
    do { used[e] = 1; r.push(D[e][0]); e = nx(e); if (e < 0 || (used[e] && e !== s)) { ok = false; break; } } while (e !== s);
    if (ok && r.length >= 3) rings.push(r); }
  return rings;
}
function normPolys(ps: Polygon[]): R[][] {
  const out: R[][] = [];
  for (const pg of ps ?? []) { if (!pg || !Array.isArray(pg.outer)) continue; const o = simplifyPolyline(pg.outer, SN, true); if (o.length < 3 || Math.abs(polyArea(o)) < 1e-18) continue;
    const rs = [ensureCCW(o)]; for (const h of Array.isArray(pg.holes) ? pg.holes : []) { const c = simplifyPolyline(h, SN, true); if (c.length >= 3 && Math.abs(polyArea(c)) > 1e-18) rs.push(ensureCW(c)); }
    out.push(rs); }
  return out;
}
function windIx(sets: R[][]): { segs: Seg[]; f: (p: Vec2) => boolean } {
  const segs: Seg[] = []; let mx = -Infinity, L = 0;
  for (const rs of sets) for (const r of rs) for (let i = 0; i < r.length; i++) { const s: Seg = [r[i], r[(i + 1) % r.length]]; segs.push(s); mx = Math.max(mx, r[i].x); L += dst(s[0], s[1]); }
  const ix = createSpatialIndex<Seg>(Math.max(1e-6, segs.length ? L / segs.length : 1)); for (const s of segs) ix.insert(bbx(s), s);
  return { segs, f: (p: Vec2) => { if (!segs.length) return false; let w = 0;
    for (const [a, b] of ix.search({ min: p, max: V(mx + 1, p.y) })) { if (a.y <= p.y) { if (b.y > p.y && ar3(a, b, p) > 0) w++; } else if (b.y <= p.y && ar3(a, b, p) < 0) w--; }
    return w > 0; } };
}
function assemble(rings: R[], tol: number): Polygon[] {
  const O: { r: R; a: number; b: Box2; h: R[] }[] = [], H: R[] = [];
  for (const r of rings) { if (r.length < 3) continue; const a = polyArea(r); if (Math.abs(a) < 1e-9) continue; if (a > 0) O.push({ r, a, b: bbx(r), h: [] }); else H.push(r); }
  O.sort((x, y) => x.a - y.a);
  for (const h of H) for (const o of O) { if (o.a <= -polyArea(h) || !inBox(o.b, h[0])) continue; let st: St = 'edge';
    for (const p of h) { st = pir(p, o.r, tol); if (st !== 'edge') break; } if (st === 'in') { o.h.push(h); break; } }
  return O.map(o => ({ outer: o.r, holes: o.h }));
}
export function polygonBoolean(a: Polygon[], b: Polygon[], op: 'union' | 'intersection' | 'difference' | 'xor'): Polygon[] {
  const wa = windIx(normPolys(a)), wb = windIx(normPolys(b)), { P, E } = arrange([...wa.segs, ...wb.segs], SN);
  const keep = (x: boolean, y: boolean) => op === 'union' ? x || y : op === 'intersection' ? x && y : op === 'difference' ? x && !y : x !== y;
  const D: [number, number][] = [];
  for (const [u, v] of E) { const p = P[u], q = P[v], d = sub2(q, p), l = len2(d), m = mul2(add2(p, q), 0.5), n = mul2(pp(d), Math.min(l * 0.25, 1e-7) / l);
    const pl = add2(m, n), pr = sub2(m, n), L = keep(wa.f(pl), wb.f(pl)), Rr = keep(wa.f(pr), wb.f(pr)); if (L !== Rr) D.push(L ? [u, v] : [v, u]); }
  return assemble(trace(P, D).map(r => simplifyPolyline(r.map(i => P[i]), SN, true)), SN);
}
export function polygonsFromSegments(segs: [Vec2, Vec2][], tol: number = TOL): Polygon[] {
  const t = Number.isFinite(tol) && tol > 0 ? tol : 1e-9, { P, E } = arrange(segs ?? [], t);
  const deg = new Int32Array(P.length), adj: number[][] = P.map(() => []), alive = new Uint8Array(E.length).fill(1);
  E.forEach(([u, v], i) => { deg[u]++; deg[v]++; adj[u].push(i); adj[v].push(i); });
  const q: number[] = []; for (let i = 0; i < P.length; i++) if (deg[i] === 1) q.push(i);
  while (q.length) { const v = q.pop() as number; if (deg[v] !== 1) continue;
    for (const e of adj[v]) if (alive[e]) { alive[e] = 0; const [a, b] = E[e]; deg[a]--; deg[b]--; const w = a === v ? b : a; if (deg[w] === 1) q.push(w); break; } }
  const D: [number, number][] = []; E.forEach(([u, v], i) => { if (alive[i]) D.push([u, v], [v, u]); });
  return assemble(trace(P, D).map(r => simplifyPolyline(r.map(i => P[i]), SN, true)), t);
}

function prep(pts: Vec2[], closed: boolean): Vec2[] { const r: Vec2[] = []; for (const p of pts ?? []) if (fin(p) && (!r.length || dst(r[r.length - 1], p) > SN)) r.push(p); if (closed && r.length > 1 && dst(r[0], r[r.length - 1]) <= SN) r.pop(); return r; }
function arc(v: Vec2, u1: Vec2, u2: Vec2, r: number, hint: Vec2): Vec2[] {
  let th = Math.atan2(cross2(u1, u2), dot2(u1, u2)); if (dot2(rot(u1, th / 2), hint) < 0) th -= (th >= 0 ? 1 : -1) * PI2;
  const k = Math.max(1, Math.ceil(Math.abs(th) / (Math.PI / 32))), o: Vec2[] = [];
  for (let j = 0; j <= k; j++) o.push(j === k ? add2(v, mul2(u2, r)) : add2(v, mul2(rot(u1, (th * j) / k), r)));
  return o;
}
function pieces(pts: Vec2[], w: number, closed: boolean, cap: 'flat' | 'square' | 'round', join: 'miter' | 'round' | 'bevel', ml: number): Polygon[] {
  const P = prep(pts, closed), n = P.length, h = w / 2, o: Polygon[] = []; if (n < 2 || !(h > 0) || !Number.isFinite(h)) return o;
  const cl = closed && n > 2, sc = cl ? n : n - 1, pg = (r: R) => { o.push({ outer: r, holes: [] }); }, dir = (i: number) => nrm(sub2(P[(i + 1) % n], P[i]));
  for (let i = 0; i < sc; i++) { const d = dir(i), nn = pp(d); let a = P[i], b = P[(i + 1) % n];
    if (!cl && cap === 'square') { if (i === 0) a = sub2(a, mul2(d, h)); if (i === sc - 1) b = add2(b, mul2(d, h)); }
    pg([add2(a, mul2(nn, -h)), add2(b, mul2(nn, -h)), add2(b, mul2(nn, h)), add2(a, mul2(nn, h))]); }
  for (let i = cl ? 0 : 1; i < (cl ? n : n - 1); i++) { const v = P[i], d1 = dir((i - 1 + n) % n), d2 = dir(i), cr = cross2(d1, d2), c = dot2(d1, d2);
    if (Math.abs(cr) < 1e-12 && c > 0) continue; const s = cr > 0 ? -1 : 1, n1 = pp(d1), n2 = pp(d2), p1 = add2(v, mul2(n1, s * h)), p2 = add2(v, mul2(n2, s * h));
    if (join === 'round') { pg([v, ...arc(v, mul2(n1, s), mul2(n2, s), h, sub2(d1, d2))]); continue; }
    if (join !== 'bevel' && c > -1 + 1e-9 && Math.sqrt(2 / (1 + c)) <= ml) { pg([v, p1, add2(v, mul2(add2(n1, n2), (s * h) / (1 + c))), p2]); continue; }
    pg([v, p1, p2]); }
  if (!cl && cap === 'round') { const d0 = dir(0), n0 = pp(d0), dn = dir(n - 2), nN = pp(dn); pg(arc(P[0], n0, mul2(n0, -1), h, mul2(d0, -1))); pg(arc(P[n - 1], mul2(nN, -1), nN, h, dn)); }
  return o;
}
export function strokePolyline(pts: Vec2[], width: number, closed: boolean, cap: 'flat' | 'square' | 'round' = 'flat', join: 'miter' | 'round' | 'bevel' = 'miter', miterLimit = 4): Polygon[] {
  return polygonBoolean(pieces(pts, width, closed, cap, join, miterLimit), [], 'union');
}
export function offsetPolygon(pg: Polygon, dist: number, join: 'miter' | 'round' | 'bevel' = 'miter', miterLimit = 4): Polygon[] {
  const base = normPolys([pg]); if (!base.length || !Number.isFinite(dist)) return []; const src = base.map(rs => ({ outer: rs[0], holes: rs.slice(1) }));
  if (Math.abs(dist) < 1e-12) return polygonBoolean(src, [], 'union');
  const sl: Polygon[] = []; for (const r of base[0]) sl.push(...pieces(r, 2 * Math.abs(dist), true, 'flat', join, miterLimit));
  return dist > 0 ? polygonBoolean([...src, ...sl], [], 'union') : polygonBoolean(src, sl, 'difference');
}
export function offsetPolyline(pts: Vec2[], dist: number, closed: boolean, join: 'miter' | 'round' | 'bevel' = 'miter', miterLimit = 4): Vec2[] {
  const P = prep(pts, closed), n = P.length; if (n < 2 || !Number.isFinite(dist)) return P.slice(); const cl = closed && n > 2, sc = cl ? n : n - 1;
  const S = Array.from({ length: sc }, (_, i) => { const a = P[i], b = P[(i + 1) % n], d = nrm(sub2(b, a)), m = mul2(pp(d), dist); return { d, a: add2(a, m), b: add2(b, m) }; });
  const o: Vec2[] = []; if (!cl) o.push(S[0].a);
  for (let k = cl ? 0 : 1; k < sc; k++) { const A = S[(k - 1 + sc) % sc], B = S[k], v = P[k], cr = cross2(A.d, B.d), c = dot2(A.d, B.d);
    if (Math.abs(cr) < 1e-12) { if (c > 0) { o.push(B.a); continue; } }
    else if (cr * dist > 0) { o.push(li(A.a, A.d, B.a, B.d) ?? B.a); continue; }
    if (join === 'round') { const g = Math.sign(dist); o.push(...arc(v, mul2(pp(A.d), g), mul2(pp(B.d), g), Math.abs(dist), sub2(A.d, B.d))); continue; }
    if (join === 'miter' && c > -1 + 1e-9 && Math.sqrt(2 / (1 + c)) <= miterLimit) { const x = li(A.a, A.d, B.a, B.d); if (x) { o.push(x); continue; } }
    o.push(A.b, B.a); }
  if (!cl) o.push(S[sc - 1].b);
  return o;
}
export function clipSegmentToPolygon(a: Vec2, b: Vec2, pg: Polygon): [Vec2, Vec2][] {
  if (!fin(a) || !fin(b) || !pg?.outer) return []; const d = sub2(b, a), L2 = dot2(d, d);
  if (L2 === 0) return pointInPolygon(a, pg) === 'out' ? [] : [[a, b]];
  const ts = [0, 1];
  for (const r of [pg.outer, ...(pg.holes ?? [])]) for (let i = 0; i < r.length; i++) { const c = r[i], e = r[(i + 1) % r.length]; if (!fin(c) || !fin(e)) continue; const f = sub2(e, c), den = cross2(d, f), w = sub2(c, a);
    if (Math.abs(den) > 1e-15) { const t = cross2(w, f) / den, u = cross2(w, d) / den; if (u >= -1e-12 && u <= 1 + 1e-12 && t > 0 && t < 1) ts.push(t); }
    else for (const p of [c, e]) { const t = dot2(sub2(p, a), d) / L2; if (t > 0 && t < 1) ts.push(t); } }
  ts.sort((x, y) => x - y); const o: [Vec2, Vec2][] = []; let s = -1, en = 0;
  const pt = (t: number) => (t === 0 ? a : t === 1 ? b : add2(a, mul2(d, t)));
  for (let i = 0; i + 1 < ts.length; i++) { if (ts[i + 1] - ts[i] < 1e-12) continue;
    if (pointInPolygon(add2(a, mul2(d, (ts[i] + ts[i + 1]) / 2)), pg) !== 'out') { if (s < 0) s = ts[i]; en = ts[i + 1]; } else if (s >= 0) { o.push([pt(s), pt(en)]); s = -1; } }
  if (s >= 0) o.push([pt(s), pt(en)]);
  return o;
}
export function clipPolylineToBox(pts: Vec2[], box: Box2): Vec2[][] {
  const o: Vec2[][] = []; let cur: Vec2[] | null = null;
  for (let i = 0; i + 1 < (pts ?? []).length; i++) { const a = pts[i], b = pts[i + 1]; if (!fin(a) || !fin(b)) { cur = null; continue; }
    const dx = b.x - a.x, dy = b.y - a.y; let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, a.x - box.min.x], [dx, box.max.x - a.x], [-dy, a.y - box.min.y], [dy, box.max.y - a.y]] as [number, number][]) {
      if (p === 0) { if (q < 0) { ok = false; break; } } else { const r = q / p; if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; } } }
    if (!ok) { cur = null; continue; }
    const P0 = t0 === 0 ? a : V(a.x + dx * t0, a.y + dy * t0), P1 = t1 === 1 ? b : V(a.x + dx * t1, a.y + dy * t1);
    if (cur && t0 === 0) cur.push(P1); else { cur = [P0, P1]; o.push(cur); }
    if (t1 < 1) cur = null; }
  return o;
}

interface N { i: number; x: number; y: number; p: N; n: N; d: boolean }
const ins = (i: number, v: Vec2, last: N | null): N => { const z = { i, x: v.x, y: v.y, d: false } as N; if (!last) { z.p = z; z.n = z; } else { z.n = last.n; z.p = last; last.n.p = z; last.n = z; } return z; };
const rm = (z: N) => { z.n.p = z.p; z.p.n = z.n; z.d = true; };
const eqN = (a: N, b: N) => a.x === b.x && a.y === b.y;
const pit = (a: Vec2, b: Vec2, c: Vec2, p: Vec2) => { const x = ar3(a, b, p), y = ar3(b, c, p), z = ar3(c, a, p); return (x >= 0 && y >= 0 && z >= 0) || (x <= 0 && y <= 0 && z <= 0); };
const locIn = (a: N, b: N) => ar3(a.p, a, a.n) > 0 ? ar3(a, b, a.n) <= 0 && ar3(a, a.p, b) <= 0 : ar3(a, b, a.p) > 0 || ar3(a, a.n, b) > 0;
function filt(s: N, e: N = s): N {
  let p = s, ag: boolean;
  do { ag = false; if (p !== p.n && (eqN(p, p.n) || ar3(p.p, p, p.n) === 0)) { rm(p); p = e = p.p; if (p === p.n) break; ag = true; } else p = p.n; } while (ag || p !== e);
  return e;
}
function bridge(h: N, o: N): N | null {
  let p = o, qx = -Infinity, m: N | null = null; const hx = h.x, hy = h.y;
  do { if (hy <= p.y && hy >= p.n.y && p.n.y !== p.y) { const x = p.x + ((hy - p.y) * (p.n.x - p.x)) / (p.n.y - p.y); if (x <= hx && x > qx) { qx = x; m = p.x < p.n.x ? p : p.n; if (x === hx) return m; } } p = p.n; } while (p !== o);
  if (!m) return null; const stop = m, mx = m.x, my = m.y; let tm = Infinity; p = m;
  do { if (hx >= p.x && p.x >= mx && hx !== p.x && pit(V(hx, hy), V(qx, hy), V(mx, my), p)) { const tn = Math.abs(hy - p.y) / (hx - p.x);
      if (locIn(p, h) && (tn < tm || (tn === tm && p.x > m.x))) { m = p; tm = tn; } } p = p.n; } while (p !== stop);
  return m;
}
function split(a: N, b: N): N {
  const a2 = { i: a.i, x: a.x, y: a.y, d: false } as N, b2 = { i: b.i, x: b.x, y: b.y, d: false } as N, an = a.n, bp = b.p;
  a.n = b; b.p = a; a2.n = an; an.p = a2; b2.n = a2; a2.p = b2; bp.n = b2; b2.p = bp; return b2;
}
const refl = (s: N) => { const r: N[] = []; let p = s; do { if (ar3(p.p, p, p.n) <= 0) r.push(p); p = p.n; } while (p !== s); return r; };
function isEar(b: N, rf: N[]): boolean {
  const a = b.p, c = b.n; if (ar3(a, b, c) <= 0) return false;
  const x0 = Math.min(a.x, b.x, c.x), x1 = Math.max(a.x, b.x, c.x), y0 = Math.min(a.y, b.y, c.y), y1 = Math.max(a.y, b.y, c.y); let w = 0, ok = true;
  for (let k = 0; k < rf.length; k++) { const p = rf[k]; if (p.d || ar3(p.p, p, p.n) > 0) continue; rf[w++] = p;
    if (!ok || p === a || p === b || p === c || p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1 || eqN(p, a) || eqN(p, b) || eqN(p, c)) continue;
    if (pit(a, b, c, p)) ok = false; }
  rf.length = w; return ok;
}
function cut(start: N, tri: number[]): void {
  let ear = start, rf = refl(ear), stop = ear, pass = 0, g = 0;
  while (ear.p !== ear.n && g++ < 1e7) { const a = ear.p, c = ear.n;
    if (isEar(ear, rf)) { tri.push(a.i, ear.i, c.i); rm(ear); ear = c.n; stop = ear; pass = 0; continue; }
    ear = c; if (ear !== stop) continue;
    if (!pass) { ear = filt(ear); stop = ear; pass = 1; rf = refl(ear); continue; }
    let b = ear, best: N | null = null, bv = 0; do { const v = ar3(b.p, b, b.n); if (v > bv) { bv = v; best = b; } b = b.n; } while (b !== ear);
    if (!best) break; tri.push(best.p.i, best.i, best.n.i); ear = best.n; rm(best); stop = ear; pass = 0; rf = refl(ear); }
}
export function triangulate(pg: Polygon): { vertices: Vec2[]; indices: number[] } {
  const rings = normPolys([pg]); if (!rings.length) return { vertices: [], indices: [] };
  const vs: Vec2[] = [], link = (r: R) => { let last: N | null = null; for (const p of r) { last = ins(vs.length, p, last); vs.push(p); } return filt((last as N).n); };
  const lm = (s: N) => { let p = s, l = s; do { if (p.x < l.x || (p.x === l.x && p.y < l.y)) l = p; p = p.n; } while (p !== s); return l; };
  let outer = link(rings[0][0]);
  const holes = rings[0].slice(1).map(link).filter(h => h.n !== h && h.n.n !== h).map(lm).sort((a, b) => a.x - b.x || a.y - b.y);
  for (const h of holes) { const m = bridge(h, outer); if (!m) continue; const r = split(m, h); filt(r, r.n); outer = filt(m, m.n); }
  const tri: number[] = []; cut(outer, tri);
  return { vertices: vs, indices: tri };
}

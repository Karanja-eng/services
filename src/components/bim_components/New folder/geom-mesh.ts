import type { Vec2, Vec3, Box3, Polygon, Mat4, MeshGeo } from './bim-contract';
import { add3, sub3, mul3, dot3, cross3, len3 } from './geom-core';
import { triangulate } from './geom-poly';

type V = Vec3;
type Tri = { vertices: Vec2[]; indices: number[] };
interface Bld { p: number[]; n: number[]; u: number[]; i: number[] }
const TAU = Math.PI * 2, CREASE = Math.cos(Math.PI / 6);
const v3 = (x: number, y: number, z: number): V => ({ x, y, z });
const X = v3(1, 0, 0), Z = v3(0, 0, 1);
const bld = (): Bld => ({ p: [], n: [], u: [], i: [] });
const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const okV = (v: V | undefined): v is V => !!v && ok(v.x) && ok(v.y) && ok(v.z);
const ok2 = (v: Vec2 | undefined): v is Vec2 => !!v && ok(v.x) && ok(v.y);
const un = (v: V): V => { const l = len3(v); return l > 1e-15 ? mul3(v, 1 / l) : v3(0, 0, 0); };
const un2 = (x: number, y: number): Vec2 => { const l = Math.hypot(x, y); return l > 1e-15 ? { x: x / l, y: y / l } : { x: 0, y: 0 }; };
const gv = (a: ArrayLike<number>, i: number): V => v3(a[3 * i], a[3 * i + 1], a[3 * i + 2]);
const sa = (r: Vec2[]): number => { let s = 0; for (let k = 0; k < r.length; k++) { const a = r[k], b = r[(k + 1) % r.length]; s += a.x * b.y - b.x * a.y; } return s / 2; };
const segs = (n: number | undefined, d: number): number => ok(n) ? Math.min(1024, Math.max(3, Math.round(n))) : d;
const near = (a: number[], b: number[]): boolean => a.every((x, k) => Math.abs(x - b[k]) < 1e-9);
const orient = (r: Vec2[], ccw: boolean): Vec2[] => (sa(r) > 0) === ccw ? r : r.slice().reverse();
function clean<T extends Vec2>(r: T[] | undefined, closed: boolean, valid: (p: T) => boolean, key: (p: T) => number[]): T[] {
  const o: T[] = [];
  for (const p of Array.isArray(r) ? r : []) if (p && valid(p) && !(o.length && near(key(o[o.length - 1]), key(p)))) o.push({ ...p });
  while (closed && o.length > 1 && near(key(o[0]), key(o[o.length - 1]))) o.pop();
  return o;
}
const c2 = (r: Vec2[] | undefined, cl: boolean): Vec2[] => clean(r, cl, ok2, p => [p.x, p.y]);
const c3 = (r: V[] | undefined, cl: boolean): V[] => clean(r, cl, okV, p => [p.x, p.y, p.z]);
const cum = (q: Vec2[], closed: boolean): number[] => {
  const L = [0], m = closed ? q.length : q.length - 1;
  for (let e = 0; e < m; e++) { const a = q[e], b = q[(e + 1) % q.length]; L.push(L[e] + Math.hypot(b.x - a.x, b.y - a.y)); }
  return L;
};
const vx = (b: Bld, p: V, n: V, uv: Vec2): number => { b.p.push(p.x, p.y, p.z); b.n.push(n.x, n.y, n.z); b.u.push(uv.x, uv.y); return b.p.length / 3 - 1; };
const boxUV = (p: V, n: V): Vec2 => {
  const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
  return az >= ax && az >= ay ? { x: n.z >= 0 ? p.x : -p.x, y: p.y } : ax >= ay ? { x: n.x >= 0 ? p.y : -p.y, y: p.z } : { x: n.y >= 0 ? -p.x : p.x, y: p.z };
};
function tri(b: Bld, a: number, c: number, d: number, want?: V): void {
  const pa = gv(b.p, a), g = cross3(sub3(gv(b.p, c), pa), sub3(gv(b.p, d), pa));
  if (!(len3(g) > 1e-14)) return;
  if (want && dot3(g, want) < 0) b.i.push(a, d, c); else b.i.push(a, c, d);
}
function quad(b: Bld, q: V[], n: V): void { const s = q.map(p => vx(b, p, n, boxUV(p, n))); tri(b, s[0], s[1], s[2], n); tri(b, s[0], s[2], s[3], n); }
function tri2(outer: Vec2[], holes: Vec2[][] = []): Tri {
  try { const t = triangulate({ outer, holes }); return t && Array.isArray(t.vertices) && Array.isArray(t.indices) ? t : { vertices: [], indices: [] }; }
  catch { return { vertices: [], indices: [] }; }
}
function cap(b: Bld, t: Tri, map: (q: Vec2) => V, n: V, uv: (p: V, q: Vec2) => Vec2): void {
  const s = b.p.length / 3, nv = t.vertices.length;
  for (const q of t.vertices) { const p = map(q); vx(b, p, n, uv(p, q)); }
  for (let k = 0; k + 2 < t.indices.length; k += 3) {
    const f = [t.indices[k], t.indices[k + 1], t.indices[k + 2]];
    if (f.every(x => x >= 0 && x < nv)) tri(b, s + f[0], s + f[1], s + f[2], n);
  }
}
const out = (b: Bld, uv = true): MeshGeo => {
  const m: MeshGeo = { positions: new Float32Array(b.p), normals: new Float32Array(b.n), indices: new Uint32Array(b.i) };
  if (uv) m.uvs = new Float32Array(b.u);
  return m;
};
const rotAx = (v: V, k: V, a: number): V => { const c = Math.cos(a), s = Math.sin(a); return add3(add3(mul3(v, c), mul3(cross3(k, v), s)), mul3(k, dot3(k, v) * (1 - c))); };
function transport(y: V, t0: V, t1: V): V {
  const k = cross3(t0, t1), s = len3(k), r = s > 1e-12 ? rotAx(y, mul3(k, 1 / s), Math.atan2(s, dot3(t0, t1))) : y;
  const o = un(sub3(r, mul3(t1, dot3(r, t1))));
  return len3(o) > 0.5 ? o : un(cross3(t1, Math.abs(t1.z) < 0.99 ? Z : X));
}
function profN(q: Vec2[], closed: boolean): { a: Vec2; b: Vec2 }[] {
  const m = closed ? q.length : q.length - 1, en: Vec2[] = [];
  for (let e = 0; e < m; e++) { const a = q[e], b = q[(e + 1) % q.length]; en.push(un2(b.y - a.y, a.x - b.x)); }
  const mix = (n: Vec2, o?: Vec2): Vec2 => o && n.x * o.x + n.y * o.y > CREASE ? un2(n.x + o.x, n.y + o.y) : n;
  return en.map((n, e) => ({ a: mix(n, e > 0 || closed ? en[(e - 1 + m) % m] : undefined), b: mix(n, e < m - 1 || closed ? en[(e + 1) % m] : undefined) }));
}
function eachTri(m: MeshGeo, f: (a: V, b: V, c: V) => void): void {
  const P = m.positions, I = m.indices, n = P.length / 3;
  for (let k = 0; k + 2 < I.length; k += 3) if (I[k] < n && I[k + 1] < n && I[k + 2] < n) f(gv(P, I[k]), gv(P, I[k + 1]), gv(P, I[k + 2]));
}
function weldMap(P: ArrayLike<number>, tol: number, same?: (a: number, b: number) => boolean): Int32Array {
  const n = (P.length / 3) | 0, map = new Int32Array(n), g = new Map<string, number[]>(), c = tol * 2;
  for (let v = 0; v < n; v++) {
    const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2], ix = Math.floor(x / c), iy = Math.floor(y / c), iz = Math.floor(z / c);
    let f = -1;
    for (let dx = -1; dx <= 1 && f < 0; dx++) for (let dy = -1; dy <= 1 && f < 0; dy++) for (let dz = -1; dz <= 1 && f < 0; dz++)
      for (const w of g.get(`${ix + dx},${iy + dy},${iz + dz}`) ?? [])
        if (Math.abs(P[3 * w] - x) <= tol && Math.abs(P[3 * w + 1] - y) <= tol && Math.abs(P[3 * w + 2] - z) <= tol && (!same || same(w, v))) { f = w; break; }
    if (f < 0) { f = v; const k = `${ix},${iy},${iz}`, L = g.get(k); if (L) L.push(v); else g.set(k, [v]); }
    map[v] = f;
  }
  return map;
}

export function meshExtrude(pg: Polygon, z0: number, z1: number, opts?: { caps?: boolean }): MeshGeo {
  const b = bld();
  if (!pg || !ok(z0) || !ok(z1) || Math.abs(z1 - z0) < 1e-12) return out(b);
  if (z1 < z0) [z0, z1] = [z1, z0];
  const o = orient(c2(pg.outer, true), true);
  if (o.length < 3 || Math.abs(sa(o)) < 1e-12) return out(b);
  const hs = (Array.isArray(pg.holes) ? pg.holes : []).map(h => c2(h, true)).filter(h => h.length >= 3 && Math.abs(sa(h)) > 1e-12).map(h => orient(h, false));
  for (const r of [o, ...hs]) for (let k = 0; k < r.length; k++) {
    const a = r[k], c = r[(k + 1) % r.length];
    quad(b, [v3(a.x, a.y, z0), v3(c.x, c.y, z0), v3(c.x, c.y, z1), v3(a.x, a.y, z1)], un(v3(c.y - a.y, a.x - c.x, 0)));
  }
  if (opts?.caps !== false) { const t = tri2(o, hs); for (const [z, s] of [[z0, -1], [z1, 1]]) cap(b, t, q => v3(q.x, q.y, z), v3(0, 0, s), (p, q) => ({ x: s > 0 ? q.x : -q.x, y: q.y })); }
  return out(b);
}

export function meshBox(min: V, max: V): MeshGeo {
  if (!okV(min) || !okV(max)) return out(bld());
  const x0 = Math.min(min.x, max.x), x1 = Math.max(min.x, max.x), y0 = Math.min(min.y, max.y), y1 = Math.max(min.y, max.y);
  return meshExtrude({ outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], holes: [] }, Math.min(min.z, max.z), Math.max(min.z, max.z));
}

export function meshBoxOriented(center: V, size: V, rotZ: number): MeshGeo {
  if (!okV(center) || !okV(size)) return out(bld());
  const r = ok(rotZ) ? rotZ : 0, c = Math.cos(r), s = Math.sin(r), hx = Math.abs(size.x) / 2, hy = Math.abs(size.y) / 2, hz = Math.abs(size.z) / 2;
  const outer = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]].map(([x, y]) => ({ x: center.x + x * c - y * s, y: center.y + x * s + y * c }));
  return meshExtrude({ outer, holes: [] }, center.z - hz, center.z + hz);
}

export function meshCylinder(a: V, b: V, radius: number, segments = 16, caps = true): MeshGeo {
  const B = bld();
  if (!okV(a) || !okV(b) || !ok(radius) || radius <= 0) return out(B);
  const d = sub3(b, a), h = len3(d);
  if (h < 1e-9) return out(B);
  const n = segs(segments, 16), w = mul3(d, 1 / h), u = un(cross3(w, Math.abs(w.z) < 0.9 ? Z : X)), v = cross3(w, u);
  const r = radius * Math.sqrt(TAU / (n * Math.sin(TAU / n)));
  const dir = (k: number): V => { const t = TAU * k / n; return add3(mul3(u, Math.cos(t)), mul3(v, Math.sin(t))); };
  for (let k = 0; k <= n; k++) { const e = dir(k), p = add3(a, mul3(e, r)), s = radius * TAU * k / n; vx(B, p, e, { x: s, y: 0 }); vx(B, add3(p, d), e, { x: s, y: h }); }
  for (let k = 0; k < n; k++) { const i = 2 * k; tri(B, i, i + 2, i + 3); tri(B, i, i + 3, i + 1); }
  if (caps) for (const [o, s] of [[a, -1], [b, 1]] as const) {
    const nn = mul3(w, s), c = vx(B, o, nn, { x: 0, y: 0 }), st = B.p.length / 3;
    for (let k = 0; k < n; k++) { const e = dir(k); vx(B, add3(o, mul3(e, r)), nn, { x: dot3(e, u) * r, y: dot3(e, v) * r }); }
    for (let k = 0; k < n; k++) tri(B, c, st + k, st + (k + 1) % n, nn);
  }
  return out(B);
}

export function meshRevolve(profile: Vec2[], segments = 32, angle = TAU): MeshGeo {
  const B = bld(), raw = c2(c2(profile, false).map(p => ({ x: Math.max(0, p.x), y: p.y })), false);
  if (raw.length < 2 || !ok(angle) || Math.abs(angle) < 1e-9) return out(B);
  const f = raw[0], l = raw[raw.length - 1], closed = raw.length > 3 && near([f.x, f.y], [l.x, l.y]);
  let q = c2(closed ? raw : [{ x: 0, y: f.y }, ...raw, { x: 0, y: l.y }], true);
  const A = sa(q);
  if (q.length < 3 || Math.abs(A) < 1e-12) return out(B);
  if (A < 0) q = q.reverse();
  const span = Math.min(Math.abs(angle), TAU), full = span > TAU - 1e-9, a0 = angle < 0 ? -span : 0, n = segs(segments, 32);
  const P = (p: Vec2, t: number): V => v3(p.x * Math.cos(t), p.x * Math.sin(t), p.y), pn = profN(q, true), L = cum(q, true);
  for (let e = 0; e < q.length; e++) {
    const p = q[e], r = q[(e + 1) % q.length], na = pn[e].a, nb = pn[e].b;
    if (p.x < 1e-12 && r.x < 1e-12) continue;
    const s = B.p.length / 3;
    for (let k = 0; k <= n; k++) {
      const t = a0 + span * k / n, c = Math.cos(t), sn = Math.sin(t);
      vx(B, P(p, t), v3(na.x * c, na.x * sn, na.y), { x: p.x * t, y: L[e] }); vx(B, P(r, t), v3(nb.x * c, nb.x * sn, nb.y), { x: r.x * t, y: L[e + 1] });
    }
    for (let k = 0; k < n; k++) { const i = s + 2 * k; tri(B, i, i + 2, i + 3); tri(B, i, i + 3, i + 1); }
  }
  if (!full) { const t = tri2(q); for (const [th, s] of [[a0, -1], [a0 + span, 1]]) cap(B, t, p => P(p, th), v3(-Math.sin(th) * s, Math.cos(th) * s, 0), (_, p) => p); }
  return out(B);
}

export function meshSweep(profile: Vec2[], path: V[], closedProfile = true, closedPath = false): MeshGeo {
  const B = bld(), pa = c3(path, closedPath), nv = pa.length;
  let pf = c2(profile, closedProfile);
  if (pf.length < (closedProfile ? 3 : 2) || nv < (closedPath ? 3 : 2)) return out(B);
  if (closedProfile) { const A = sa(pf); if (Math.abs(A) < 1e-14) return out(B); if (A < 0) pf = pf.reverse(); }
  const ns = closedPath ? nv : nv - 1, T: V[] = [];
  for (let s = 0; s < ns; s++) T.push(un(sub3(pa[(s + 1) % nv], pa[s])));
  const up = Math.abs(T[0].z) < 0.99 ? Z : X, Y: V[] = [un(sub3(up, mul3(T[0], dot3(up, T[0]))))];
  for (let s = 1; s < ns; s++) Y.push(transport(Y[s - 1], T[s - 1], T[s]));
  if (closedPath) {
    const ye = transport(Y[ns - 1], T[ns - 1], T[0]), phi = Math.atan2(dot3(cross3(ye, Y[0]), T[0]), dot3(ye, Y[0]));
    for (let s = 1; s < ns; s++) Y[s] = rotAx(Y[s], T[s], phi * s / ns);
  }
  const Xs = Y.map((y, s) => cross3(y, T[s]));
  const ring = pa.map((P, i) => {
    const si = closedPath ? (i - 1 + ns) % ns : Math.max(0, i - 1), so = closedPath ? i : Math.min(i, ns - 1);
    let M = un(add3(T[si], T[so])), den = dot3(T[si], M);
    if (den < 0.05) { M = T[si]; den = 1; }
    return pf.map(q => { const o = add3(mul3(Xs[si], q.x), mul3(Y[si], q.y)); return add3(add3(P, o), mul3(T[si], -dot3(o, M) / den)); });
  });
  const pn = profN(pf, closedProfile), PL = cum(pf, closedProfile), VL = [0];
  for (let s = 0; s < ns; s++) VL.push(VL[s] + len3(sub3(pa[(s + 1) % nv], pa[s])));
  const fr = (s: number, n: Vec2): V => add3(mul3(Xs[s], n.x), mul3(Y[s], n.y));
  const N3 = (s: number, o: number, n: Vec2): V => {
    const t = closedPath ? (s + o + ns) % ns : s + o, a = fr(s, n);
    return t >= 0 && t < ns && t !== s && dot3(T[s], T[t]) > CREASE ? un(add3(a, fr(t, n))) : un(a);
  };
  for (let s = 0; s < ns; s++) {
    const r0 = ring[s], r1 = ring[(s + 1) % nv];
    for (let e = 0; e < pn.length; e++) {
      const c = (e + 1) % pf.length;
      const i0 = vx(B, r0[e], N3(s, -1, pn[e].a), { x: PL[e], y: VL[s] }), i1 = vx(B, r0[c], N3(s, -1, pn[e].b), { x: PL[e + 1], y: VL[s] });
      const i2 = vx(B, r1[c], N3(s, 1, pn[e].b), { x: PL[e + 1], y: VL[s + 1] }), i3 = vx(B, r1[e], N3(s, 1, pn[e].a), { x: PL[e], y: VL[s + 1] });
      tri(B, i0, i1, i2); tri(B, i0, i2, i3);
    }
  }
  if (closedProfile && !closedPath) {
    const t = tri2(pf);
    for (const [s, i, d] of [[0, 0, -1], [ns - 1, nv - 1, 1]]) cap(B, t, q => add3(pa[i], fr(s, q)), mul3(T[s], d), (_, q) => q);
  }
  return out(B);
}

export function meshFromPlanarFaces(faces: V[][]): MeshGeo {
  const B = bld();
  for (const f of Array.isArray(faces) ? faces : []) {
    const q = c3(f, true);
    if (q.length < 3) continue;
    let n = v3(0, 0, 0);
    for (let k = 0; k < q.length; k++) { const a = q[k], b = q[(k + 1) % q.length]; n = add3(n, v3((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y))); }
    if (!(len3(n) > 1e-14)) continue;
    n = un(n);
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    const K: ['x' | 'y' | 'z', 'x' | 'y' | 'z', 'x' | 'y' | 'z'] = az >= ax && az >= ay ? ['x', 'y', 'z'] : ax >= ay ? ['y', 'z', 'x'] : ['z', 'x', 'y'];
    const d = dot3(n, q[0]), p2 = q.map(p => ({ x: p[K[0]], y: p[K[1]] })), nn = n;
    cap(B, tri2(orient(p2, true)), p => { const r = v3(0, 0, 0); r[K[0]] = p.x; r[K[1]] = p.y; r[K[2]] = (d - nn[K[0]] * p.x - nn[K[1]] * p.y) / nn[K[2]]; return r; }, n, p => boxUV(p, nn));
  }
  const nv = B.p.length / 3;
  if (nv) {
    let c = v3(0, 0, 0), sv = 0;
    for (let k = 0; k < nv; k++) c = add3(c, gv(B.p, k));
    c = mul3(c, 1 / nv);
    for (let k = 0; k < B.i.length; k += 3) { const a = sub3(gv(B.p, B.i[k]), c); sv += dot3(a, cross3(sub3(gv(B.p, B.i[k + 1]), c), sub3(gv(B.p, B.i[k + 2]), c))); }
    if (sv < 0) { for (let k = 0; k < B.i.length; k += 3) [B.i[k + 1], B.i[k + 2]] = [B.i[k + 2], B.i[k + 1]]; B.n = B.n.map(x => -x); }
  }
  return out(B);
}

export function meshMerge(list: MeshGeo[]): MeshGeo {
  const ms = (Array.isArray(list) ? list : []).filter(m => m && m.positions && m.normals && m.indices), uv = ms.some(m => m.uvs);
  let nv = 0;
  for (const m of ms) nv += (m.positions.length / 3) | 0;
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = uv ? new Float32Array(nv * 2) : undefined, I: number[] = [];
  let o = 0;
  for (const m of ms) {
    const c = (m.positions.length / 3) | 0;
    P.set(m.positions.subarray(0, c * 3), o * 3); N.set(m.normals.subarray(0, c * 3), o * 3);
    if (U && m.uvs) U.set(m.uvs.subarray(0, c * 2), o * 2);
    for (let k = 0; k + 2 < m.indices.length; k += 3) { const a = m.indices[k], b = m.indices[k + 1], d = m.indices[k + 2]; if (a < c && b < c && d < c) I.push(a + o, b + o, d + o); }
    o += c;
  }
  const r: MeshGeo = { positions: P, normals: N, indices: new Uint32Array(I) };
  if (U) r.uvs = U;
  return r;
}

export function meshTransform(m: MeshGeo, t: Mat4): MeshGeo {
  if (!m?.positions) return out(bld());
  const P = new Float32Array(m.positions), N = new Float32Array(m.normals ?? []), I = new Uint32Array(m.indices ?? []), r: MeshGeo = { positions: P, normals: N, indices: I };
  if (m.uvs) r.uvs = new Float32Array(m.uvs);
  if (!Array.isArray(t) || t.length < 16 || !t.slice(0, 16).every(ok)) return r;
  const c0 = v3(t[0], t[1], t[2]), c1 = v3(t[4], t[5], t[6]), c2v = v3(t[8], t[9], t[10]), det = dot3(c0, cross3(c1, c2v)), sg = det < 0 ? -1 : 1;
  const a = cross3(c1, c2v), b = cross3(c2v, c0), c = cross3(c0, c1);
  for (let k = 0; k + 2 < P.length; k += 3) {
    const x = P[k], y = P[k + 1], z = P[k + 2];
    P[k] = t[0] * x + t[4] * y + t[8] * z + t[12]; P[k + 1] = t[1] * x + t[5] * y + t[9] * z + t[13]; P[k + 2] = t[2] * x + t[6] * y + t[10] * z + t[14];
  }
  for (let k = 0; k + 2 < N.length; k += 3) { const n = un(mul3(add3(add3(mul3(a, N[k]), mul3(b, N[k + 1])), mul3(c, N[k + 2])), sg)); N[k] = n.x; N[k + 1] = n.y; N[k + 2] = n.z; }
  if (det < 0) for (let k = 0; k + 2 < I.length; k += 3) { const s = I[k + 1]; I[k + 1] = I[k + 2]; I[k + 2] = s; }
  return r;
}

export function meshWeld(m: MeshGeo, tol = 1e-5, posOnly = false): MeshGeo {
  const b = bld(), tl = ok(tol) && tol > 0 ? tol : 1e-5, N = m.normals, U = m.uvs;
  const map = weldMap(m.positions, tl, posOnly ? undefined : (p, q) => N[3 * p] * N[3 * q] + N[3 * p + 1] * N[3 * q + 1] + N[3 * p + 2] * N[3 * q + 2] > 0.999 &&
    (!U || (Math.abs(U[2 * p] - U[2 * q]) < 1e-6 && Math.abs(U[2 * p + 1] - U[2 * q + 1]) < 1e-6)));
  const id = new Int32Array(map.length).fill(-1);
  for (let v = 0; v < map.length; v++) if (map[v] === v) id[v] = vx(b, gv(m.positions, v), gv(N, v), { x: U ? U[2 * v] : 0, y: U ? U[2 * v + 1] : 0 });
  const I = m.indices;
  for (let k = 0; k + 2 < I.length; k += 3) {
    const f = [I[k], I[k + 1], I[k + 2]].map(i => (i < map.length ? id[map[i]] : -1));
    if (f.every(x => x >= 0) && f[0] !== f[1] && f[1] !== f[2] && f[0] !== f[2]) b.i.push(f[0], f[1], f[2]);
  }
  return out(b, !!U);
}

export function meshBounds(m: MeshGeo): Box3 {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], P = m?.positions ?? new Float32Array(0);
  for (let k = 0; k + 2 < P.length; k += 3) if (ok(P[k]) && ok(P[k + 1]) && ok(P[k + 2])) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], P[k + j]); hi[j] = Math.max(hi[j], P[k + j]); }
  return lo[0] > hi[0] ? { min: v3(0, 0, 0), max: v3(0, 0, 0) } : { min: v3(lo[0], lo[1], lo[2]), max: v3(hi[0], hi[1], hi[2]) };
}

export function meshVolume(m: MeshGeo): number {
  if (!m?.positions?.length) return 0;
  const o = gv(m.positions, 0);
  let s = 0;
  eachTri(m, (a, b, c) => { const p = sub3(a, o); s += dot3(p, cross3(sub3(b, o), sub3(c, o))); });
  return ok(s) ? Math.abs(s) / 6 : 0;
}

export function meshArea(m: MeshGeo): number {
  let s = 0;
  if (m?.positions) eachTri(m, (a, b, c) => { s += len3(cross3(sub3(b, a), sub3(c, a))); });
  return ok(s) ? s / 2 : 0;
}

export function meshIsWatertight(m: MeshGeo): boolean {
  if (!m?.positions || !m.indices || m.indices.length < 3) return false;
  let mx = 1;
  for (const x of m.positions) if (Math.abs(x) > mx) mx = Math.abs(x);
  const w = meshWeld({ positions: m.positions, normals: m.normals, indices: m.indices }, 1e-5 * mx, true), n = w.positions.length / 3, I = w.indices, E = new Map<number, number>();
  if (I.length < 3) return false;
  for (let k = 0; k + 2 < I.length; k += 3) for (let j = 0; j < 3; j++) {
    const a = I[k + j], b = I[k + ((j + 1) % 3)], key = Math.min(a, b) * n + Math.max(a, b);
    E.set(key, (E.get(key) ?? 0) + 1);
  }
  for (const c of E.values()) if (c !== 2) return false;
  return true;
}

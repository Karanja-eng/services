import type { Vec2, Vec3, Box2, Affine2, Mat4 } from './bim-contract';
export const EPS = 1e-9;
export const TOL = 1e-6;
const PI2 = Math.PI * 2, F = Number.isFinite;
const V = (x: number, y: number): Vec2 => ({ x, y });
const ok2 = (p: Vec2): boolean => !!p && F(p.x) && F(p.y);
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const sweep = (s: number, e: number): number => { let w = normAngle(e - s); if (w < EPS) w = Math.abs(e - s) > EPS ? PI2 : 0; return w; };
const sc = (pts: Vec2[], closed: boolean): number => (pts.length < 2 ? 0 : closed ? pts.length : pts.length - 1);

export function add2(a: Vec2, b: Vec2): Vec2 { return V(a.x + b.x, a.y + b.y); }
export function sub2(a: Vec2, b: Vec2): Vec2 { return V(a.x - b.x, a.y - b.y); }
export function mul2(a: Vec2, k: number): Vec2 { return V(a.x * k, a.y * k); }
export function dot2(a: Vec2, b: Vec2): number { return a.x * b.x + a.y * b.y; }
export function cross2(a: Vec2, b: Vec2): number { return a.x * b.y - a.y * b.x; }
export function len2(a: Vec2): number { return Math.hypot(a.x, a.y); }
export function dist2(a: Vec2, b: Vec2): number { return Math.hypot(a.x - b.x, a.y - b.y); }
export function norm2(a: Vec2): Vec2 { const l = len2(a); return l > EPS ? V(a.x / l, a.y / l) : V(0, 0); }
export function perp2(a: Vec2): Vec2 { return V(-a.y, a.x); }
export function rot2(v: Vec2, ang: number, about: Vec2 = V(0, 0)): Vec2 {
  const c = Math.cos(ang), s = Math.sin(ang), x = v.x - about.x, y = v.y - about.y;
  return V(about.x + c * x - s * y, about.y + s * x + c * y);
}
export function lerp2(a: Vec2, b: Vec2, t: number): Vec2 { return V(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t); }
export function angleOf(v: Vec2): number { return F(v.x) && F(v.y) ? Math.atan2(v.y, v.x) : 0; }
export function normAngle(a: number): number { if (!F(a)) return 0; let r = a % PI2; if (r < 0) r += PI2; return r >= PI2 ? 0 : r; }
export function angleDiff(a: number, b: number): number { const d = normAngle(b - a); return d > Math.PI ? d - PI2 : d; }
export function eq2(a: Vec2, b: Vec2, tol: number = TOL): boolean { return ok2(a) && ok2(b) && dist2(a, b) <= tol; }
export function add3(a: Vec3, b: Vec3): Vec3 { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; }
export function sub3(a: Vec3, b: Vec3): Vec3 { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
export function mul3(a: Vec3, k: number): Vec3 { return { x: a.x * k, y: a.y * k, z: a.z * k }; }
export function dot3(a: Vec3, b: Vec3): number { return a.x * b.x + a.y * b.y + a.z * b.z; }
export function cross3(a: Vec3, b: Vec3): Vec3 { return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }; }
export function len3(a: Vec3): number { return Math.hypot(a.x, a.y, a.z); }
export function norm3(a: Vec3): Vec3 { const l = len3(a); return l > EPS ? mul3(a, 1 / l) : { x: 0, y: 0, z: 0 }; }
export function dist3(a: Vec3, b: Vec3): number { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }

export function segIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2, tol: number = TOL): { point: Vec2; t: number; u: number } | null {
  if (!ok2(a1) || !ok2(a2) || !ok2(b1) || !ok2(b2)) return null;
  const r = sub2(a2, a1), s = sub2(b2, b1), lr = len2(r), ls = len2(s);
  if (lr < EPS || ls < EPS) return null;
  const den = cross2(r, s);
  if (Math.abs(den) <= 1e-12 * lr * ls) return null;
  const q = sub2(b1, a1), t = cross2(q, s) / den, u = cross2(q, r) / den, tt = tol / lr, tu = tol / ls;
  if (t < -tt || t > 1 + tt || u < -tu || u > 1 + tu) return null;
  const tc = clamp(t, 0, 1);
  return { point: add2(a1, mul2(r, tc)), t: tc, u: clamp(u, 0, 1) };
}
export function lineIntersect(p1: Vec2, d1: Vec2, p2: Vec2, d2: Vec2): { point: Vec2; t: number; u: number } | null {
  if (!ok2(p1) || !ok2(d1) || !ok2(p2) || !ok2(d2)) return null;
  const l1 = len2(d1), l2 = len2(d2);
  if (l1 < EPS || l2 < EPS) return null;
  const den = cross2(d1, d2);
  if (Math.abs(den) <= 1e-12 * l1 * l2) return null;
  const q = sub2(p2, p1), t = cross2(q, d2) / den, u = cross2(q, d1) / den;
  return { point: add2(p1, mul2(d1, t)), t, u };
}
export function closestOnSeg(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; t: number; dist: number } {
  if (!ok2(p) || !ok2(a) || !ok2(b)) return { point: ok2(a) ? V(a.x, a.y) : V(0, 0), t: 0, dist: Infinity };
  const d = sub2(b, a), l2 = dot2(d, d), deg = l2 < EPS * EPS;
  const t = deg ? 0 : clamp(dot2(sub2(p, a), d) / l2, 0, 1), q = deg ? V(a.x, a.y) : add2(a, mul2(d, t));
  return { point: q, t, dist: dist2(p, q) };
}
export function segsCollinearOverlap(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2, tol: number = TOL): [Vec2, Vec2] | null {
  if (!ok2(a1) || !ok2(a2) || !ok2(b1) || !ok2(b2)) return null;
  const la = dist2(a1, a2);
  if (la < EPS) return null;
  const u = mul2(sub2(a2, a1), 1 / la);
  if (Math.abs(cross2(u, sub2(b1, a1))) > tol || Math.abs(cross2(u, sub2(b2, a1))) > tol) return null;
  const t1 = dot2(u, sub2(b1, a1)), t2 = dot2(u, sub2(b2, a1));
  const lo = Math.max(0, Math.min(t1, t2)), hi = Math.min(la, Math.max(t1, t2));
  return hi - lo > tol ? [add2(a1, mul2(u, lo)), add2(a1, mul2(u, hi))] : null;
}
export function polylineLength(pts: Vec2[], closed: boolean = false): number {
  let s = 0; const m = sc(pts, closed);
  for (let i = 0; i < m; i++) s += dist2(pts[i], pts[(i + 1) % pts.length]);
  return F(s) ? s : 0;
}
export function pointAtDistance(pts: Vec2[], d: number, closed: boolean = false): { point: Vec2; tangent: Vec2; segIndex: number } {
  const n = pts.length, m = sc(pts, closed), tot = polylineLength(pts, closed);
  if (!n || !(tot > EPS)) return { point: n && ok2(pts[0]) ? V(pts[0].x, pts[0].y) : V(0, 0), tangent: V(1, 0), segIndex: 0 };
  let x = F(d) ? d : 0; x = closed ? ((x % tot) + tot) % tot : clamp(x, 0, tot);
  let acc = 0, last = 0;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n], l = dist2(a, b);
    if (l < EPS) continue;
    last = i;
    if (x <= acc + l) return { point: lerp2(a, b, (x - acc) / l), tangent: mul2(sub2(b, a), 1 / l), segIndex: i };
    acc += l;
  }
  const a = pts[last], b = pts[(last + 1) % n];
  return { point: V(b.x, b.y), tangent: norm2(sub2(b, a)), segIndex: last };
}
export function projectOnPolyline(p: Vec2, pts: Vec2[], closed: boolean = false): { point: Vec2; dist: number; along: number; segIndex: number; normal: Vec2 } {
  const n = pts.length, m = sc(pts, closed);
  const none = { point: n && ok2(pts[0]) ? V(pts[0].x, pts[0].y) : V(0, 0), dist: n && ok2(p) && ok2(pts[0]) ? dist2(p, pts[0]) : Infinity, along: 0, segIndex: 0, normal: V(0, 1) };
  if (!m || !ok2(p)) return none;
  let best = -1, bd = Infinity, bp = V(0, 0), acc = 0, ba = 0;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n], c = closestOnSeg(p, a, b), l = dist2(a, b);
    if (c.dist < bd - 1e-12) { bd = c.dist; best = i; bp = c.point; ba = acc + c.t * l; }
    acc += l;
  }
  if (best < 0) return none;
  const tg = norm2(sub2(pts[(best + 1) % n], pts[best]));
  return { point: bp, dist: bd, along: ba, segIndex: best, normal: tg.x || tg.y ? perp2(tg) : V(0, 1) };
}
export function circleFrom3(a: Vec2, b: Vec2, c: Vec2): { center: Vec2; radius: number } | null {
  if (!ok2(a) || !ok2(b) || !ok2(c)) return null;
  const ab = sub2(b, a), ac = sub2(c, a), lab = len2(ab), lac = len2(ac);
  if (lab < EPS || lac < EPS) return null;
  const d = 2 * cross2(ab, ac);
  if (Math.abs(d) <= 1e-12 * lab * lac) return null;
  const ux = (ac.y * dot2(ab, ab) - ab.y * dot2(ac, ac)) / d, uy = (ab.x * dot2(ac, ac) - ac.x * dot2(ab, ab)) / d;
  return { center: V(a.x + ux, a.y + uy), radius: Math.hypot(ux, uy) };
}
export function circleCircleIntersect(c1: Vec2, r1: number, c2: Vec2, r2: number): Vec2[] {
  if (!ok2(c1) || !ok2(c2) || !(r1 > 0) || !(r2 > 0) || !F(r1) || !F(r2)) return [];
  const d = dist2(c1, c2);
  if (d < EPS || d > r1 + r2 + TOL || d < Math.abs(r1 - r2) - TOL) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h2 = r1 * r1 - a * a, h = h2 > 0 ? Math.sqrt(h2) : 0;
  const u = mul2(sub2(c2, c1), 1 / d), m = add2(c1, mul2(u, a));
  if (h < TOL) return [m];
  const n = perp2(u);
  return [add2(m, mul2(n, h)), sub2(m, mul2(n, h))];
}
export function segCircleIntersect(a: Vec2, b: Vec2, c: Vec2, r: number): { point: Vec2; t: number }[] {
  if (!ok2(a) || !ok2(b) || !ok2(c) || !(r > 0) || !F(r)) return [];
  const d = sub2(b, a), l = len2(d);
  if (l < EPS) return [];
  const f = sub2(a, c), h = Math.abs(cross2(d, f)) / l, t0 = -dot2(f, d) / (l * l), tt = TOL / l;
  if (h > r + TOL) return [];
  const w = h >= r - TOL ? 0 : Math.sqrt(r * r - h * h) / l;
  const ts = w === 0 ? [t0] : [t0 - w, t0 + w];
  return ts.filter(t => t >= -tt && t <= 1 + tt).map(t => { const k = clamp(t, 0, 1); return { point: add2(a, mul2(d, k)), t: k }; });
}
export function lineCircleTangents(p: Vec2, c: Vec2, r: number): Vec2[] {
  if (!ok2(p) || !ok2(c) || !(r > 0) || !F(r)) return [];
  const d = dist2(p, c);
  if (d < r - TOL) return [];
  if (d <= r + TOL) return [V(p.x, p.y)];
  const base = angleOf(sub2(p, c)), al = Math.acos(r / d);
  return [base + al, base - al].map(t => V(c.x + r * Math.cos(t), c.y + r * Math.sin(t)));
}
export function arcFromBulge(a: Vec2, b: Vec2, bulge: number): { center: Vec2; radius: number; start: number; end: number; ccw: boolean } | null {
  if (!ok2(a) || !ok2(b) || !F(bulge) || Math.abs(bulge) < EPS) return null;
  const c = dist2(a, b);
  if (c < EPS) return null;
  const n = perp2(mul2(sub2(b, a), 1 / c)), off = ((c / 2) * (1 - bulge * bulge)) / (2 * bulge);
  const center = add2(lerp2(a, b, 0.5), mul2(n, off)), radius = ((c / 2) * (1 + bulge * bulge)) / (2 * Math.abs(bulge));
  return { center, radius, start: angleOf(sub2(a, center)), end: angleOf(sub2(b, center)), ccw: bulge > 0 };
}
export function tessellateArc(c: Vec2, r: number, start: number, end: number, tol: number = 1e-3): Vec2[] {
  if (!ok2(c) || !(r > EPS) || !F(r) || !F(start) || !F(end)) return [];
  const sw = sweep(start, end), P = (t: number): Vec2 => V(c.x + r * Math.cos(t), c.y + r * Math.sin(t));
  if (sw === 0) return [P(start)];
  const tl = F(tol) && tol > 0 ? tol : 1e-3, step = tl >= r ? Math.PI / 2 : 2 * Math.acos(1 - tl / r);
  const n = Math.min(100000, Math.max(Math.ceil(sw / step), Math.ceil((8 * sw) / PI2), 1)), o: Vec2[] = [];
  for (let i = 0; i <= n; i++) o.push(P(start + (sw * i) / n));
  return o;
}
export function bulgePolyline(pts: Vec2[], bulges: number[] | undefined, closed: boolean, tol: number = 1e-3): Vec2[] {
  if (!pts.length || !pts.every(ok2)) return [];
  const n = pts.length;
  if (n < 2) return [V(pts[0].x, pts[0].y)];
  const m = closed ? n : n - 1, o: Vec2[] = [];
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n], bu = bulges ? bulges[i] : 0;
    o.push(V(a.x, a.y));
    const arc = bu && F(bu) ? arcFromBulge(a, b, bu) : null;
    if (arc) {
      const q = arc.ccw ? tessellateArc(arc.center, arc.radius, arc.start, arc.end, tol) : tessellateArc(arc.center, arc.radius, arc.end, arc.start, tol).reverse();
      for (let k = 1; k < q.length - 1; k++) o.push(q[k]);
    }
  }
  if (!closed) o.push(V(pts[n - 1].x, pts[n - 1].y));
  return o;
}
export function tessellateEllipse(c: Vec2, major: Vec2, ratio: number, start: number, end: number, tol: number = 1e-3): Vec2[] {
  const a = ok2(major) ? len2(major) : 0;
  if (!ok2(c) || !(a > EPS) || !(ratio > 0) || !F(ratio) || !F(start) || !F(end)) return [];
  const b = a * ratio, v = perp2(mul2(major, 1 / a));
  const P = (t: number): Vec2 => add2(c, add2(mul2(major, Math.cos(t)), mul2(v, b * Math.sin(t))));
  const sw = sweep(start, end);
  if (sw === 0) return [P(start)];
  const hi = Math.max(a, b), lo = Math.min(a, b), tl = F(tol) && tol > 0 ? tol : 1e-3;
  const dt = Math.sqrt(8 * tl * ((lo * lo) / hi)) / hi;
  const n = Math.min(100000, Math.max(Math.ceil(sw / dt), Math.ceil((8 * sw) / PI2), 1)), o: Vec2[] = [];
  for (let i = 0; i <= n; i++) o.push(P(start + (sw * i) / n));
  return o;
}
function span(n: number, p: number, u: number, k: number[]): number {
  if (u >= k[n]) return n - 1;
  if (u <= k[p]) return p;
  let lo = p, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (u < k[m]) hi = m; else lo = m; }
  return lo;
}
function basis(s: number, u: number, p: number, k: number[]): number[] {
  const N: number[] = [1], L: number[] = [], R: number[] = [];
  for (let j = 1; j <= p; j++) {
    L[j] = u - k[s + 1 - j]; R[j] = k[s + j] - u;
    let sv = 0;
    for (let r = 0; r < j; r++) { const d = R[r + 1] + L[j - r], t = d > 0 ? N[r] / d : 0; N[r] = sv + R[r + 1] * t; sv = L[j - r] * t; }
    N[j] = sv;
  }
  return N;
}
const clampedKnots = (n: number, p: number): number[] => {
  const k: number[] = [];
  for (let i = 0; i <= p; i++) k.push(0);
  for (let i = 1; i < n - p; i++) k.push(i);
  for (let i = 0; i <= p; i++) k.push(n - p);
  return k;
};
export function tessellateSpline(degree: number, ctrl: Vec2[], knots: number[], weights?: number[], closed: boolean = false, tol: number = 1e-3): Vec2[] {
  let p = Math.round(degree);
  if (!F(p) || p < 1 || p > 9 || !ctrl.length || !ctrl.every(ok2)) return [];
  if (ctrl.length === 1) return [V(ctrl[0].x, ctrl[0].y)];
  let P = ctrl.map(q => V(q.x, q.y)); p = Math.min(p, P.length - 1);
  let w: number[] = weights && weights.length === P.length && weights.every(x => F(x) && x > 0) ? weights.slice() : P.map(() => 1);
  let k: number[] = knots ? knots.slice() : [], n = P.length;
  if (!(k.length === n + p + 1 && k.every((x, i) => F(x) && (i === 0 || x >= k[i - 1])) && k[n] > k[p])) {
    if (closed) { P = P.concat(P.slice(0, p)); w = w.concat(w.slice(0, p)); n = P.length; k = Array.from({ length: n + p + 1 }, (_, i) => i); }
    else k = clampedKnots(n, p);
  }
  const H = P.map((q, i) => [q.x * w[i], q.y * w[i], w[i]]);
  const ev = (u: number): Vec2 => {
    const s = span(n, p, u, k), d: number[][] = [];
    for (let j = 0; j <= p; j++) d.push(H[s - p + j].slice());
    for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) {
      const i = s - p + j, den = k[i + p - r + 1] - k[i], al = den > EPS ? (u - k[i]) / den : 0;
      for (let q = 0; q < 3; q++) d[j][q] = (1 - al) * d[j - 1][q] + al * d[j][q];
    }
    const h = d[p];
    return h[2] > EPS ? V(h[0] / h[2], h[1] / h[2]) : V(h[0], h[1]);
  };
  const tl = F(tol) && tol > 0 ? tol : 1e-3, o: Vec2[] = [];
  const rec = (ua: number, pa: Vec2, ub: number, pb: Vec2, d: number): void => {
    const um = (ua + ub) / 2, pm = ev(um);
    if (d < 12 && dist2(pm, lerp2(pa, pb, 0.5)) > tl) { rec(ua, pa, um, pm, d + 1); rec(um, pm, ub, pb, d + 1); } else o.push(pb);
  };
  const us = Array.from(new Set(k.slice(p, n + 1))).sort((a, b) => a - b);
  let pa = ev(us[0]); o.push(pa);
  const m0 = Math.max(4, 2 * p);
  for (let i = 0; i + 1 < us.length; i++) {
    const ua = us[i], ub = us[i + 1];
    if (ub - ua < EPS) continue;
    let a = ua;
    for (let j = 1; j <= m0; j++) { const b = j === m0 ? ub : ua + ((ub - ua) * j) / m0, pb = ev(b); rec(a, pa, b, pb, 0); a = b; pa = pb; }
  }
  if (closed && o.length > 2 && eq2(o[0], o[o.length - 1])) o.pop();
  return o;
}
export function fitSplineThrough(pts: Vec2[], degree: number = 3): { degree: number; controlPoints: Vec2[]; knots: number[] } {
  const q: Vec2[] = [];
  for (const x of pts) if (ok2(x) && (!q.length || dist2(x, q[q.length - 1]) > EPS)) q.push(V(x.x, x.y));
  const n = q.length;
  if (n === 0) return { degree: 1, controlPoints: [], knots: [] };
  if (n === 1) return { degree: 1, controlPoints: [q[0], V(q[0].x, q[0].y)], knots: [0, 0, 1, 1] };
  const p = Math.max(1, Math.min(F(degree) ? Math.round(degree) : 3, 9, n - 1)), u: number[] = [0];
  for (let i = 1; i < n; i++) u.push(u[i - 1] + dist2(q[i], q[i - 1]));
  const L = u[n - 1];
  for (let i = 0; i < n; i++) u[i] = L > EPS ? u[i] / L : i / (n - 1);
  u[n - 1] = 1;
  const lin = { degree: 1, controlPoints: q, knots: [0, ...u, 1] };
  const k: number[] = [];
  for (let i = 0; i <= p; i++) k.push(0);
  for (let j = 1; j <= n - p - 1; j++) { let s = 0; for (let i = j; i <= j + p - 1; i++) s += u[i]; k.push(s / p); }
  for (let i = 0; i <= p; i++) k.push(1);
  const A: number[][] = [];
  for (let r = 0; r < n; r++) {
    const row: number[] = new Array<number>(n + 2).fill(0), s = span(n, p, u[r], k), N = basis(s, u[r], p, k);
    for (let j = 0; j <= p; j++) row[s - p + j] = N[j];
    row[n] = q[r].x; row[n + 1] = q[r].y; A.push(row);
  }
  for (let c = 0; c < n; c++) {
    let pv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[pv][c])) pv = r;
    if (Math.abs(A[pv][c]) < 1e-14) return lin;
    [A[c], A[pv]] = [A[pv], A[c]];
    for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; if (f !== 0) for (let cc = c; cc < n + 2; cc++) A[r][cc] -= f * A[c][cc]; }
  }
  const X: Vec2[] = new Array<Vec2>(n);
  for (let i = n - 1; i >= 0; i--) {
    let sx = A[i][n], sy = A[i][n + 1];
    for (let j = i + 1; j < n; j++) { sx -= A[i][j] * X[j].x; sy -= A[i][j] * X[j].y; }
    X[i] = V(sx / A[i][i], sy / A[i][i]);
  }
  return X.every(ok2) ? { degree: p, controlPoints: X, knots: k } : lin;
}
export function convexHull(pts: Vec2[]): Vec2[] {
  const s = pts.filter(ok2).map(p => V(p.x, p.y)).sort((a, b) => a.x - b.x || a.y - b.y), u: Vec2[] = [];
  for (const p of s) if (!u.length || p.x !== u[u.length - 1].x || p.y !== u[u.length - 1].y) u.push(p);
  if (u.length < 3) return u;
  const cr = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x), h: Vec2[] = [];
  for (const p of u) { while (h.length >= 2 && cr(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); }
  const t = h.length + 1;
  for (let i = u.length - 2; i >= 0; i--) { const p = u[i]; while (h.length >= t && cr(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); }
  h.pop();
  return h;
}
export function orientedBBox(pts: Vec2[]): { center: Vec2; axisU: Vec2; halfU: number; halfV: number } {
  const h = convexHull(pts), n = h.length;
  if (!n) return { center: V(0, 0), axisU: V(1, 0), halfU: 0, halfV: 0 };
  if (n === 1) return { center: V(h[0].x, h[0].y), axisU: V(1, 0), halfU: 0, halfV: 0 };
  if (n === 2) return { center: lerp2(h[0], h[1], 0.5), axisU: norm2(sub2(h[1], h[0])), halfU: dist2(h[0], h[1]) / 2, halfV: 0 };
  const H = (i: number): Vec2 => h[i % n];
  let j = 1, k = 1, l = 1, best = Infinity, res = { center: V(0, 0), axisU: V(1, 0), halfU: 0, halfV: 0 };
  for (let i = 0; i < n; i++) {
    const u = norm2(sub2(H(i + 1), H(i))), v = perp2(u);
    if (j < i + 1) j = i + 1;
    if (k < j) k = j;
    if (l < k) l = k;
    let g = 0; while (g++ < n && dot2(sub2(H(j + 1), H(j)), u) > 1e-12) j++;
    if (k < j) k = j;
    g = 0; while (g++ < n && dot2(sub2(H(k + 1), H(k)), v) > 1e-12) k++;
    if (l < k) l = k;
    g = 0; while (g++ < n && dot2(sub2(H(l + 1), H(l)), u) < -1e-12) l++;
    const minU = dot2(H(l), u), maxU = dot2(H(j), u), minV = dot2(H(i), v), maxV = dot2(H(k), v), w = maxU - minU, hh = maxV - minV;
    if (w * hh < best - 1e-12) { best = w * hh; res = { center: add2(mul2(u, (minU + maxU) / 2), mul2(v, (minV + maxV) / 2)), axisU: u, halfU: w / 2, halfV: hh / 2 }; }
  }
  return res;
}
export function bounds2(pts: Vec2[]): Box2 {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) if (ok2(p)) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  return x0 > x1 ? { min: V(0, 0), max: V(0, 0) } : { min: V(x0, y0), max: V(x1, y1) };
}
export function boxUnion(a: Box2, b: Box2): Box2 { return { min: V(Math.min(a.min.x, b.min.x), Math.min(a.min.y, b.min.y)), max: V(Math.max(a.max.x, b.max.x), Math.max(a.max.y, b.max.y)) }; }
export function boxContains(a: Box2, p: Vec2): boolean { return p.x >= a.min.x && p.x <= a.max.x && p.y >= a.min.y && p.y <= a.max.y; }
export function boxOverlaps(a: Box2, b: Box2): boolean { return a.min.x <= b.max.x && a.max.x >= b.min.x && a.min.y <= b.max.y && a.max.y >= b.min.y; }
export function boxInflate(a: Box2, d: number): Box2 { return { min: V(a.min.x - d, a.min.y - d), max: V(a.max.x + d, a.max.y + d) }; }

export const AFF_I: Affine2 = Object.freeze([1, 0, 0, 1, 0, 0]) as unknown as Affine2;
export function affMul(a: Affine2, b: Affine2): Affine2 {
  return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
}
export function affApply(m: Affine2, p: Vec2): Vec2 { return V(m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]); }
export function affInvert(m: Affine2): Affine2 | null {
  if (!m || m.length !== 6 || !m.every(F)) return null;
  const det = m[0] * m[3] - m[1] * m[2], sc2 = Math.max(Math.abs(m[0] * m[3]), Math.abs(m[1] * m[2]));
  if (Math.abs(det) <= 1e-12 * sc2 || sc2 === 0) return null;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
export function affTranslate(dx: number, dy: number): Affine2 { return [1, 0, 0, 1, dx, dy]; }
const about = (m: Affine2, o?: Vec2): Affine2 => (o ? affMul(affTranslate(o.x, o.y), affMul(m, affTranslate(-o.x, -o.y))) : m);
export function affRotate(ang: number, o?: Vec2): Affine2 { const c = Math.cos(ang), s = Math.sin(ang); return about([c, s, -s, c, 0, 0], o); }
export function affScale(sx: number, sy: number, o?: Vec2): Affine2 { return about([sx, 0, 0, sy, 0, 0], o); }
export function affMirror(a: Vec2, b: Vec2): Affine2 {
  const d = norm2(sub2(b, a));
  if (!ok2(a) || !ok2(b) || (!d.x && !d.y)) return [1, 0, 0, 1, 0, 0];
  const c = d.x * d.x - d.y * d.y, s = 2 * d.x * d.y;
  return about([c, s, s, -c, 0, 0], a);
}

export function m4Identity(): Mat4 { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
export function m4Mul(a: Mat4, b: Mat4): Mat4 {
  if (!a || !b || a.length !== 16 || b.length !== 16) return m4Identity();
  const o: number[] = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
export function m4Apply(m: Mat4, v: Vec3): Vec3 {
  if (!m || m.length !== 16) return { x: v.x, y: v.y, z: v.z };
  const w = m[3] * v.x + m[7] * v.y + m[11] * v.z + m[15], k = Math.abs(w) > EPS && w !== 1 ? 1 / w : 1;
  return { x: (m[0] * v.x + m[4] * v.y + m[8] * v.z + m[12]) * k, y: (m[1] * v.x + m[5] * v.y + m[9] * v.z + m[13]) * k, z: (m[2] * v.x + m[6] * v.y + m[10] * v.z + m[14]) * k };
}
export function m4Invert(m: Mat4): Mat4 | null {
  if (!m || m.length !== 16 || !m.every(F)) return null;
  const mx = Math.max(...m.map(Math.abs));
  if (mx === 0) return null;
  const a: number[][] = [];
  for (let r = 0; r < 4; r++) { const row: number[] = []; for (let c = 0; c < 4; c++) row.push(m[c * 4 + r]); for (let c = 0; c < 4; c++) row.push(r === c ? 1 : 0); a.push(row); }
  for (let c = 0; c < 4; c++) {
    let pv = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[pv][c])) pv = r;
    if (Math.abs(a[pv][c]) < 1e-12 * mx) return null;
    [a[c], a[pv]] = [a[pv], a[c]];
    const d = a[c][c];
    for (let k = 0; k < 8; k++) a[c][k] /= d;
    for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r][c]; if (f !== 0) for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k]; }
  }
  const o: number[] = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = a[r][4 + c];
  return o;
}
export function m4FromTRS(t: Vec3, rotZ: number, s: Vec3 = { x: 1, y: 1, z: 1 }): Mat4 {
  const c = Math.cos(rotZ), n = Math.sin(rotZ);
  return [c * s.x, n * s.x, 0, 0, -n * s.y, c * s.y, 0, 0, 0, 0, s.z, 0, t.x, t.y, t.z, 1];
}

export interface SpatialIndex<T> { insert(box: Box2, item: T): void; remove(item: T): boolean; search(box: Box2): T[]; nearest(p: Vec2, max?: number, filter?: (t: T) => boolean): T[]; clear(): void; readonly size: number }
interface Ent<T> { item: T; box: Box2; seq: number; keys: number[] | null }
export function createSpatialIndex<T>(cellSize?: number): SpatialIndex<T> {
  const fixed = cellSize !== undefined && F(cellSize) && cellSize > 0;
  let cell = fixed ? (cellSize as number) : 0, seq = 0, bb: Box2 | null = null;
  const ents = new Map<T, Ent<T>>(), cells = new Map<number, Set<Ent<T>>>(), big = new Set<Ent<T>>();
  const OFF = 33554432, M = 67108864, ci = (v: number): number => clamp(Math.floor(v / cell), -OFF, OFF - 1), key = (x: number, y: number): number => (x + OFF) * M + (y + OFF);
  const okBox = (b: Box2): boolean => !!b && ok2(b.min) && ok2(b.max);
  const norm = (b: Box2): Box2 => ({ min: V(Math.min(b.min.x, b.max.x), Math.min(b.min.y, b.max.y)), max: V(Math.max(b.min.x, b.max.x), Math.max(b.min.y, b.max.y)) });
  const place = (e: Ent<T>): void => {
    const x0 = ci(e.box.min.x), x1 = ci(e.box.max.x), y0 = ci(e.box.min.y), y1 = ci(e.box.max.y);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) { big.add(e); e.keys = null; return; }
    e.keys = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = key(x, y); let s = cells.get(k);
      if (!s) { s = new Set(); cells.set(k, s); }
      s.add(e); e.keys.push(k);
    }
  };
  const unplace = (e: Ent<T>): void => {
    if (!e.keys) { big.delete(e); return; }
    for (const k of e.keys) { const s = cells.get(k); if (s) { s.delete(e); if (!s.size) cells.delete(k); } }
    e.keys = null;
  };
  const arm = (): void => {
    if (cell) return;
    let sum = 0, bx: Box2 | null = null;
    for (const e of ents.values()) { sum += Math.max(e.box.max.x - e.box.min.x, e.box.max.y - e.box.min.y); bx = bx ? boxUnion(bx, e.box) : e.box; }
    const n = ents.size;
    const ext = bx ? Math.max(bx.max.x - bx.min.x, bx.max.y - bx.min.y) : 0, c = Math.max((2 * sum) / Math.max(n, 1), ext / Math.sqrt(Math.max(n, 1)));
    cell = F(c) && c > 0 ? c : 1;
    for (const e of ents.values()) place(e);
  };
  const ordered = (es: Iterable<Ent<T>>): T[] => Array.from(es).sort((a, b) => a.seq - b.seq).map(e => e.item);
  const bd = (b: Box2, p: Vec2): number => Math.hypot(Math.max(b.min.x - p.x, 0, p.x - b.max.x), Math.max(b.min.y - p.y, 0, p.y - b.max.y));
  const self: SpatialIndex<T> = {
    insert(box, item) {
      if (!okBox(box)) return;
      if (ents.has(item)) self.remove(item);
      const e: Ent<T> = { item, box: norm(box), seq: seq++, keys: null };
      ents.set(item, e); bb = bb ? boxUnion(bb, e.box) : e.box;
      if (cell) place(e); else if (ents.size >= 1000) arm();
    },
    remove(item) { const e = ents.get(item); if (!e) return false; unplace(e); ents.delete(item); return true; },
    search(box) {
      if (!okBox(box) || !ents.size) return [];
      arm();
      const q = norm(box), x0 = ci(q.min.x), x1 = ci(q.max.x), y0 = ci(q.min.y), y1 = ci(q.max.y), out = new Set<Ent<T>>();
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4 * ents.size + 64) { for (const e of ents.values()) if (boxOverlaps(e.box, q)) out.add(e); return ordered(out); }
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const s = cells.get(key(x, y)); if (s) for (const e of s) if (boxOverlaps(e.box, q)) out.add(e); }
      for (const e of big) if (boxOverlaps(e.box, q)) out.add(e);
      return ordered(out);
    },
    nearest(p, max = Infinity, filter) {
      if (!ok2(p) || !ents.size || !(max >= 0)) return [];
      arm();
      const found: { e: Ent<T>; d: number }[] = [], seen = new Set<Ent<T>>();
      const see = (e: Ent<T>): void => {
        if (seen.has(e)) return; seen.add(e);
        const d = bd(e.box, p);
        if (d <= max && (!filter || filter(e.item))) found.push({ e, d });
      };
      const b = bb as Box2, R = Math.ceil(Math.max(Math.abs(p.x - b.min.x), Math.abs(p.x - b.max.x), Math.abs(p.y - b.min.y), Math.abs(p.y - b.max.y)) / cell) + 1;
      if ((2 * R + 1) * (2 * R + 1) > 4 * ents.size + 64) for (const e of ents.values()) see(e);
      else {
        for (const e of big) see(e);
        const cx = ci(p.x), cy = ci(p.y), at = (x: number, y: number): void => { const s = cells.get(key(x, y)); if (s) for (const e of s) see(e); };
        for (let r = 0; r <= R; r++) {
          if (r === 0) at(cx, cy);
          else {
            for (let dx = -r; dx <= r; dx++) { at(cx + dx, cy - r); at(cx + dx, cy + r); }
            for (let dy = -r + 1; dy <= r - 1; dy++) { at(cx - r, cy + dy); at(cx + r, cy + dy); }
          }
          const edge = r * cell;
          if (F(max) ? edge > max : found.length > 0 && edge > Math.min(...found.map(f => f.d)) + EPS) break;
        }
      }
      found.sort((a, c) => a.d - c.d || a.e.seq - c.e.seq);
      const lim = F(max) || !found.length ? Infinity : found[0].d + EPS;
      return found.filter(f => f.d <= lim).map(f => f.e.item);
    },
    clear() { ents.clear(); cells.clear(); big.clear(); seq = 0; bb = null; if (!fixed) cell = 0; },
    get size() { return ents.size; },
  };
  return self;
}

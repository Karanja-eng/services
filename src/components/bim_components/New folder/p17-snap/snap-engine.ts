import type { Box2, DrawEntity, DrawStyle, Id, SnapFn, SnapResult, Vec2 } from './bim-contract';
import { add2, arcFromBulge, bounds2, bulgePolyline, circleCircleIntersect, closestOnSeg, createSpatialIndex, cross2, dist2, dot2, lerp2, lineCircleTangents, lineIntersect, mul2, norm2, pointAtDistance, polylineLength, segCircleIntersect, segIntersect, sub2, tessellateEllipse, tessellateSpline } from './geom-core';

export type SnapKey = 'endpoint' | 'midpoint' | 'center' | 'quadrant' | 'node' | 'intersection' | 'apparent' | 'perpendicular' | 'tangent' | 'nearest' | 'extension' | 'parallel' | 'polar' | 'ortho' | 'tracking' | 'grid';
type Kind = SnapResult['kind'];
export type SnapModes = Record<SnapKey, boolean> & { polarIncrements: number[] };
export interface GridLike { snapPoint(p: Vec2): Vec2 }
export interface SnapOptions { aperturePx?: number; markerPx?: number; pxToWorld?: number; modes?: Partial<SnapModes>; priority?: SnapKey[]; grid?: GridLike | null; filter?: (e: DrawEntity) => boolean }
export interface SnapEngine {
  setEntities(e: DrawEntity[]): void; updateEntity(e: DrawEntity): void; removeEntity(id: Id): void; setModes(p: Partial<SnapModes>): void;
  setView(v: { pxToWorld: number; origin: Vec2 }): void; setGrid(g: GridLike | null): void; snap: SnapFn; acquire(p: Vec2): boolean; clearTracking(): void; dispose(): void;
}
export const DEFAULT_PRIORITY: SnapKey[] = ['endpoint', 'intersection', 'apparent', 'midpoint', 'center', 'quadrant', 'node', 'perpendicular', 'tangent', 'nearest', 'extension', 'parallel', 'polar', 'ortho', 'tracking', 'grid'];
export const DEFAULT_MODES: SnapModes = { endpoint: true, midpoint: true, center: true, quadrant: true, node: true, intersection: true, apparent: false, perpendicular: true, tangent: true, nearest: false, extension: true, parallel: true, polar: false, ortho: false, tracking: true, grid: false, polarIncrements: [45] };

interface Arc { c: Vec2; r: number; s: number; e: number; full: boolean }
type Ext = { p: Vec2; d: Vec2 } | { p: Vec2; arc: Arc; dir: 1 | -1; ang: number };
interface Geo { segs: [Vec2, Vec2][]; arcs: Arc[]; ends: Vec2[]; mids: Vec2[]; centers: Vec2[]; quads: Vec2[]; nodes: Vec2[]; ext: Ext[] }
interface Slot { e: DrawEntity; box: Box2; g?: Geo }
interface Prim { id: Id; s?: [Vec2, Vec2]; a?: Arc }
interface Cand { p: Vec2; kind: Kind; mode: SnapKey; d: number; id?: Id; label?: string; gd?: () => DrawEntity[] }
const TAU = Math.PI * 2, HP = Math.PI / 180, HV: Vec2[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }];
const ACQ = new Set<Kind>(['endpoint', 'midpoint', 'center', 'quadrant', 'node', 'intersection']);
const LBL: Record<string, string> = { endpoint: 'Endpoint', midpoint: 'Midpoint', center: 'Center', quadrant: 'Quadrant', node: 'Node', intersection: 'Intersection', perpendicular: 'Perpendicular', tangent: 'Tangent', nearest: 'Nearest', extension: 'Extension', parallel: 'Parallel', grid: 'Grid' };
const na = (a: number) => ((a % TAU) + TAU) % TAU;
const fin = (p: Vec2) => Number.isFinite(p.x) && Number.isFinite(p.y);
const pt = (c: Vec2, r: number, t: number): Vec2 => ({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) });
const ang = (c: Vec2, p: Vec2) => Math.atan2(p.y - c.y, p.x - c.x);
const inSpan = (a: Arc, t: number) => a.full || na(t - a.s) <= na(a.e - a.s) + 1e-9;
const mkArc = (c: Vec2, r: number, s: number, e: number): Arc => ({ c, r, s, e, full: na(e - s) < 1e-12 });
const ad = (v: Vec2) => +(na(Math.atan2(v.y, v.x)) / HP).toFixed(3);
const nearArc = (a: Arc, p: Vec2): Vec2 => { const t = ang(a.c, p); if (inSpan(a, t)) return pt(a.c, a.r, t); const s = pt(a.c, a.r, a.s), e = pt(a.c, a.r, a.e); return dist2(p, s) <= dist2(p, e) ? s : e };
const sty = (dash: boolean): DrawStyle => ({ layer: '_SNAP', color: '#00e676', lineweight: 0.25, linetype: dash ? 'dashed' : 'continuous' });
const dirs = (m: SnapModes): Vec2[] => { const s = new Set<number>([0, 90]); if (m.polar) for (const i of m.polarIncrements) if (i > 0 && Number.isFinite(i)) for (let k = 0; k * i < 180 - 1e-9 && k < 720; k++) s.add(+(k * i).toFixed(6)); return [...s].sort((a, b) => a - b).map(d => ({ x: Math.cos(d * HP), y: Math.sin(d * HP) })) };

const addArc = (g: Geo, a: Arc) => { g.arcs.push(a); g.centers.push(a.c); for (let k = 0; k < 4; k++) if (inSpan(a, k * Math.PI / 2)) g.quads.push(pt(a.c, a.r, k * Math.PI / 2)); if (!a.full) g.mids.push(pt(a.c, a.r, a.s + na(a.e - a.s) / 2)) };
const ex = (g: Geo, a: Arc, atEnd: boolean) => { g.ext.push({ p: pt(a.c, a.r, atEnd ? a.e : a.s), arc: a, dir: atEnd ? 1 : -1, ang: atEnd ? a.e : a.s }) };
function chain(g: Geo, p: Vec2[], bg: number[] | undefined, closed: boolean): void {
  const n = p.length; if (!n) return;
  for (const q of p) g.ends.push(q);
  if (n === 1) return;
  const m = closed && n > 2 ? n : n - 1, open = !closed;
  for (let i = 0; i < m; i++) {
    const a = p[i], b = p[(i + 1) % n], k = bg?.[i] ?? 0, r = Math.abs(k) > 1e-9 ? arcFromBulge(a, b, k) : null;
    if (r) { const A = r.ccw ? mkArc(r.center, r.radius, r.start, r.end) : mkArc(r.center, r.radius, r.end, r.start); addArc(g, A); if (open && i === 0) ex(g, A, !r.ccw); if (open && i === m - 1) ex(g, A, r.ccw) }
    else if (dist2(a, b) > 1e-12) { g.segs.push([a, b]); g.mids.push(lerp2(a, b, 0.5)); if (open && i === 0) g.ext.push({ p: a, d: norm2(sub2(a, b)) }); if (open && i === m - 1) g.ext.push({ p: b, d: norm2(sub2(b, a)) }) }
  }
}
function sampled(g: Geo, p: Vec2[], closed: boolean): void {
  const n = p.length; if (n < 2) return;
  for (let i = 0; i < n - 1; i++) if (dist2(p[i], p[i + 1]) > 1e-12) g.segs.push([p[i], p[i + 1]]);
  if (closed) { if (dist2(p[n - 1], p[0]) > 1e-12) g.segs.push([p[n - 1], p[0]]) } else { g.ends.push(p[0], p[n - 1]); g.mids.push(pointAtDistance(p, polylineLength(p, false) / 2, false).point) }
}
function build(e: DrawEntity, g: Geo, d: number): void {
  switch (e.type) {
    case 'line': chain(g, [e.a, e.b], undefined, false); break;
    case 'polyline': chain(g, e.points, e.bulges, e.closed); break;
    case 'arc': if (e.radius > 0) { const a = mkArc(e.center, e.radius, e.start, e.end); addArc(g, a); g.ends.push(pt(a.c, a.r, a.s), pt(a.c, a.r, a.e)); ex(g, a, false); ex(g, a, true) } break;
    case 'circle': if (e.radius > 0) addArc(g, { c: e.center, r: e.radius, s: 0, e: TAU, full: true }); break;
    case 'ellipse': {
      const sp = Math.abs(e.end - e.start), f = sp < 1e-12 || sp >= TAU - 1e-9, mi = { x: -e.major.y * e.ratio, y: e.major.x * e.ratio };
      g.centers.push(e.center); sampled(g, tessellateEllipse(e.center, e.major, e.ratio, e.start, e.end), f);
      if (f) g.quads.push(add2(e.center, e.major), sub2(e.center, e.major), add2(e.center, mi), sub2(e.center, mi)); break;
    }
    case 'spline': sampled(g, tessellateSpline(e.degree, e.controlPoints, e.knots, e.weights, e.closed), e.closed); break;
    case 'text': case 'insert': g.nodes.push(e.position); break;
    case 'hatch': for (const pg of e.polygons) for (const r of [pg.outer, ...pg.holes]) chain(g, r, undefined, true); break;
    case 'dimension': g.nodes.push(...e.defPoints); if (d < 3) for (const c of e.graphics) build(c, g, d + 1); break;
    case 'leader': chain(g, e.points, undefined, false); break;
  }
}
const geoOf = (e: DrawEntity): Geo => { const g: Geo = { segs: [], arcs: [], ends: [], mids: [], centers: [], quads: [], nodes: [], ext: [] }; try { build(e, g, 0) } catch { /* bad geometry: keep partial */ } return g };
function boxOf(e: DrawEntity): Box2 | null {
  let p: Vec2[] = [];
  try {
    switch (e.type) {
      case 'line': p = [e.a, e.b]; break;
      case 'polyline': p = e.bulges?.some(Boolean) ? bulgePolyline(e.points, e.bulges, e.closed) : e.points; break;
      case 'arc': { const a = mkArc(e.center, e.radius, e.start, e.end); p = [pt(a.c, a.r, a.s), pt(a.c, a.r, a.e)]; for (let k = 0; k < 4; k++) if (inSpan(a, k * Math.PI / 2)) p.push(pt(a.c, a.r, k * Math.PI / 2)); break }
      case 'circle': p = [{ x: e.center.x - e.radius, y: e.center.y - e.radius }, { x: e.center.x + e.radius, y: e.center.y + e.radius }]; break;
      case 'ellipse': { const r = Math.hypot(e.major.x, e.major.y); p = [{ x: e.center.x - r, y: e.center.y - r }, { x: e.center.x + r, y: e.center.y + r }]; break }
      case 'spline': p = e.controlPoints; break;
      case 'text': case 'insert': p = [e.position]; break;
      case 'hatch': p = e.polygons.flatMap(g => g.outer); break;
      case 'dimension': p = [...e.defPoints, e.textPosition]; for (const c of e.graphics) { const b = boxOf(c); if (b) p.push(b.min, b.max) } break;
      case 'leader': p = e.points; break;
    }
    if (!p.length) return null;
    const b = bounds2(p); return Number.isFinite(b.min.x + b.min.y + b.max.x + b.max.y) ? b : null;
  } catch { return null }
}
const ix = (A: Prim, B: Prim, re: boolean, ap: boolean): [Vec2, boolean][] => {
  const o: [Vec2, boolean][] = [];
  if (A.s && B.s) {
    const r = re ? segIntersect(A.s[0], A.s[1], B.s[0], B.s[1]) : null;
    if (r) o.push([r.point, false]); else if (ap) { const q = lineIntersect(A.s[0], sub2(A.s[1], A.s[0]), B.s[0], sub2(B.s[1], B.s[0])); if (q) o.push([q.point, true]) }
  } else if (re) {
    if (A.a && B.a) { for (const q of circleCircleIntersect(A.a.c, A.a.r, B.a.c, B.a.r)) if (inSpan(A.a, ang(A.a.c, q)) && inSpan(B.a, ang(B.a.c, q))) o.push([q, false]) }
    else { const S = A.s ?? B.s, C = A.a ?? B.a; if (S && C) for (const q of segCircleIntersect(S[0], S[1], C.c, C.r)) if (closestOnSeg(q.point, S[0], S[1]).dist < 1e-6 && inSpan(C, ang(C.c, q.point))) o.push([q.point, false]) }
  }
  return o;
};

export function createSnapEngine(opts: SnapOptions = {}): SnapEngine {
  const merge = (b: SnapModes, p: Partial<SnapModes>): SnapModes => ({ ...b, ...p, polarIncrements: [...(p.polarIncrements ?? b.polarIncrements)] });
  let m = merge(DEFAULT_MODES, opts.modes ?? {}), grid: GridLike | null = opts.grid ?? null, ppx = opts.pxToWorld ?? 1, disposed = false, idx = createSpatialIndex<Id>(1), n = 0;
  let td = dirs(m), acq: { p: Vec2; ext: Ext[] }[] = [], par: { d: Vec2; id: Id } | null = null;
  const slots = new Map<Id, Slot>(), pri = new Map<SnapKey, number>((opts.priority ?? DEFAULT_PRIORITY).map((k, i): [SnapKey, number] => [k, i]));
  const rk = (k: SnapKey) => pri.get(k) ?? 99, better = (c: Cand, b: Cand) => rk(c.mode) < rk(b.mode) || (rk(c.mode) === rk(b.mode) && c.d < b.d);
  const K = () => (ppx > 0 && Number.isFinite(ppx) ? ppx : 1), W = () => (opts.aperturePx ?? 12) * K();
  const L = (a: Vec2, b: Vec2, dash = false): DrawEntity => ({ id: `_snap${n++}`, style: sty(dash), type: 'line', a, b });
  const PL = (points: Vec2[], closed = true): DrawEntity => ({ id: `_snap${n++}`, style: sty(false), type: 'polyline', points, closed });
  const CI = (center: Vec2, radius: number): DrawEntity => ({ id: `_snap${n++}`, style: sty(false), type: 'circle', center, radius });
  const X = (p: Vec2, s: number): DrawEntity[] => [L({ x: p.x - s, y: p.y }, { x: p.x + s, y: p.y }), L({ x: p.x, y: p.y - s }, { x: p.x, y: p.y + s })];
  const marker = (k: Kind, p: Vec2, s: number): DrawEntity[] => {
    const q = (x: number, y: number): Vec2 => ({ x: p.x + x * s, y: p.y + y * s });
    switch (k) {
      case 'endpoint': return [PL([q(-1, -1), q(1, -1), q(1, 1), q(-1, 1)])];
      case 'midpoint': return [PL([q(-1, -0.8), q(1, -0.8), q(0, 1)])];
      case 'center': return [CI(p, s)];
      case 'quadrant': return [PL([q(0, -1.2), q(1.2, 0), q(0, 1.2), q(-1.2, 0)])];
      case 'node': return [CI(p, s), L(q(-1, -1), q(1, 1)), L(q(-1, 1), q(1, -1))];
      case 'intersection': return [L(q(-1, -1), q(1, 1)), L(q(-1, 1), q(1, -1))];
      case 'perpendicular': return [L(q(-1, -1), q(1, -1)), L(q(0, -1), q(0, 1)), PL([q(0, -0.4), q(0.4, -0.4), q(0.4, -1)], false)];
      case 'tangent': return [CI(q(0, 0.4), s * 0.6), L(q(-1, -0.2), q(1, -0.2))];
      case 'nearest': return [PL([q(-1, 1), q(1, 1), q(-1, -1), q(1, -1)])];
      case 'parallel': return [L(q(-1, -0.4), q(1, 0.6)), L(q(-1, -1), q(1, 0))];
      case 'extension': case 'polar': return X(p, s);
      default: return [];
    }
  };
  const put = (e: DrawEntity, b: Box2) => { slots.set(e.id, { e, box: b }); idx.insert(b, e.id) };
  const del = (id: Id) => { if (slots.delete(id)) idx.remove(id) };
  const near = (p: Vec2, r: number): [Id, Geo][] => {
    const seen = new Set<Id>(), o: [Id, Geo][] = [];
    for (const id of idx.search({ min: { x: p.x - r, y: p.y - r }, max: { x: p.x + r, y: p.y + r } })) {
      if (seen.has(id)) continue; seen.add(id);
      const s = slots.get(id); if (!s) continue; const b = s.box;
      if (b.max.x < p.x - r || b.min.x > p.x + r || b.max.y < p.y - r || b.min.y > p.y + r) continue;
      o.push([id, s.g ??= geoOf(s.e)]);
    }
    return o.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  };
  const objects = (raw: Vec2, f: Vec2 | undefined, w: number, cs: Cand[]): void => {
    const H = near(raw, w);
    const O = (p: Vec2, kind: Kind, id: Id) => { const d = dist2(raw, p); if (d <= w) cs.push({ p, kind, mode: kind as SnapKey, d, id, label: LBL[kind] }) };
    for (const [id, g] of H) {
      if (m.endpoint) for (const p of g.ends) O(p, 'endpoint', id);
      if (m.midpoint) for (const p of g.mids) O(p, 'midpoint', id);
      if (m.center) for (const p of g.centers) O(p, 'center', id);
      if (m.quadrant) for (const p of g.quads) O(p, 'quadrant', id);
      if (m.node) for (const p of g.nodes) O(p, 'node', id);
      if (m.nearest) {
        for (const [a, b] of g.segs) { const c = closestOnSeg(raw, a, b); if (c.dist <= w) cs.push({ p: c.point, kind: 'nearest', mode: 'nearest', d: c.dist, id, label: 'Nearest' }) }
        for (const a of g.arcs) O(nearArc(a, raw), 'nearest', id);
      }
      if (f && m.perpendicular) {
        for (const [a, b] of g.segs) { const v = sub2(b, a), l = dot2(v, v); if (l > 1e-18) { const u = dot2(sub2(f, a), v) / l; if (u >= 0 && u <= 1) O(lerp2(a, b, u), 'perpendicular', id) } }
        for (const a of g.arcs) if (dist2(a.c, f) > 1e-9) { const t = ang(a.c, f); for (const q of [t, t + Math.PI]) if (inSpan(a, q)) O(pt(a.c, a.r, q), 'perpendicular', id) }
      }
      if (f && m.tangent) for (const a of g.arcs) if (dist2(a.c, f) > a.r) for (const q of lineCircleTangents(f, a.c, a.r)) if (inSpan(a, ang(a.c, q))) O(q, 'tangent', id);
    }
    if (m.intersection || m.apparent) {
      const R = m.apparent ? w * 10 : w, pr: Prim[] = [];
      for (const [id, g] of m.apparent ? near(raw, R) : H) {
        for (const s of g.segs) if (closestOnSeg(raw, s[0], s[1]).dist <= R) pr.push({ id, s });
        for (const a of g.arcs) if (dist2(raw, nearArc(a, raw)) <= R) pr.push({ id, a });
        if (pr.length > 64) break;
      }
      for (let i = 0; i < pr.length; i++) for (let j = i + 1; j < pr.length; j++) {
        const A = pr[i], B = pr[j]; if (A.id === B.id) continue;
        for (const [p, e] of ix(A, B, m.intersection, m.apparent)) { const d = dist2(raw, p); if (d <= w) cs.push({ p, kind: 'intersection', mode: e ? 'apparent' : 'intersection', d, id: A.id, label: e ? 'Apparent intersection' : 'Intersection' }) }
      }
    }
  };
  const snap: SnapFn = (r0, f0) => {
    n = 0;
    const raw = fin(r0) ? r0 : { x: 0, y: 0 }, f = f0 && fin(f0) ? f0 : undefined;
    if (disposed) return { point: raw, kind: 'none', guides: [] };
    const w = W(), s = (opts.markerPx ?? 6) * K(), cs: Cand[] = [];
    const P = (p: Vec2, kind: Kind, mode: SnapKey, d: number, id?: Id, label?: string, gd?: () => DrawEntity[]) => { if (Number.isFinite(d) && fin(p)) cs.push({ p, kind, mode, d, id, label, gd }) };
    objects(raw, f, w, cs);
    if (m.extension) for (const a of acq) for (const x of a.ext) {
      if ('d' in x) { const v = sub2(raw, x.p), t = dot2(v, x.d), q = Math.abs(cross2(v, x.d)); if (t > 0 && q <= w) { const p = add2(x.p, mul2(x.d, t)); P(p, 'extension', 'extension', q, undefined, `Extension: ${t.toFixed(3)}<${ad(x.d)}°`, () => [L(x.p, p, true)]) } }
      else { const A = x.arc, t = ang(A.c, raw), off = x.dir === 1 ? na(t - x.ang) : na(x.ang - t), q = Math.abs(dist2(A.c, raw) - A.r); if (q <= w && off > 1e-9 && off < Math.PI) { const p = pt(A.c, A.r, t); P(p, 'extension', 'extension', q, undefined, `Extension: ${(off * A.r).toFixed(3)}`, () => [{ id: `_snap${n++}`, style: sty(true), type: 'arc', center: A.c, radius: A.r, start: x.dir === 1 ? x.ang : t, end: x.dir === 1 ? t : x.ang }]) } }
    }
    if (f && m.parallel && par) { const v = sub2(raw, f), t = dot2(v, par.d), q = Math.abs(cross2(v, par.d)); if (q <= w && Math.abs(t) > 1e-9) { const p = add2(f, mul2(par.d, t)); P(p, 'parallel', 'parallel', q, par.id, 'Parallel', () => [L(f, p, true)]) } }
    if (f && m.polar && !m.ortho) {
      const v = sub2(raw, f), a = Math.atan2(v.y, v.x) / HP;
      if (Math.hypot(v.x, v.y) > 1e-9) for (const inc of m.polarIncrements) {
        if (!(inc > 0)) continue;
        const t = Math.round(a / inc) * inc * HP, u = { x: Math.cos(t), y: Math.sin(t) }, pr = dot2(v, u), q = Math.abs(cross2(v, u));
        if (pr > 1e-9 && q <= w) { const p = add2(f, mul2(u, pr)); P(p, 'polar', 'polar', q, undefined, `Polar: ${ad(u)}°<${pr.toFixed(3)}`, () => [L(f, p, true)]) }
      }
    }
    if (f && m.ortho) {
      const v = sub2(raw, f), hz = Math.abs(v.x) >= Math.abs(v.y), gp = m.grid && grid ? grid.snapPoint(raw) : null;
      const p = hz ? { x: gp && fin(gp) ? gp.x : raw.x, y: f.y } : { x: f.x, y: gp && fin(gp) ? gp.y : raw.y };
      P(p, 'ortho', 'ortho', 0, undefined, `Ortho: ${(hz ? Math.abs(p.x - f.x) : Math.abs(p.y - f.y)).toFixed(3)}<${hz ? (p.x >= f.x ? 0 : 180) : (p.y >= f.y ? 90 : 270)}°`);
    }
    if (m.tracking) {
      const ls: { p: Vec2; d: Vec2; s: number; q: number }[] = [];
      acq.forEach((a, i) => { for (const d of td) { const q = Math.abs(cross2(sub2(raw, a.p), d)); if (q <= w) ls.push({ p: a.p, d, s: i, q }) } });
      if (f && (m.polar || m.ortho)) for (const d of m.ortho ? HV : td) { const q = Math.abs(cross2(sub2(raw, f), d)); if (q <= w) ls.push({ p: f, d, s: -1, q }) }
      for (const l of ls) if (l.s >= 0) { const p = add2(l.p, mul2(l.d, dot2(sub2(raw, l.p), l.d))); P(p, 'polar', 'tracking', l.q, undefined, `Tracking: ${ad(sub2(p, l.p))}°<${dist2(p, l.p).toFixed(3)}`, () => [L(l.p, p, true)]) }
      for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
        const A = ls[i], B = ls[j]; if (A.s === B.s) continue;
        const r = lineIntersect(A.p, A.d, B.p, B.d);
        if (r && dist2(raw, r.point) <= w) P(r.point, 'intersection', 'intersection', dist2(raw, r.point), undefined, 'Tracking intersection', () => [L(A.p, r.point, true), L(B.p, r.point, true)]);
      }
    }
    if (m.grid && grid) { const g = grid.snapPoint(raw); if (fin(g)) P(g, 'grid', 'grid', dist2(raw, g), undefined, 'Grid') }
    let b: Cand | undefined;
    for (const c of cs) if (!b || better(c, b)) b = c;
    const marks = acq.flatMap(a => X(a.p, s * 0.6));
    if (!b) return { point: raw, kind: 'none', guides: marks };
    return { point: b.p, kind: b.kind, guides: [...marker(b.kind, b.p, s), ...(b.gd ? b.gd() : []), ...marks], ...(b.id !== undefined ? { entityId: b.id } : {}), ...(b.label ? { label: b.label } : {}) };
  };
  return {
    setEntities(list) {
      const bx: [DrawEntity, Box2][] = []; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const e of list) { if (opts.filter && !opts.filter(e)) continue; const b = boxOf(e); if (!b) continue; bx.push([e, b]); x0 = Math.min(x0, b.min.x); y0 = Math.min(y0, b.min.y); x1 = Math.max(x1, b.max.x); y1 = Math.max(y1, b.max.y) }
      const ext = Math.max(x1 - x0, y1 - y0);
      idx.clear(); idx = createSpatialIndex<Id>(Number.isFinite(ext) && ext > 0 ? (ext / Math.max(8, Math.sqrt(bx.length))) * 2 : 1);
      slots.clear(); acq = []; par = null;
      for (const [e, b] of bx) put(e, b);
    },
    updateEntity(e) { del(e.id); if (opts.filter && !opts.filter(e)) return; const b = boxOf(e); if (b) put(e, b) },
    removeEntity: del,
    setModes(p) { m = merge(m, p); td = dirs(m) },
    setView(v) { if (v.pxToWorld > 0 && Number.isFinite(v.pxToWorld)) ppx = v.pxToWorld },
    setGrid(g) { grid = g },
    snap,
    acquire(p) {
      if (disposed || !fin(p)) return false;
      const w = W(); let ok = false;
      if (m.tracking || m.extension) {
        const cs: Cand[] = []; objects(p, undefined, w, cs);
        let b: Cand | undefined;
        for (const c of cs) if (ACQ.has(c.kind) && (!b || better(c, b))) b = c;
        if (b) {
          const q = b.p, g = b.id === undefined ? undefined : slots.get(b.id)?.g;
          if (!acq.some(a => dist2(a.p, q) < 1e-9)) { acq.push({ p: q, ext: b.kind === 'endpoint' && g ? g.ext.filter(x => dist2(x.p, q) < 1e-9) : [] }); if (acq.length > 7) acq.shift() }
          ok = true;
        }
      }
      if (m.parallel) { let bd = Infinity; for (const [id, g] of near(p, w)) for (const [a, c] of g.segs) { const d = closestOnSeg(p, a, c).dist, v = sub2(c, a); if (d <= w && d < bd && dot2(v, v) > 1e-18) { bd = d; par = { d: norm2(v), id }; ok = true } } }
      return ok;
    },
    clearTracking() { acq = []; par = null },
    dispose() { disposed = true; idx.clear(); slots.clear(); acq = []; par = null },
  };
}

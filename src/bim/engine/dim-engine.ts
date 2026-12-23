import type { Box2, DrawEntity, DrawStyle, Vec2 } from './bim-contract';
import { add2, sub2, mul2, dot2, cross2, len2, closestOnSeg, lineIntersect, createSpatialIndex } from './geom-core';
import { DEF_SCALE, DEF_STYLE, formatAngle, formatLength, resolveStyle } from './dim-styles';
import type { ResolvedStyle } from './dim-styles';
export type Dim = Extract<DrawEntity, { type: 'dimension' }>;
type Txt = Extract<DrawEntity, { type: 'text' }>;
export interface DimOpts { style?: string; scale?: number; textOverride?: string; textPos?: Vec2; textMode?: 'above' | 'split'; id?: string; sourceId?: string }
export interface Grip { kind: 'def' | 'text' | 'offset'; index: number; point: Vec2 }
const HP = Math.PI / 2, TAU = 2 * Math.PI;
const isF = (p: Vec2) => Number.isFinite(p.x) && Number.isFinite(p.y);
const sane = (p: Vec2): Vec2 => isF(p) ? p : { x: 0, y: 0 };
const dir = (a: number): Vec2 => ({ x: Math.cos(a), y: Math.sin(a) });
const mod = (a: number) => ((a % TAU) + TAU) % TAU;
const ang = (v: Vec2) => Math.atan2(v.y, v.x);
const mv = (p: Vec2, d: Vec2, k: number) => add2(p, mul2(d, k));
const dst = (a: Vec2, b: Vec2) => len2(sub2(a, b));
export const un = (v: Vec2): Vec2 => { const l = len2(v); return !Number.isFinite(l) || l < 1e-12 ? { x: 1, y: 0 } : { x: v.x / l, y: v.y / l }; };
export const leftN = (v: Vec2): Vec2 => ({ x: -v.y, y: v.x });
export function readable(a: number): number { let r = Math.atan2(Math.sin(a), Math.cos(a)); if (r > HP + 1e-9) r -= Math.PI; else if (r <= -HP + 1e-9) r += Math.PI; return r; }
interface C { id: string; rs: ResolvedStyle; st: DrawStyle; out: DrawEntity[]; o: DimOpts }
const mkC = (k: string, d: Vec2[], o: DimOpts): C => {
  const rs = resolveStyle(o.style ?? DEF_STYLE, o.scale ?? DEF_SCALE);
  return { id: o.id ?? `dim:${k}:${d.map(p => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`).join(';')}`, rs, st: { layer: 'DIM', color: rs.style.color, lineweight: rs.style.lineweight, linetype: 'continuous' }, out: [], o };
};
const nid = (c: C) => `${c.id}:${c.out.length}`;
const ln = (c: C, a: Vec2, b: Vec2) => { c.out.push({ id: nid(c), style: c.st, type: 'line', a, b }); };
const ldr = (c: C, a: Vec2, b: Vec2) => { c.out.push({ id: nid(c), style: c.st, type: 'leader', points: [a, b], arrow: 'none' }); };
const arc = (c: C, center: Vec2, radius: number, start: number, end: number) => { c.out.push({ id: nid(c), style: c.st, type: 'arc', center, radius, start, end }); };
const tw = (c: C, s: string) => 0.6 * c.rs.text * [...s].length;
const tx = (c: C, position: Vec2, rotation: number, content: string) => { c.out.push({ id: nid(c), style: c.st, type: 'text', position, height: c.rs.text, rotation, content, anchor: 'center' }); };
const hat = (c: C, pts: Vec2[]) => {
  let a = 0; pts.forEach((p, i) => { a += cross2(p, pts[(i + 1) % pts.length]); });
  c.out.push({ id: nid(c), style: c.st, type: 'hatch', polygons: [{ outer: a < 0 ? [...pts].reverse() : pts, holes: [] }], pattern: 'SOLID', scale: 1, angle: 0, solidColor: c.rs.style.color });
};
function arw(c: C, tip: Vec2, d: Vec2) {
  const A = c.rs.arrow, n = leftN(d), k = c.rs.style.arrow;
  if (k === 'tick') { const t = un(add2(d, n)); ln(c, mv(tip, t, A / 2), mv(tip, t, -A / 2)); }
  else if (k === 'dot') hat(c, Array.from({ length: 12 }, (_, i) => mv(tip, dir(i * TAU / 12), A / 3)));
  else { const t = mv(tip, d, -A); hat(c, [tip, mv(t, n, A / 6), mv(t, n, -A / 6)]); }
}
const lab = (c: C, v: number, pre = '') => c.o.textOverride ?? pre + formatLength(v, c.rs.style);
const done = (c: C, k: Dim['dimKind'], d: Vec2[], v: number, tp: Vec2): Dim => ({
  id: c.id, style: c.st, type: 'dimension', kind: k, dimKind: k, defPoints: d, textPosition: tp, value: Number.isFinite(v) ? v : 0,
  text: c.o.textOverride ?? '', styleName: `${c.rs.style.name}@${c.rs.scale}`, graphics: c.out,
  ...(c.o.textOverride !== undefined ? { textOverride: c.o.textOverride } : {}), ...(c.o.sourceId ? { sourceId: c.o.sourceId } : {}),
});
function lineDim(c: C, a: Vec2, b: Vec2, L: Vec2, u: Vec2, s: string): Vec2 {
  const { text: h, gap: g, arrow: A, extOffset: eo, extExtend: ee } = c.rs, n = leftN(u), da = dot2(sub2(L, a), n), db = dot2(sub2(L, b), n), a1 = mv(a, n, da), b1 = mv(b, n, db);
  for (const [p, q, d] of [[a, a1, da], [b, b1, db]] as [Vec2, Vec2, number][]) { const k = d < 0 ? -1 : 1; if (Math.abs(d) > eo) ln(c, mv(p, n, k * eo), mv(q, n, k * ee)); }
  const sa = dot2(sub2(a1, L), u), sb = dot2(sub2(b1, L), u), s0 = Math.min(sa, sb), s1 = Math.max(sa, sb), span = s1 - s0, w = tw(c, s), tc = (s0 + s1) / 2, man = c.o.textPos;
  const X = (t: number) => mv(L, u, t), rt = readable(ang(u)), up = dir(rt + HP);
  let arrIn = true, txtIn = true;
  if (man) { txtIn = false; arrIn = span >= 2 * A; }
  else if (span < w + 2 * g + 2 * A) { if (span >= w + 2 * g) arrIn = false; else { txtIn = false; arrIn = span >= 2 * A; } }
  const split = c.o.textMode === 'split' && txtIn && !man && span > w + 2 * g;
  if (split) { ln(c, X(s0), X(tc - w / 2 - g)); ln(c, X(tc + w / 2 + g), X(s1)); } else ln(c, X(s0), X(s1));
  const k = arrIn ? 1 : -1; arw(c, X(s0), mul2(u, -k)); arw(c, X(s1), mul2(u, k));
  if (!arrIn) { ln(c, X(s0 - 2 * A), X(s0)); ln(c, X(s1), X(s1 + 2 * A)); }
  let tp: Vec2;
  if (man) { tp = man; const q = closestOnSeg(man, X(s0), X(s1)).point; if (dst(man, q) > 2 * h) ldr(c, q, man); }
  else if (txtIn) tp = split ? mv(X(tc), up, -h / 2) : mv(X(tc), up, g);
  else { const o0 = s1 + (arrIn ? 0 : 2 * A); ln(c, X(o0), X(o0 + w + 2 * g)); tp = mv(X(o0 + g + w / 2), up, g); }
  tx(c, tp, rt, s); return tp;
}
function arcDim(c: C, V: Vec2, R: number, st: number, sw: number, s: string): { tp: Vec2; up: Vec2 } {
  const { text: h, gap: g, arrow: A } = c.rs, w = tw(c, s), al = R * sw, en = st + sw, man = c.o.textPos;
  const Q = (t: number) => mv(V, dir(t), R), T = (t: number) => leftN(dir(t));
  let ai = true, ti = true;
  if (man) { ti = false; ai = al >= 2 * A; }
  else if (al < w + 2 * g + 2 * A) { if (al >= w + 2 * g) ai = false; else { ti = false; ai = al >= 2 * A; } }
  arc(c, V, R, st, en);
  const k = ai ? 1 : -1; arw(c, Q(st), mul2(T(st), -k)); arw(c, Q(en), mul2(T(en), k));
  if (!ai) { arc(c, V, R, st - 2 * A / R, st); arc(c, V, R, en, en + 2 * A / R); }
  let th = st + sw / 2;
  if (man) th = ang(sub2(man, V));
  else if (!ti) { const e0 = en + (ai ? 0 : 2 * A / R); th = e0 + (g + w / 2) / R; arc(c, V, R, e0, th + (w / 2 + g) / R); }
  const rt = readable(th + HP), up = dir(rt + HP), rd = dir(th), tp = man ?? mv(Q(th), rd, g + (dot2(up, rd) < 0 ? h : 0));
  if (man && dst(man, Q(th)) > 2 * h) ldr(c, Q(th), man);
  tx(c, tp, rt, s); return { tp, up };
}
function linear(k: 'linear' | 'aligned', d0: Vec2[], o: DimOpts): Dim {
  const d = d0.map(sane), c = mkC(k, d, o), [a, b, L] = d, u = k === 'aligned' ? un(sub2(b, a)) : un(d[3] ?? { x: 1, y: 0 }), v = Math.abs(dot2(sub2(b, a), u));
  return done(c, k, d, v, lineDim(c, a, b, L, u, lab(c, v)));
}
export function makeLinear(p1: Vec2, p2: Vec2, linePoint: Vec2, orientation: 'horizontal' | 'vertical' | 'rotated', angle = 0, o: DimOpts = {}): Dim {
  const u = orientation === 'horizontal' ? { x: 1, y: 0 } : orientation === 'vertical' ? { x: 0, y: 1 } : dir(Number.isFinite(angle) ? angle : 0);
  return linear('linear', [p1, p2, linePoint, u], o);
}
export const makeAligned = (p1: Vec2, p2: Vec2, linePoint: Vec2, o: DimOpts = {}): Dim => linear('aligned', [p1, p2, linePoint], o);
function angular(d0: Vec2[], o: DimOpts): Dim {
  const d = d0.map(sane), c = mkC('angular', d, o), Q = d[d.length - 1];
  let V: Vec2, r1: Vec2, r2: Vec2, l1: number, l2: number;
  if (d.length >= 5) {
    const [a1, a2, b1, b2] = d, da = un(sub2(a2, a1)), db = un(sub2(b2, b1)), x = lineIntersect(a1, da, b1, db), den = cross2(da, db);
    V = x ? x.point : a1; const q = sub2(Q, V);
    r1 = mul2(da, den !== 0 && cross2(q, db) / den < 0 ? -1 : 1); r2 = mul2(db, den !== 0 && cross2(da, q) / den < 0 ? -1 : 1);
    l1 = Math.max(dst(a1, V), dst(a2, V)); l2 = Math.max(dst(b1, V), dst(b2, V));
  } else { V = d[0]; r1 = un(sub2(d[1], V)); r2 = un(sub2(d[2], V)); l1 = dst(d[1], V); l2 = dst(d[2], V); }
  const R = Math.max(dst(Q, V), 1e-6), t1 = ang(r1), t2 = ang(r2), dd = mod(t2 - t1), ccw = mod(ang(sub2(Q, V)) - t1) <= dd;
  const st = ccw ? t1 : t2, sw = ccw ? dd : TAU - dd, legs: [number, number][] = ccw ? [[st, l1], [st + sw, l2]] : [[st, l2], [st + sw, l1]];
  for (const [t, l] of legs) if (l + c.rs.extOffset < R) ln(c, mv(V, dir(t), l + c.rs.extOffset), mv(V, dir(t), R + c.rs.extExtend));
  return done(c, 'angular', d, sw, arcDim(c, V, R, st, sw, c.o.textOverride ?? formatAngle(sw)).tp);
}
export const makeAngular = (vertex: Vec2, p1: Vec2, p2: Vec2, arcPoint: Vec2, o: DimOpts = {}): Dim => angular([vertex, p1, p2, arcPoint], o);
export const makeAngular2 = (a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2, arcPoint: Vec2, o: DimOpts = {}): Dim => angular([a1, a2, b1, b2, arcPoint], o);
export function makeRadial(centre: Vec2, pointOnArc: Vec2, textPoint?: Vec2, o: DimOpts = {}): Dim {
  const d = [centre, pointOnArc, ...(textPoint ? [textPoint] : [])].map(sane), c = mkC('radial', d, o), [C0, Pp] = d, r = Math.max(dst(C0, Pp), 1e-9), u = un(sub2(Pp, C0)), man = d[2] ?? o.textPos;
  const { text: h, gap: g, arrow: A } = c.rs, s = lab(c, r, 'R'), w = tw(c, s), rt = readable(ang(u)), up = dir(rt + HP), X = (t: number) => mv(C0, u, t);
  const inside = man ? dst(man, C0) < r : r >= A + w + 2 * g;
  ln(c, C0, Pp); ln(c, { x: C0.x - A / 2, y: C0.y }, { x: C0.x + A / 2, y: C0.y }); ln(c, { x: C0.x, y: C0.y - A / 2 }, { x: C0.x, y: C0.y + A / 2 });
  arw(c, Pp, inside ? u : mul2(u, -1));
  let tp: Vec2;
  if (man) { tp = man; if (dst(man, Pp) > 2 * h) ldr(c, Pp, man); }
  else if (inside) tp = mv(X(r - A - g - w / 2), up, g);
  else { ln(c, Pp, X(r + A + w + 2 * g)); tp = mv(X(r + A + g + w / 2), up, g); }
  tx(c, tp, rt, s); return done(c, 'radial', d, r, tp);
}
export function makeDiameter(centre: Vec2, pointOnArc: Vec2, textPoint?: Vec2, o: DimOpts = {}): Dim {
  const d = [centre, pointOnArc, ...(textPoint ? [textPoint] : [])].map(sane), c = mkC('diameter', d, textPoint ? { ...o, textPos: textPoint } : o), [C0, Pp] = d, r = Math.max(dst(C0, Pp), 1e-9), u = un(sub2(Pp, C0));
  return done(c, 'diameter', d, 2 * r, lineDim(c, mv(C0, u, -r), Pp, Pp, u, lab(c, 2 * r, 'Ø')));
}
export function makeArcLength(centre: Vec2, radius: number, start: number, end: number, offset: number, o: DimOpts = {}): Dim {
  const f = (x: number) => Number.isFinite(x) ? x : 0, C0 = sane(centre), R = Math.max(Math.abs(f(radius)), 1e-9), st = f(start), sw = mod(f(end) - st), Ro = Math.max(R + f(offset), 1e-6), mid = st + sw / 2;
  const d = [C0, mv(C0, dir(st), R), mv(C0, dir(st + sw), R), mv(C0, dir(mid), Ro)], c = mkC('arclength', d, o), v = R * sw, s = lab(c, v);
  if (Ro > R + c.rs.extOffset) for (const t of [st, st + sw]) ln(c, mv(C0, dir(t), R + c.rs.extOffset), mv(C0, dir(t), Ro + c.rs.extExtend));
  const { tp, up } = arcDim(c, C0, Ro, st, sw, s), rho = tw(c, s) * 0.6, ua = ang(up);
  arc(c, mv(tp, up, 1.4 * c.rs.text - rho), rho, ua - 0.8, ua + 0.8);
  return done(c, 'arclength', d, v, tp);
}
const NEED: Record<Dim['dimKind'], number> = { linear: 3, aligned: 3, angular: 4, radial: 2, diameter: 2, arclength: 4 };
const optsOf = (d: Dim, keep: boolean, id = true): DimOpts => {
  const [n, s] = d.styleName.split('@');
  return { style: n, scale: Number(s) || DEF_SCALE, ...(id ? { id: d.id } : {}), ...(d.textOverride !== undefined ? { textOverride: d.textOverride } : {}), ...(d.sourceId ? { sourceId: d.sourceId } : {}), ...(keep ? { textPos: d.textPosition } : {}) };
};
function rebuild(d: Dim, def: Vec2[], o: DimOpts): Dim | null {
  if (def.length < NEED[d.dimKind] || !def.every(isF)) return null;
  switch (d.dimKind) {
    case 'linear': return linear('linear', def.length > 3 ? def : [...def.slice(0, 3), d.defPoints[3]], o);
    case 'aligned': return linear('aligned', def, o);
    case 'angular': return angular(def, o);
    case 'radial': return makeRadial(def[0], def[1], def[2], o);
    case 'diameter': return makeDiameter(def[0], def[1], def[2], o);
    case 'arclength': { const [C0, a, b, q] = def, R = dst(C0, a); return makeArcLength(C0, R, ang(sub2(a, C0)), ang(sub2(b, C0)), dst(C0, q) - R, o); }
  }
}
export const updateDimension = (d: Dim, newDefPoints: Vec2[], keepText = false): Dim => rebuild(d, newDefPoints, optsOf(d, keepText)) ?? d;
export const measure = (d: Dim): number => rebuild(d, d.defPoints, optsOf(d, false))?.value ?? d.value;
const lin2 = (d: Dim) => d.dimKind === 'linear' || d.dimKind === 'aligned';
export function continueDim(prev: Dim, p: Vec2): Dim | null {
  if (!lin2(prev) || !isF(p)) return null;
  const [, b, L, ...rest] = prev.defPoints; return rebuild(prev, [b, p, L, ...rest], optsOf(prev, false, false));
}
export function baselineDim(prev: Dim, p: Vec2): Dim | null {
  if (!lin2(prev) || !isF(p)) return null;
  const [a, b, L] = prev.defPoints, lin = prev.dimKind === 'linear', u = lin ? un(prev.defPoints[3]) : un(sub2(b, a)), u2 = lin ? u : un(sub2(p, a)), off = dot2(sub2(L, a), leftN(u));
  const o = optsOf(prev, false, false), rs = resolveStyle(o.style ?? DEF_STYLE, o.scale ?? DEF_SCALE), L2 = mv(a, leftN(u2), (off < 0 ? -1 : 1) * (Math.abs(off) + rs.spacing));
  return rebuild(prev, lin ? [a, p, L2, prev.defPoints[3]] : [a, p, L2], o);
}
export function textBox(t: { position: Vec2; height: number; rotation: number; content: string }): Box2 {
  const w = 0.6 * t.height * [...t.content].length, e = dir(t.rotation), n = leftN(e);
  const ps = [[-w / 2, 0], [w / 2, 0], [w / 2, t.height], [-w / 2, t.height]].map(([x, y]) => add2(t.position, add2(mul2(e, x), mul2(n, y))));
  return { min: { x: Math.min(...ps.map(p => p.x)), y: Math.min(...ps.map(p => p.y)) }, max: { x: Math.max(...ps.map(p => p.x)), y: Math.max(...ps.map(p => p.y)) } };
}
export const dimTextBoxes = (d: Dim): Box2[] => d.graphics.flatMap(g => g.type === 'text' ? [textBox(g)] : []);
export function hitTest(d: Dim, p: Vec2, tol: number): boolean {
  if (!isF(p) || !(tol >= 0)) return false;
  const seg = (a: Vec2, b: Vec2) => dst(p, closestOnSeg(p, a, b).point) <= tol;
  return d.graphics.some(g => {
    switch (g.type) {
      case 'line': return seg(g.a, g.b);
      case 'leader': return g.points.some((q, i) => i > 0 && seg(g.points[i - 1], q));
      case 'arc': { const v = sub2(p, g.center); return Math.abs(len2(v) - g.radius) <= tol && mod(ang(v) - g.start) <= mod(g.end - g.start) + tol / Math.max(g.radius, 1e-9); }
      case 'text': { const v = sub2(p, g.position), e = dir(g.rotation), x = dot2(v, e), y = dot2(v, leftN(e)), w = 0.6 * g.height * [...g.content].length; return Math.abs(x) <= w / 2 + tol && y >= -tol && y <= g.height + tol; }
      case 'hatch': { const q = g.polygons[0]?.outer ?? []; return q.length > 0 && p.x >= Math.min(...q.map(z => z.x)) - tol && p.x <= Math.max(...q.map(z => z.x)) + tol && p.y >= Math.min(...q.map(z => z.y)) - tol && p.y <= Math.max(...q.map(z => z.y)) + tol; }
      default: return false;
    }
  });
}
export function gripPoints(d: Dim): Grip[] {
  const n = d.dimKind === 'linear' ? 3 : d.defPoints.length;
  const g: Grip[] = d.defPoints.slice(0, n).map((point, index): Grip => ({ kind: 'def', index, point }));
  g.push({ kind: 'text', index: -1, point: d.textPosition });
  if (lin2(d)) { const [a, b, L] = d.defPoints, u = d.dimKind === 'linear' ? un(d.defPoints[3]) : un(sub2(b, a)), m = mul2(add2(a, b), 0.5), nn = leftN(u); g.push({ kind: 'offset', index: 2, point: mv(m, nn, dot2(sub2(L, m), nn)) }); }
  return g;
}
export function declutterDims(ds: DrawEntity[]): DrawEntity[] {
  const ix = createSpatialIndex<Box2>(2), out = ds.slice();
  const ov = (a: Box2, b: Box2) => a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y && b.min.y < a.max.y;
  const hit = (b: Box2) => ix.search(b).some(x => ov(x, b));
  const inf = (b: Box2, e: number): Box2 => ({ min: { x: b.min.x - e, y: b.min.y - e }, max: { x: b.max.x + e, y: b.max.y + e } });
  for (const e of out) if (e.type === 'text') { const b = textBox(e); ix.insert(b, b); }
  for (let i = 0; i < out.length; i++) {
    const e = out[i]; if (e.type !== 'dimension') continue;
    let d: Dim = e; const t = d.graphics.find((g): g is Txt => g.type === 'text'); if (!t) continue;
    let b = inf(textBox(t), t.height * 0.2);
    if (hit(b) && (d.dimKind === 'linear' || d.dimKind === 'aligned' || d.dimKind === 'diameter')) {
      const w = 0.6 * t.height * [...t.content].length, lim = (d.value - w) / 2, step = w / 2 + t.height, e0 = dir(t.rotation);
      for (const k of [1, -1, 2, -2, 3, -3, 4, -4]) {
        if (Math.abs(k * step) > lim) continue;
        const pos = mv(t.position, e0, k * step), nb = inf(textBox({ ...t, position: pos }), t.height * 0.2);
        if (!hit(nb)) { const nd = rebuild(d, d.defPoints, { ...optsOf(d, false), textPos: pos }); if (nd) { d = nd; out[i] = nd; b = nb; } break; }
      }
    }
    ix.insert(b, b);
  }
  return out;
}
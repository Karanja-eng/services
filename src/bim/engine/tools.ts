import type { DrawEntity, DrawStyle, Id, Polygon, Tool, ToolContext, Vec2 } from './bim-contract';
import { newId } from './bim-store';
import { TOL, add2, sub2, mul2, len2, dist2, dot2, cross2, angleOf, circleFrom3, circleCircleIntersect, arcFromBulge, bulgePolyline, closestOnSeg, fitSplineThrough, tessellateSpline } from './geom-core';

type Geo<E = DrawEntity> = E extends unknown ? Omit<E, 'id' | 'style' | 'sourceId'> : never;
export type Input = { kind: 'point'; point: Vec2 } | { kind: 'length'; value: number; raw: number } | { kind: 'angle'; angle: number } | { kind: 'invalid'; reason: string };
type Valid = Exclude<Input, { kind: 'invalid' }>;

const TAU = Math.PI * 2, RAD = Math.PI / 180;
const NUM = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|m)?$/i;
const fin = (p: Vec2): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);
const wrap = (a: number): number => ((a % TAU) + TAU) % TAU;
const polar = (a: number, d = 1): Vec2 => ({ x: Math.cos(a) * d, y: Math.sin(a) * d });
const unitV = (v: Vec2): Vec2 => { const l = len2(v); return l > 0 ? mul2(v, 1 / l) : { x: 1, y: 0 }; };
const left = (v: Vec2): Vec2 => ({ x: -v.y, y: v.x });
const mid = (a: Vec2, b: Vec2): Vec2 => mul2(add2(a, b), 0.5);
const far = (a: Vec2, b: Vec2): boolean => dist2(a, b) > TOL;
const area = (p: Vec2[]): number => p.reduce((s, a, i) => s + cross2(a, p[(i + 1) % p.length]!), 0) / 2;

function length(s: string, unit: number): { value: number; raw: number } | null {
  const m = NUM.exec(s.trim());
  if (!m) return null;
  const raw = Number(m[1]), u = m[2]?.toLowerCase();
  const value = raw * (u === 'm' ? 1 : u === 'cm' ? 0.01 : u === 'mm' ? 0.001 : unit);
  return Number.isFinite(value) ? { value, raw } : null;
}

export function parseInput(input: string, base: Vec2 | undefined, unit = 0.001): Input {
  let s = input.trim();
  const bad: Input = { kind: 'invalid', reason: `Invalid input "${s}".` };
  const rel = s.startsWith('@');
  if (rel) s = s.slice(1);
  if (rel && !base) return bad;
  const origin = base ?? { x: 0, y: 0 };
  if (s.includes('<')) { const [d = '', a = '', extra] = s.split('<'); const deg = Number(a); if (extra !== undefined || !a.trim() || !Number.isFinite(deg)) return bad;
    if (!d.trim()) return { kind: 'angle', angle: deg * RAD }; const l = length(d, unit); return l ? { kind: 'point', point: add2(origin, polar(deg * RAD, l.value)) } : bad; }
  if (s.includes(',')) { const [a = '', b = '', extra] = s.split(','); const x = length(a, unit), y = length(b, unit); if (extra !== undefined || !x || !y) return bad;
    const p = { x: x.value, y: y.value }; return { kind: 'point', point: rel ? add2(origin, p) : p }; }
  const l = rel ? null : length(s, unit);
  return l ? { kind: 'length', ...l } : bad;
}

export abstract class DrawTool implements Tool {
  abstract readonly name: string;
  warning: string | null = null;
  protected pts: Vec2[] = [];
  protected cur: Vec2 | null = null;
  protected guides: DrawEntity[] = [];
  protected style: DrawStyle = { layer: '0' };
  protected lockLen: number | null = null;
  protected lockAng: number | null = null;
  constructor(protected readonly unit = 0.001) {}
  get busy(): boolean { return this.pts.length > 0; }
  protected from(): Vec2 | undefined { return this.pts[this.pts.length - 1]; }
  protected abstract point(c: ToolContext, p: Vec2): void;
  protected abstract draft(tip: Vec2 | null): Geo[];
  protected abstract step(): string;
  protected constrain(p: Vec2): Vec2 { const b = this.from(); if (!b || (this.lockLen === null && this.lockAng === null)) return p; const d = sub2(p, b), a = this.lockAng ?? angleOf(d);
    return add2(b, polar(a, this.lockLen ?? (this.lockAng === null ? len2(d) : dot2(d, polar(a))))); }
  protected tip(): Vec2 | null { return this.cur && this.constrain(this.cur); }
  protected snap(c: ToolContext, raw: Vec2): Vec2 | null { if (!fin(raw)) return null; const r = c.snap(raw, this.from()); if (!fin(r.point)) return null;
    this.guides = r.guides; this.style = c.style; this.cur = r.point; return r.point; }
  protected place(c: ToolContext, p: Vec2): void { this.point(c, p); this.lockLen = this.lockAng = null; }
  pointerMove(c: ToolContext, p: Vec2): void { this.snap(c, p); }
  pointerDown(c: ToolContext, p: Vec2, button: 0 | 1 | 2): void { if (button === 2) { this.finish(c); return; } if (button !== 0) return; const q = this.snap(c, p);
    if (q) { this.warning = null; this.place(c, this.constrain(q)); } }
  key(c: ToolContext, key: string): void { if (key === 'Escape') this.cancel(); else if (key === 'Enter') this.finish(c); else this.command(c, key === 'Backspace' ? 'U' : key.toUpperCase());
  }
  protected command(_c: ToolContext, k: string): boolean { if (k !== 'U') return false; this.undo(); return true; }
  protected undo(): void { if (this.lockLen !== null || this.lockAng !== null) this.lockLen = this.lockAng = null; else this.pts.pop(); }
  text(c: ToolContext, input: string): void { const s = input.trim(); if (!s) { this.finish(c); return; } this.warning = null; this.style = c.style; if (/^[a-z]+$/i.test(s)) {
      if (!this.command(c, s.toUpperCase())) this.warning = `Unknown option "${s}".`; return; } const r = parseInput(s, this.from(), this.unit);
    if (r.kind === 'invalid') this.warning = r.reason; else this.typed(c, r); }
  protected typed(c: ToolContext, r: Valid): void { if (r.kind === 'point') { if (fin(r.point)) { this.place(c, r.point); this.cur = null; } }
    else if (r.kind === 'angle') this.lockAng = r.angle; else this.value(c, r.value, r.raw); }
  protected value(c: ToolContext, v: number, _raw: number): void { const b = this.from();
    if (!(v > 0) || !b) { this.warning = b ? 'Distance must be positive.' : 'Specify a point first.'; return; } const aim = this.cur && far(b, this.cur) ? angleOf(sub2(this.cur, b)) : null;
    const a = this.lockAng ?? aim; if (a === null) { this.lockLen = v; return; } this.place(c, add2(b, polar(a, v))); this.cur = null; }
  protected emit(c: ToolContext, geos: Geo[], sourceId?: Id): DrawEntity[] {
    const out = geos.map((g, i): DrawEntity => ({ ...g, id: newId(), style: { ...c.style }, ...(i === 0 && sourceId ? { sourceId } : {}) })); if (out.length) c.commit(out); return out; }
  cancel(): void { this.pts = []; this.guides = []; this.cur = null; this.warning = null; this.lockLen = this.lockAng = null; }
  finish(_c: ToolContext): void { this.cancel(); }
  preview(): DrawEntity[] { const own = this.draft(this.tip()).map((g, i): DrawEntity => ({ ...g, id: `preview-${i}`, style: this.style })); return [...own, ...this.guides]; }
  prompt(): string { return this.warning ? `${this.warning} ${this.step()}` : this.step(); }
  protected fmt(m: number): string { return (m / this.unit).toFixed(this.unit < 1 ? 0 : 3); }
  fields(): { name: string; value: string }[] { const b = this.from(), t = this.tip(); const d = b && t ? sub2(t, b) : { x: 0, y: 0 };
    return [{ name: 'length', value: this.fmt(this.lockLen ?? len2(d)) }, { name: 'angle', value: (wrap(this.lockAng ?? angleOf(d)) / RAD).toFixed(1) }]; }
  protected rubber(tip: Vec2 | null): Geo[] { const all = tip ? [...this.pts, tip] : this.pts; return all.slice(1).map((b, i): Geo => ({ type: 'line', a: all[i]!, b })); }
}

export class LineTool extends DrawTool {
  readonly name = 'line';
  protected point(_c: ToolContext, p: Vec2): void { const b = this.from(); if (!b || far(b, p)) this.pts.push(p); }
  protected command(c: ToolContext, k: string): boolean { if (k !== 'C') return super.command(c, k); if (this.pts.length < 3) this.warning = 'Close needs two segments.';
    else { this.point(c, this.pts[0]!); this.finish(c); } return true; }
  finish(c: ToolContext): void { this.emit(c, this.rubber(null)); this.cancel(); }
  protected draft(tip: Vec2 | null): Geo[] { return this.rubber(tip); }
  protected step(): string { return this.pts.length ? 'LINE Specify next point or [Close/Undo]:' : 'LINE Specify first point:'; }
}

export type ArcSub = 'endpoint' | 'direction' | 'radius' | 'second';
const SUB_KEYS: Record<string, ArcSub> = { E: 'endpoint', D: 'direction', R: 'radius', S: 'second' };

export class PolylineTool extends DrawTool {
  readonly name = 'polyline';
  private bulges: number[] = [];
  private arc = false;
  private sub: ArcSub = 'endpoint';
  private dir: Vec2 | null = null;
  private second: Vec2 | null = null;
  private radius: number | null = null;
  private width = 0;
  private askWidth = false;
  private closed = false;
  private joinId: Id | undefined;
  private prev: DrawEntity | null = null;
  setWidth(w: number): void { this.width = Number.isFinite(w) && w > 0 ? w : 0; }
  join(e: DrawEntity): boolean { if (e.type === 'line') { this.pts = [e.a, e.b]; this.bulges = [0]; } else if (e.type === 'arc') {
      this.pts = [e.start, e.end].map(a => add2(e.center, polar(a, e.radius))); this.bulges = [Math.tan(wrap(e.end - e.start) / 4)];
    } else if (e.type === 'polyline' && !e.closed && e.points.length > 1) { this.pts = [...e.points]; this.bulges = this.pts.slice(1).map((_, i) => e.bulges?.[i] ?? 0); } else return false;
    this.joinId = e.id; return true; }
  private tangent(): Vec2 { const n = this.pts.length; if (n < 2) return { x: 1, y: 0 };
    return polar(angleOf(sub2(this.pts[n - 1]!, this.pts[n - 2]!)) + 2 * Math.atan(this.bulges[n - 2] ?? 0)); }
  private bulgeTo(p: Vec2): number | null { const a = this.from(); if (!a) return null; if (!this.arc) return 0; const ch = sub2(p, a); if (this.sub === 'second') {
      const f = this.second && circleFrom3(a, this.second, p); if (!this.second || !f) return null; const ccw = cross2(sub2(this.second, a), ch) > 0;
      const a0 = angleOf(sub2(a, f.center)), a1 = angleOf(sub2(p, f.center)); return (ccw ? 1 : -1) * Math.tan(wrap(ccw ? a1 - a0 : a0 - a1) / 4); } if (this.sub === 'radius') {
      if (this.radius === null) return null; const h = len2(ch) / (2 * Math.abs(this.radius)); if (!(h <= 1 + 1e-9)) return null;
      const half = Math.asin(Math.min(1, h)), sweep = this.radius > 0 ? 2 * half : TAU - 2 * half; return (cross2(this.tangent(), ch) < 0 ? -1 : 1) * Math.tan(sweep / 4); }
    const t = this.sub === 'direction' ? this.dir : this.tangent(); if (!t) return null; const al = Math.atan2(cross2(t, ch), dot2(t, ch));
    return Math.abs(al) > Math.PI - 1e-6 ? null : Math.tan(al / 2); }
  protected point(_c: ToolContext, p: Vec2): void { const b = this.from(); if (!b) { this.pts.push(p); return; } if (!far(b, p)) return;
    if (this.arc && this.sub === 'direction' && !this.dir) { this.dir = unitV(sub2(p, b)); return; } if (this.arc && this.sub === 'second' && !this.second) { this.second = p; return; }
    const k = this.bulgeTo(p); if (k === null) { this.warning = 'No valid arc to that point.'; return; } this.pts.push(p); this.bulges.push(k); this.dir = this.second = null; }
  protected typed(c: ToolContext, r: Valid): void { if (r.kind === 'angle' && this.arc && this.sub === 'direction' && this.pts.length) this.dir = polar(r.angle); else super.typed(c, r); }
  protected value(c: ToolContext, v: number, raw: number): void { if (this.askWidth) { this.setWidth(v); this.askWidth = false; }
    else if (this.arc && this.sub === 'radius' && v !== 0) this.radius = v; else super.value(c, v, raw); }
  protected command(c: ToolContext, k: string): boolean { if (k === 'A' || k === 'L') { this.arc = k === 'A'; this.dir = this.second = null; }
    else if (this.arc && SUB_KEYS[k]) { this.sub = SUB_KEYS[k]!; this.dir = this.second = null; this.radius = null; } else if (k === 'W') this.askWidth = true;
    else if (k === 'J') { if (this.pts.length || !this.prev || !this.join(this.prev)) this.warning = 'Nothing to join.'; } else if (k === 'C') this.close(c); else return super.command(c, k);
    return true; }
  private close(c: ToolContext): void { const first = this.pts[0], last = this.from(); const k = first && last && far(first, last) ? this.bulgeTo(first) ?? 0 : 0;
    if (!first || this.pts.length < 2 || (this.pts.length === 2 && !k && !this.bulges[0])) { this.warning = 'Cannot close yet.'; return; }
    if (this.pts.length > 2 && last && !far(first, last)) this.pts.pop(); else this.bulges.push(k); this.closed = true; this.finish(c); }
  protected undo(): void { if (this.dir || this.second || this.lockLen !== null || this.lockAng !== null) { this.dir = this.second = null; this.lockLen = this.lockAng = null; return; }
    this.pts.pop(); this.bulges.length = Math.max(0, this.pts.length - 1); if (!this.pts.length) this.joinId = undefined; }
  private geos(pts: Vec2[], bulges: number[], closed: boolean): Geo[] { if (pts.length < 2) return []; const bs = pts.map((_, i) => bulges[i] ?? 0);
    const line: Geo = { type: 'polyline', points: [...pts], closed, ...(bs.some(b => b !== 0) ? { bulges: bs } : {}) }; return this.width ? [line, ...this.band(pts, bs, closed)] : [line]; }
  private band(pts: Vec2[], bulges: number[], closed: boolean): Geo[] { const f = bulgePolyline(pts, bulges, closed).filter((p, i, a) => !i || far(p, a[i - 1]!));
    if (closed && f.length > 1 && !far(f[0]!, f[f.length - 1]!)) f.pop(); const n = f.length, ls: Vec2[] = [], rs: Vec2[] = []; if (n < 2) return []; f.forEach((p, i) => {
      const q = closed || i > 0 ? f[(i + n - 1) % n]! : null, s = closed || i < n - 1 ? f[(i + 1) % n]! : null;
      const d1 = unitV(q ? sub2(p, q) : sub2(s!, p)), d2 = s ? unitV(sub2(s, p)) : d1; const m = unitV(add2(left(d1), left(d2)));
      const o = mul2(m, this.width / 2 / Math.max(0.25, dot2(m, left(d1)))); ls.push(add2(p, o)); rs.push(sub2(p, o)); }); ls.reverse(); const ccw = area(f) > 0;
    const pg: Polygon = closed ? { outer: ccw ? rs : ls, holes: [ccw ? ls : rs] } : { outer: [...rs, ...ls], holes: [] };
    return [{ type: 'hatch', polygons: [pg], pattern: 'SOLID', scale: 1, angle: 0, ...(this.style.color ? { solidColor: this.style.color } : {}) }]; }
  finish(c: ToolContext): void { const out = this.emit(c, this.geos(this.pts, this.bulges, this.closed), this.joinId); this.prev = out[0] ?? this.prev; this.cancel(); }
  cancel(): void { super.cancel(); this.bulges = []; this.dir = this.second = null; this.radius = null;
    this.arc = this.closed = this.askWidth = false; this.sub = 'endpoint'; this.joinId = undefined; }
  protected draft(tip: Vec2 | null): Geo[] { const b = this.from(), k = tip && b && far(b, tip) ? this.bulgeTo(tip) : null;
    if (tip && k !== null) return this.geos([...this.pts, tip], [...this.bulges, k], false); const done = this.geos(this.pts, this.bulges, false);
    return tip && b ? [...done, { type: 'line', a: b, b: tip }] : done; }
  protected step(): string { if (this.askWidth) return 'PLINE Specify width:'; if (!this.pts.length) return 'PLINE Specify start point or [Join/Width]:';
    if (!this.arc) return 'PLINE Specify next point or [Arc/Close/Undo/Width]:';
    const want = this.sub === 'direction' && !this.dir ? 'tangent direction' : this.sub === 'second' && !this.second ? 'second point on arc' : this.sub === 'radius' && this.radius === null ? 'radius' : 'arc endpoint';
    return `PLINE Specify ${want} or [Endpoint/Direction/Radius/Second pt/Line/Close/Undo]:`; }
}

export const ARC_MODES = ['3-point', 'start-centre-end', 'start-centre-angle', 'start-end-radius', 'start-end-direction'] as const;
export type ArcMode = (typeof ARC_MODES)[number];
const arcGeo = (center: Vec2, radius: number, a0: number, a1: number, ccw: boolean): Geo => ({ type: 'arc', center, radius, start: wrap(ccw ? a0 : a1), end: wrap(ccw ? a1 : a0) });

export class ArcTool extends DrawTool {
  readonly name = 'arc';
  mode: ArcMode = '3-point';
  private flip = false;
  setMode(m: ArcMode): void { this.cancel(); this.mode = m; }
  private byRadius(r: number, ccw: boolean): Geo | null { const [s, e] = this.pts as [Vec2, Vec2]; const ch = sub2(e, s), half = len2(ch) / 2, R = Math.abs(r);
    if (!(R >= half - TOL) || !far(s, e)) return null; const h = Math.sqrt(Math.max(0, R * R - half * half)) * (r > 0 ? 1 : -1) * (ccw ? 1 : -1);
    const o = add2(mid(s, e), mul2(left(unitV(ch)), h)); return arcGeo(o, R, angleOf(sub2(s, o)), angleOf(sub2(e, o)), ccw); }
  private bySweep(sweep: number): Geo | null { const [s, o] = this.pts as [Vec2, Vec2]; const a = angleOf(sub2(s, o)), w = Math.abs(sweep);
    return w > 1e-9 && w < TAU && far(s, o) ? arcGeo(o, dist2(s, o), a, a + sweep, sweep > 0) : null; }
  private byTangent(t: Vec2): Geo | null { const [s, e] = this.pts as [Vec2, Vec2]; const ch = sub2(e, s), al = Math.atan2(cross2(t, ch), dot2(t, ch)), sin = Math.abs(Math.sin(al));
    if (sin < 1e-6 || !far(s, e)) return null; const r = len2(ch) / (2 * sin), ccw = al > 0; const o = add2(s, mul2(left(unitV(t)), ccw ? r : -r));
    return arcGeo(o, r, angleOf(sub2(s, o)), angleOf(sub2(e, o)), ccw); }
  private solve(p: Vec2): Geo | null { const [a, b] = this.pts as [Vec2, Vec2]; if (this.mode === '3-point') { const f = circleFrom3(a, b, p);
      return f && arcGeo(f.center, f.radius, angleOf(sub2(a, f.center)), angleOf(sub2(p, f.center)), cross2(sub2(b, a), sub2(p, a)) > 0); }
    if (this.mode === 'start-end-radius') return this.byRadius(dist2(b, p), cross2(sub2(b, a), sub2(p, a)) <= 0);
    if (this.mode === 'start-end-direction') return far(a, p) ? this.byTangent(sub2(p, a)) : null; if (!far(b, p) || !far(a, b)) return null;
    const a0 = angleOf(sub2(a, b)), a1 = angleOf(sub2(p, b)); if (this.mode === 'start-centre-angle') return this.bySweep(wrap(a1 - a0)); return arcGeo(b, dist2(a, b), a0, a1, !this.flip); }
  private done(c: ToolContext, g: Geo | null): void { if (!g) { this.warning = 'No valid arc for that input.'; return; } this.emit(c, [g]); this.cancel(); }
  protected point(c: ToolContext, p: Vec2): void { if (this.pts.length === 2) this.done(c, this.solve(p)); else if (!this.pts.length || far(this.pts[0]!, p)) this.pts.push(p); }
  protected value(c: ToolContext, v: number, raw: number): void { if (this.pts.length === 2 && this.mode === 'start-centre-angle') this.done(c, this.bySweep(raw * RAD));
    else if (this.pts.length === 2 && this.mode === 'start-end-radius') this.done(c, this.byRadius(v, true));
    else if (this.pts.length === 2 && this.mode === 'start-end-direction') this.done(c, this.byTangent(polar(raw * RAD))); else super.value(c, v, raw); }
  protected typed(c: ToolContext, r: Valid): void { if (r.kind === 'angle' && this.pts.length === 2 && this.mode === 'start-centre-angle') this.done(c, this.bySweep(r.angle));
    else if (r.kind === 'angle' && this.pts.length === 2 && this.mode === 'start-end-direction') this.done(c, this.byTangent(polar(r.angle))); else super.typed(c, r); }
  protected command(c: ToolContext, k: string): boolean { if (k === 'M') this.setMode(ARC_MODES[(ARC_MODES.indexOf(this.mode) + 1) % ARC_MODES.length]!);
    else if (k === 'F') this.flip = !this.flip; else return super.command(c, k); return true; }
  protected draft(tip: Vec2 | null): Geo[] { const g = tip && this.pts.length === 2 ? this.solve(tip) : null; return g ? [g] : this.rubber(tip); }
  protected step(): string { const centre = this.mode.startsWith('start-centre'), ends = this.mode.startsWith('start-end');
    const third = { '3-point': 'end point', 'start-centre-end': 'end point', 'start-centre-angle': 'included angle', 'start-end-radius': 'radius', 'start-end-direction': 'start tangent direction' }[this.mode];
    const want = !this.pts.length ? 'start point' : this.pts.length === 1 ? (centre ? 'centre point' : ends ? 'end point' : 'second point') : third;
    return `ARC (${this.mode}) Specify ${want} or [Mode${centre ? '/Flip' : ''}/Undo]:`; }
}

export const RECT_MODES = ['corner', 'centre', '3-point'] as const;
export type RectMode = (typeof RECT_MODES)[number];
export type CornerKind = 'fillet' | 'chamfer' | 'none';

export class RectangleTool extends DrawTool {
  readonly name = 'rectangle';
  mode: RectMode = 'corner';
  private corner: CornerKind = 'none';
  private cr = 0;
  setMode(m: RectMode): void { this.cancel(); this.mode = m; }
  setCorner(kind: CornerKind, r = 0): void { const ok = Number.isFinite(r) && r > 0; this.corner = ok ? kind : 'none'; this.cr = ok ? r : 0; }
  private quad(p: Vec2): Vec2[] | null { const [a, b] = this.pts; if (!a) return null; if (this.mode === '3-point') { if (!b) return null;
      const n = left(unitV(sub2(b, a))), o = mul2(n, dot2(sub2(p, a), n)); return [a, b, add2(b, o), add2(a, o)]; } const o = this.mode === 'centre' ? sub2(mul2(a, 2), p) : a;
    return [o, { x: p.x, y: o.y }, p, { x: o.x, y: p.y }]; }
  private shape(q: Vec2[] | null): Geo | null { if (!q || !far(q[0]!, q[1]!) || !far(q[1]!, q[2]!)) return null; const v = area(q) < 0 ? [...q].reverse() : q;
    const d = this.cr, side = Math.min(dist2(v[0]!, v[1]!), dist2(v[1]!, v[2]!)); if (this.corner === 'none' || 2 * d >= side - TOL) return { type: 'polyline', points: v, closed: true };
    const k = this.corner === 'fillet' ? Math.tan(Math.PI / 8) : 0; const points = v.flatMap((p, i) => [v[(i + 3) % 4]!, v[(i + 1) % 4]!].map(o => add2(p, mul2(unitV(sub2(o, p)), d))));
    return { type: 'polyline', points, bulges: points.map((_, i) => (i % 2 ? 0 : k)), closed: true }; }
  private build(c: ToolContext, p: Vec2): void { const q = this.quad(p), g = this.shape(q); if (!g) { this.warning = 'Rectangle has zero size.'; return; }
    const tooBig = this.corner !== 'none' && g.type === 'polyline' && g.points.length === 4; this.emit(c, [g]); this.cancel();
    if (tooBig) this.warning = 'Corner size too large; sharp corners used.'; }
  protected point(c: ToolContext, p: Vec2): void { if (this.pts.length >= (this.mode === '3-point' ? 2 : 1)) this.build(c, p);
    else if (!this.pts.length || far(this.pts[0]!, p)) this.pts.push(p); }
  text(c: ToolContext, input: string): void { const a = this.pts[0], m = /^([^,@<]+),([^,@<]+)$/.exec(input.trim());
    const w = m && length(m[1]!, this.unit), h = m && length(m[2]!, this.unit); if (!a || this.mode === '3-point' || !w || !h) { super.text(c, input); return; }
    const sx = this.cur && this.cur.x < a.x ? -1 : 1, sy = this.cur && this.cur.y < a.y ? -1 : 1; const k = this.mode === 'centre' ? 0.5 : 1; this.warning = null; this.style = c.style;
    this.build(c, { x: a.x + sx * w.value * k, y: a.y + sy * h.value * k }); }
  protected value(c: ToolContext, v: number, raw: number): void { const [a, b] = this.pts; if (this.mode !== '3-point' || !a || !b) { super.value(c, v, raw); return; }
    const n = left(unitV(sub2(b, a))), s = this.cur && dot2(sub2(this.cur, a), n) < 0 ? -1 : 1; this.build(c, add2(a, mul2(n, s * v))); }
  protected command(c: ToolContext, k: string): boolean { if (k !== 'M') return super.command(c, k); this.setMode(RECT_MODES[(RECT_MODES.indexOf(this.mode) + 1) % RECT_MODES.length]!);
    return true; }
  protected draft(tip: Vec2 | null): Geo[] { const g = tip ? this.shape(this.quad(tip)) : null; return g ? [g] : this.rubber(tip); }
  fields(): { name: string; value: string }[] { const t = this.tip(), q = t && this.quad(t);
    return [{ name: 'width', value: this.fmt(q ? dist2(q[0]!, q[1]!) : 0) }, { name: 'height', value: this.fmt(q ? dist2(q[1]!, q[2]!) : 0) }]; }
  protected step(): string { const want = !this.pts.length ? (this.mode === 'centre' ? 'centre point' : 'first corner')
      : this.mode === '3-point' ? (this.pts.length === 1 ? 'end of first edge' : 'height') : 'other corner or width,height'; return `RECTANG (${this.mode}) Specify ${want} or [Mode]:`; }
}

export const CIRCLE_MODES = ['centre-radius', 'centre-diameter', '2-point', '3-point', 'tan-tan-radius'] as const;
export type CircleMode = (typeof CIRCLE_MODES)[number];
export type PickEntity = (p: Vec2) => DrawEntity | null | undefined;
type Curve = { o: Vec2; d: Vec2 } | { c: Vec2; r: number };

function curveOf(e: DrawEntity, p: Vec2): Curve | null {
  if (e.type === 'line') return far(e.a, e.b) ? { o: e.a, d: unitV(sub2(e.b, e.a)) } : null;
  if (e.type === 'circle' || e.type === 'arc') return { c: e.center, r: e.radius };
  if (e.type !== 'polyline') return null;
  let best: Curve | null = null, bd = Infinity;
  const n = e.points.length;
  for (let i = 0; i < (e.closed ? n : n - 1); i++) { const a = e.points[i]!, b = e.points[(i + 1) % n]!, k = e.bulges?.[i] ?? 0; const arc = k ? arcFromBulge(a, b, k) : null;
    const d = arc ? Math.abs(dist2(p, arc.center) - arc.radius) : closestOnSeg(p, a, b).dist;
    if (far(a, b) && d < bd) { bd = d; best = arc ? { c: arc.center, r: arc.radius } : { o: a, d: unitV(sub2(b, a)) }; } }
  return best;
}
const loci = (k: Curve, r: number): Curve[] => 'o' in k
  ? [r, -r].map(s => ({ o: add2(k.o, mul2(left(k.d), s)), d: k.d }))
  : [k.r + r, Math.abs(k.r - r)].filter(x => x > TOL).map(x => ({ c: k.c, r: x }));
function meet(a: Curve, b: Curve): Vec2[] {
  if ('o' in a && 'o' in b) { const den = cross2(a.d, b.d); return Math.abs(den) < 1e-9 ? [] : [add2(a.o, mul2(a.d, cross2(sub2(b.o, a.o), b.d) / den))]; }
  if ('c' in a && 'c' in b) return circleCircleIntersect(a.c, a.r, b.c, b.r);
  const l = 'o' in a ? a : (b as { o: Vec2; d: Vec2 }), k = 'c' in a ? a : (b as { c: Vec2; r: number });
  const f = add2(l.o, mul2(l.d, dot2(sub2(k.c, l.o), l.d))), h2 = k.r * k.r - dist2(f, k.c) ** 2;
  if (h2 < -TOL) return [];
  const h = Math.sqrt(Math.max(0, h2));
  return [add2(f, mul2(l.d, h)), sub2(f, mul2(l.d, h))];
}
function touch(k: Curve, o: Vec2, r: number): Vec2 {
  if ('o' in k) return add2(k.o, mul2(k.d, dot2(sub2(o, k.o), k.d)));
  const u = mul2(unitV(sub2(o, k.c)), k.r), p = add2(k.c, u), q = sub2(k.c, u);
  return Math.abs(dist2(p, o) - r) <= Math.abs(dist2(q, o) - r) ? p : q;
}

export class CircleTool extends DrawTool {
  readonly name = 'circle';
  mode: CircleMode = 'centre-radius';
  private picks: { k: Curve; p: Vec2 }[] = [];
  private lastR = 0;
  constructor(private readonly pickEntity?: PickEntity, unit = 0.001) { super(unit); }
  get busy(): boolean { return this.pts.length > 0 || this.picks.length > 0; }
  setMode(m: CircleMode): void { this.cancel(); this.mode = m; }
  private solve(p: Vec2): Geo | null { const [a, b] = this.pts; if (!a) return null; if (this.mode === '3-point') { const f = b && circleFrom3(a, b, p);
      return f ? { type: 'circle', center: f.center, radius: f.radius } : null; } if (!far(a, p)) return null; const center = this.mode === '2-point' ? mid(a, p) : a;
    return { type: 'circle', center, radius: dist2(a, p) / (this.mode === 'centre-radius' ? 1 : 2) }; }
  private ttr(r: number): Geo | null { const [a, b] = this.picks; if (!a || !b || !(r > 0)) return null; let best: Vec2 | null = null, score = Infinity;
    for (const x of loci(a.k, r)) for (const y of loci(b.k, r)) for (const o of meet(x, y)) { const s = dist2(touch(a.k, o, r), a.p) + dist2(touch(b.k, o, r), b.p);
      if (s < score - 1e-9) { score = s; best = o; } } return best && { type: 'circle', center: best, radius: r }; }
  private done(c: ToolContext, g: Geo | null): void { if (!g || g.type !== 'circle') { this.warning = 'No valid circle for that input.'; return; } this.lastR = g.radius; this.emit(c, [g]);
    this.cancel(); }
  pointerDown(c: ToolContext, p: Vec2, button: 0 | 1 | 2): void { if (this.mode !== 'tan-tan-radius' || button !== 0) { super.pointerDown(c, p, button); return; } this.style = c.style;
    if (this.picks.length === 2) { this.warning = 'Type the radius.'; return; } const e = fin(p) ? this.pickEntity?.(p) : null, k = e ? curveOf(e, p) : null;
    if (k) { this.picks.push({ k, p }); this.warning = null; } else this.warning = 'Pick a line, arc, circle or polyline.'; }
  protected point(c: ToolContext, p: Vec2): void { if (this.mode === 'tan-tan-radius') return; if (this.pts.length >= (this.mode === '3-point' ? 2 : 1)) this.done(c, this.solve(p));
    else if (!this.pts.length || far(this.pts[0]!, p)) this.pts.push(p); }
  protected value(c: ToolContext, v: number, raw: number): void { const a = this.pts[0]; if (this.mode === 'tan-tan-radius') this.done(c, this.ttr(v));
    else if (a && (this.mode === 'centre-radius' || this.mode === 'centre-diameter')) {
      this.done(c, v > 0 ? { type: 'circle', center: a, radius: this.mode === 'centre-radius' ? v : v / 2 } : null); } else super.value(c, v, raw); }
  protected command(c: ToolContext, k: string): boolean { if (k === 'M') this.setMode(CIRCLE_MODES[(CIRCLE_MODES.indexOf(this.mode) + 1) % CIRCLE_MODES.length]!);
    else if (k === 'U' && this.picks.length) this.picks.pop(); else return super.command(c, k); return true; }
  finish(c: ToolContext): void { if (this.picks.length === 2 && this.lastR) this.done(c, this.ttr(this.lastR)); else this.cancel(); }
  cancel(): void { super.cancel(); this.picks = []; }
  protected draft(tip: Vec2 | null): Geo[] { const g = tip ? this.solve(tip) : null; return g ? [g] : this.rubber(tip); }
  fields(): { name: string; value: string }[] { const t = this.tip(), g = t && this.solve(t); return [{ name: 'radius', value: this.fmt(g && g.type === 'circle' ? g.radius : 0) }]; }
  protected step(): string { const n = this.pts.length; const want = this.mode === 'tan-tan-radius' ? ['first tangent object', 'second tangent object', 'radius'][this.picks.length]!
      : this.mode === '3-point' ? ['first point', 'second point', 'third point'][n]!
        : this.mode === '2-point' ? ['first diameter end', 'second diameter end'][n]!
          : n ? (this.mode === 'centre-radius' ? 'radius' : 'diameter') : 'centre point'; return `CIRCLE (${this.mode}) Specify ${want} or [Mode]:`; }
}

export type SplineMode = 'fit' | 'control';

export class SplineTool extends DrawTool {
  readonly name = 'spline';
  mode: SplineMode = 'fit';
  setMode(m: SplineMode): void { this.cancel(); this.mode = m; }
  private build(points: Vec2[], closed: boolean): Extract<Geo, { type: 'spline' }> | null { const ps = closed ? [...points, points[0]!] : points; if (ps.length < 2) return null;
    const degree = Math.min(3, ps.length - 1); if (this.mode === 'fit') return { type: 'spline', ...fitSplineThrough(ps, degree), closed }; const spans = ps.length - degree;
    const knots = Array.from({ length: ps.length + degree + 1 }, (_, i) => Math.min(spans, Math.max(0, i - degree)) / spans);
    return { type: 'spline', degree, controlPoints: [...ps], knots, closed }; }
  protected point(_c: ToolContext, p: Vec2): void { const b = this.from(); if (!b || far(b, p)) this.pts.push(p); }
  private commitSpline(c: ToolContext, closed: boolean): void { const g = this.build(this.pts, closed); if (g) this.emit(c, [g]); this.cancel(); }
  finish(c: ToolContext): void { this.commitSpline(c, false); }
  protected command(c: ToolContext, k: string): boolean { if (k === 'M') this.setMode(this.mode === 'fit' ? 'control' : 'fit'); else if (k === 'C') {
      if (this.pts.length < 3) this.warning = 'Close needs three points.'; else this.commitSpline(c, true); } else return super.command(c, k); return true; }
  protected draft(tip: Vec2 | null): Geo[] { const b = this.from(), ps = tip && (!b || far(b, tip)) ? [...this.pts, tip] : this.pts; const g = this.build(ps, false); if (!g) return [];
    const curve: Geo = { type: 'polyline', points: tessellateSpline(g.degree, g.controlPoints, g.knots), closed: false };
    return this.mode === 'control' ? [curve, { type: 'polyline', points: ps, closed: false }] : [curve]; }
  protected step(): string { const want = this.pts.length ? 'next point or [Close/Undo/Mode]' : 'first point or [Mode]';
    return `SPLINE (${this.mode === 'fit' ? 'fit points' : 'control vertices'}) Specify ${want}:`; }
}

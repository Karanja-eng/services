import type { BeamElement, BIMElement, BIMModel, ColumnElement, DoorElement, DrawEntity, FinishLayer, FurnitureElement, MepSegmentElement, Polygon, ProxyElement, RoofElement, SlabElement, SpaceElement, StairElement, Vec2, Vec3, WallElement, WindowElement } from './bim-contract';

export type TransformOp = { kind: 'move'; d: Vec3 } | { kind: 'rotate'; pivot: Vec2; angle: number } | { kind: 'mirror'; a: Vec2; b: Vec2 } | { kind: 'scale'; base: Vec2; factor: number };
export interface Xf { p(q: Vec2): Vec2; v(q: Vec2): Vec2; a(r: number): number; f: number; dz: number; mir: boolean; sc: boolean }

const TAU = 2 * Math.PI;
const fin = (...n: number[]): boolean => n.every(Number.isFinite);
const neg = (x: number): number => (x === 0 ? 0 : -x);
export const nAng = (a: number): number => { const r = a - TAU * Math.round(a / TAU); return Math.abs(r) < 1e-12 ? 0 : r; };

export function validOp(op: TransformOp): string | null {
  switch (op.kind) {
    case 'move': return fin(op.d.x, op.d.y, op.d.z) ? null : 'move: non-finite offset';
    case 'rotate': return fin(op.pivot.x, op.pivot.y, op.angle) ? null : 'rotate: non-finite pivot/angle';
    case 'mirror': return fin(op.a.x, op.a.y, op.b.x, op.b.y) && Math.hypot(op.b.x - op.a.x, op.b.y - op.a.y) > 1e-12 ? null : 'mirror: degenerate or non-finite axis';
    case 'scale': return fin(op.base.x, op.base.y, op.factor) && op.factor > 1e-12 ? null : 'scale: factor must be finite and > 0';
  }
}

export function makeXf(op: TransformOp): Xf {
  const id = (q: Vec2): Vec2 => ({ x: q.x, y: q.y });
  switch (op.kind) {
    case 'move': { const { x, y, z } = op.d; return { p: q => ({ x: q.x + x, y: q.y + y }), v: id, a: r => r, f: 1, dz: z, mir: false, sc: false }; }
    case 'rotate': {
      const t = nAng(op.angle), c = Math.cos(t), s = Math.sin(t), o = op.pivot;
      const v = (q: Vec2): Vec2 => ({ x: c * q.x - s * q.y, y: s * q.x + c * q.y });
      return { p: q => { const r = v({ x: q.x - o.x, y: q.y - o.y }); return { x: r.x + o.x, y: r.y + o.y }; }, v, a: r => r + t, f: 1, dz: 0, mir: false, sc: false };
    }
    case 'mirror': {
      const a = op.a, dx = op.b.x - a.x, dy = op.b.y - a.y, l2 = dx * dx + dy * dy, L2 = 2 * Math.atan2(dy, dx);
      const v = (q: Vec2): Vec2 => { const t = (2 * (q.x * dx + q.y * dy)) / l2; return { x: dx * t - q.x, y: dy * t - q.y }; };
      return { p: q => { const r = v({ x: q.x - a.x, y: q.y - a.y }); return { x: r.x + a.x, y: r.y + a.y }; }, v, a: r => L2 - r, f: 1, dz: 0, mir: true, sc: false };
    }
    case 'scale': { const o = op.base, f = op.factor; return { p: q => ({ x: o.x + (q.x - o.x) * f, y: o.y + (q.y - o.y) * f }), v: q => ({ x: q.x * f, y: q.y * f }), a: r => r, f, dz: 0, mir: false, sc: true }; }
  }
}

const area = (r: Vec2[]): number => { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += p.x * q.y - q.x * p.y; } return s; };
export const orientRing = (r: Vec2[], ccw: boolean): Vec2[] => (r.length > 2 && (area(r) > 0) !== ccw ? [r[0], ...r.slice(1).reverse()] : r);
function nk(o: object, e: object, keys: string[], fn: (v: number) => number): void {
  const s = e as Record<string, unknown>, t = o as Record<string, unknown>;
  for (const k of keys) { const v = s[k]; if (typeof v === 'number') t[k] = fn(v); }
}

export function transformElement(el: BIMElement, op: TransformOp, _model: BIMModel): Partial<BIMElement> {
  if (validOp(op)) return {};
  const X = makeXf(op), P = X.p, f = X.f, m = X.mir, dz = X.dz;
  const S = (o: object, keys: string[]): void => { if (X.sc) nk(o, el, keys, v => v * f); };
  const Z = (o: object, k: string): void => { if (dz) nk(o, el, [k], v => v + dz); };
  const ring = (r: Vec2[], ccw: boolean): Vec2[] => { const q = r.map(P); return m ? orientRing(q, ccw) : q; };
  const p3 = (q: Vec3): Vec3 => ({ ...P(q), z: q.z + dz });
  switch (el.kind) {
    case 'wall': {
      const o: Partial<WallElement> = { path: el.path.map(P) };
      if (m) {
        if (el.bulges) o.bulges = el.bulges.map(neg);
        o.justification = el.justification === 'left' ? 'right' : el.justification === 'right' ? 'left' : 'center';
        o.finishes = el.finishes.map((x): FinishLayer => ({ ...x, side: x.side === 'left' ? 'right' : 'left' }));
      }
      if (X.sc) o.finishes = el.finishes.map((x): FinishLayer => ({ ...x, thickness: x.thickness * f }));
      S(o, ['thickness', 'height']); Z(o, 'baseOffset'); return o;
    }
    case 'column': {
      const o: Partial<ColumnElement> = { position: P(el.position), rotation: X.a(el.rotation) };
      if (m && el.shape === 'T') o.rotation = X.a(el.rotation) + Math.PI;
      if (m && el.shape === 'L') Object.assign(o, { rotation: X.a(el.rotation) - Math.PI / 2, width: el.depth, depth: el.width, webThickness: el.flangeThickness, flangeThickness: el.webThickness });
      S(o, ['width', 'depth', 'webThickness', 'flangeThickness', 'height']); Z(o, 'baseOffset'); return o;
    }
    case 'beam': { const o: Partial<BeamElement> = { start: P(el.start), end: P(el.end) }; S(o, ['width', 'depth', 'flangeWidth', 'flangeThickness', 'webThickness']); Z(o, 'topZ'); return o; }
    case 'slab': { const o: Partial<SlabElement> = { boundary: ring(el.boundary, true), holes: el.holes.map(h => ring(h, false)), spanDirection: X.a(el.spanDirection) }; S(o, ['thickness']); Z(o, 'topZ'); return o; }
    case 'roof': { const o: Partial<RoofElement> = { boundary: ring(el.boundary, true), ridgeAngle: X.a(el.ridgeAngle) }; S(o, ['overhang', 'thickness']); Z(o, 'baseZ'); return o; }
    case 'space': { const o: Partial<SpaceElement> = { boundary: ring(el.boundary, true), holes: el.holes.map(h => ring(h, false)) }; if (X.sc) o.area = el.area * f * f; return o; }
    case 'door': case 'window': {
      const o: Partial<DoorElement | WindowElement> = { position: P(el.position), rotation: X.a(el.rotation) };
      if (m) { o.hinge = el.hinge === 'left' ? 'right' : 'left'; o.swingSide = el.swingSide === 1 ? -1 : 1; }
      S(o, ['width', 'height', 'frameWidth', 'frameDepth', 'distance']); Z(o, 'sillHeight'); return o;
    }
    case 'stair': { const o: Partial<StairElement> = { origin: P(el.origin), direction: X.a(el.direction) }; if (m) o.turn = el.turn === 'left' ? 'right' : 'left'; S(o, ['width', 'treadDepth', 'landingDepth']); Z(o, 'baseZ'); return o; }
    case 'furniture': { const o: Partial<FurnitureElement> = { position: P(el.position), rotation: X.a(el.rotation) + (m ? Math.PI : 0) }; if (m) o.mirrored = !el.mirrored; S(o, ['width', 'depth', 'height']); Z(o, 'z'); return o; }
    case 'mep_segment': {
      const s = el.section, o: Partial<MepSegmentElement> = { path: el.path.map(p3) };
      if (X.sc) o.section = s.shape === 'round' ? { shape: 'round', diameter: s.diameter * f } : { shape: 'rect', width: s.width * f, height: s.height * f };
      return o;
    }
    case 'mep_fixture': return { position: p3(el.position), rotation: X.a(el.rotation) };
    case 'proxy': {
      const o: Partial<ProxyElement> = { footprint: ring(el.footprint, true) };
      S(o, ['height']);
      Z(o, 'baseZ');
      return o;
    }
  }
}

export function transformDrawEntity(e: DrawEntity, op: TransformOp): DrawEntity {
  if (validOp(op)) return e;
  const X = makeXf(op), P = X.p, f = X.f, m = X.mir;
  const rg = (r: Vec2[], ccw: boolean): Vec2[] => (m ? orientRing(r.map(P), ccw) : r.map(P));
  const poly = (g: Polygon): Polygon => ({ outer: rg(g.outer, true), holes: g.holes.map(h => rg(h, false)) });
  switch (e.type) {
    case 'line': return { ...e, a: P(e.a), b: P(e.b) };
    case 'polyline': return { ...e, points: e.points.map(P), ...(m && e.bulges ? { bulges: e.bulges.map(neg) } : {}) };
    case 'arc': return { ...e, center: P(e.center), radius: e.radius * f, start: X.a(m ? e.end : e.start), end: X.a(m ? e.start : e.end) };
    case 'circle': return { ...e, center: P(e.center), radius: e.radius * f };
    case 'ellipse': return { ...e, center: P(e.center), major: X.v(e.major), start: m ? neg(e.end) : e.start, end: m ? neg(e.start) : e.end };
    case 'spline': return { ...e, controlPoints: e.controlPoints.map(P) };
    case 'text': {
      let r = X.a(e.rotation), an = e.anchor;
      if (m && Math.cos(r) < -1e-9) { r += Math.PI; an = an === 'left' ? 'right' : an === 'right' ? 'left' : 'center'; }
      return { ...e, position: P(e.position), height: e.height * f, rotation: r, anchor: an };
    }
    case 'hatch': return { ...e, polygons: e.polygons.map(poly), scale: e.scale * f, angle: X.a(e.angle) };
    case 'dimension': return { ...e, defPoints: e.defPoints.map(P), textPosition: P(e.textPosition), value: X.sc && e.dimKind !== 'angular' ? e.value * f : e.value, graphics: e.graphics.map(g => transformDrawEntity(g, op)) };
    case 'insert': return { ...e, position: P(e.position), rotation: X.a(e.rotation), scale: { x: e.scale.x * f, y: m ? neg(e.scale.y) : e.scale.y * f } };
    case 'leader': return { ...e, points: e.points.map(P) };
  }
}
import { describe, expect, it } from 'vitest';
import type { DrawEntity, Vec2 } from './bim-contract';
import { createSnapEngine } from './snap-engine';
import type { SnapKey, SnapModes } from './snap-engine';
import { createGrid } from './grid';
import { parseCoordinate } from './coord-input';

const v = (x: number, y: number): Vec2 => ({ x, y });
let uid = 0;
const E = (o: object) => ({ id: `e${uid++}`, style: { layer: '0' }, ...o }) as unknown as DrawEntity;
const L = (a: Vec2, b: Vec2) => E({ type: 'line', a, b });
const KEYS: SnapKey[] = ['endpoint', 'midpoint', 'center', 'quadrant', 'node', 'intersection', 'apparent', 'perpendicular', 'tangent', 'nearest', 'extension', 'parallel', 'polar', 'ortho', 'tracking', 'grid'];
const mk = (es: DrawEntity[], on: SnapKey[], extra: Partial<SnapModes> = {}, o = {}) => {
  const e = createSnapEngine({ ...o, modes: { ...(Object.fromEntries(KEYS.map(k => [k, on.includes(k)])) as Partial<SnapModes>), ...extra } });
  e.setView({ pxToWorld: 0.01, origin: v(0, 0) }); e.setEntities(es); return e;
};
const at = (p: Vec2, x: number, y: number) => { expect(p.x).toBeCloseTo(x, 5); expect(p.y).toBeCloseTo(y, 5) };
const ARC = E({ type: 'arc', center: v(0, 0), radius: 5, start: 0, end: Math.PI / 2 }), CIR = E({ type: 'circle', center: v(0, 0), radius: 5 }), R2 = 5 * Math.SQRT1_2;

describe('object snaps per entity type', () => {
  const C: [string, DrawEntity, SnapKey, Vec2][] = [
    ['line endpoint', L(v(0, 0), v(10, 0)), 'endpoint', v(10, 0)],
    ['polyline midpoint', E({ type: 'polyline', points: [v(0, 0), v(4, 0), v(4, 4)], closed: false }), 'midpoint', v(4, 2)],
    ['arc endpoint', ARC, 'endpoint', v(5, 0)], ['arc midpoint', ARC, 'midpoint', v(R2, R2)], ['arc center', ARC, 'center', v(0, 0)],
    ['circle quadrant', CIR, 'quadrant', v(0, 5)], ['circle center', CIR, 'center', v(0, 0)],
    ['ellipse center', E({ type: 'ellipse', center: v(2, 2), major: v(3, 0), ratio: 0.5, start: 0, end: Math.PI * 2 }), 'center', v(2, 2)],
    ['text node', E({ type: 'text', position: v(1, 1), height: 0.2, rotation: 0, content: 'A', anchor: 'left' }), 'node', v(1, 1)],
    ['insert node', E({ type: 'insert', block: 'B', position: v(1, 1), rotation: 0, scale: v(1, 1) }), 'node', v(1, 1)],
    ['hatch endpoint', E({ type: 'hatch', polygons: [{ outer: [v(0, 0), v(2, 0), v(2, 2), v(0, 2)], holes: [] }], pattern: 'X', scale: 1, angle: 0 }), 'endpoint', v(2, 2)],
    ['leader midpoint', E({ type: 'leader', points: [v(0, 0), v(0, 6)], arrow: 'none' }), 'midpoint', v(0, 3)],
    ['dimension endpoint', E({ type: 'dimension', dimKind: 'linear', defPoints: [v(0, 0), v(3, 0)], textPosition: v(1.5, 0.5), value: 3, styleName: 's', graphics: [L(v(0, 0), v(3, 0))] }), 'endpoint', v(3, 0)],
    ['spline endpoint', E({ type: 'spline', degree: 1, controlPoints: [v(0, 0), v(2, 2), v(4, 0)], knots: [0, 0, 1, 2, 2], closed: false }), 'endpoint', v(4, 0)],
  ];
  it.each(C)('%s', (_n, ent, kind, p) => { const r = mk([ent], [kind]).snap(v(p.x + 0.03, p.y + 0.02)); expect(r.kind).toBe(kind); at(r.point, p.x, p.y); expect(r.guides.length).toBeGreaterThan(0) });
});

describe('geometric snaps', () => {
  it('intersection line x arc', () => { const r = mk([L(v(-6, 3), v(6, 3)), E({ type: 'arc', center: v(0, 0), radius: 5, start: 0, end: Math.PI })], ['intersection']).snap(v(4.03, 3.02)); expect(r.kind).toBe('intersection'); at(r.point, 4, 3) });
  it('perpendicular and tangent from external point', () => {
    let r = mk([L(v(0, 0), v(10, 0))], ['perpendicular']).snap(v(3.04, 0.03), v(3, 5)); expect(r.kind).toBe('perpendicular'); at(r.point, 3, 0);
    r = mk([CIR], ['tangent']).snap(v(1.92, 4.6), v(13, 0)); expect(r.kind).toBe('tangent'); at(r.point, 25 / 13, 60 / 13);
  });
  it('polar 45 and ortho lock', () => {
    const r = mk([], ['polar'], { polarIncrements: [45] }).snap(v(10, 10.05), v(0, 0)); expect(r.kind).toBe('polar'); expect(r.point.x).toBeCloseTo(r.point.y, 9); expect(r.label).toMatch(/^Polar: 45°</);
    const o = mk([], ['ortho']); at(o.snap(v(10, 0.7), v(0, 0)).point, 10, 0); at(o.snap(v(0.6, 10), v(0, 0)).point, 0, 10);
  });
  it('tracking intersection of two acquired points', () => {
    const e = mk([L(v(2, 0), v(2.5, 0)), L(v(0, 3), v(0, 3.5))], ['endpoint', 'tracking']);
    expect(e.acquire(v(2.01, 0.01))).toBe(true); expect(e.acquire(v(0.01, 3.02))).toBe(true);
    const r = e.snap(v(2.04, 3.05)); expect(r.label).toBe('Tracking intersection'); at(r.point, 2, 3);
    e.clearTracking(); expect(e.snap(v(2.04, 3.05)).kind).toBe('none');
  });
  it('rotated grid + LOD + engine grid mode', () => {
    const g = createGrid({ spacing: 1, majorEvery: 5, origin: v(1, 1), rotation: Math.PI / 6 }), q = g.snapPoint(v(3.2, 2.9)), c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const u = (q.x - 1) * c + (q.y - 1) * s, w = -(q.x - 1) * s + (q.y - 1) * c; expect(u).toBeCloseTo(Math.round(u), 9); expect(w).toBeCloseTo(Math.round(w), 9);
    const box = { min: v(-20, -20), max: v(20, 20) }; expect(g.lines(box, 0.01).length).toBeGreaterThan(g.lines(box, 0.5).length);
    const r = mk([], ['grid'], {}, { grid: g }).snap(v(3.2, 2.9)); expect(r.kind).toBe('grid'); at(r.point, q.x, q.y);
  });
  it('priority order is respected and configurable', () => {
    const es = [L(v(0, 0), v(10, 0))], raw = v(9.95, 0.02);
    expect(mk(es, ['endpoint', 'nearest', 'midpoint']).snap(raw).kind).toBe('endpoint');
    expect(mk(es, ['endpoint', 'nearest'], {}, { priority: ['nearest', 'endpoint'] }).snap(raw).kind).toBe('nearest');
  });
});

describe('coordinate parser', () => {
  const T: [string, number, [number | null, number | null, number | null] | null, Vec2?][] = [
    ['10,5', 1, [10, 5, null]], ['@3,4', 1, [4, 5, null], v(1, 1)], ['@5<45', 1, [1 + R2, 1 + R2, 5], v(1, 1)], ['5<90', 1, [0, 5, 5]],
    ['3000', 0.001, [null, null, 3]], ['3.5m', 0.001, [null, null, 3.5]], ['2ft', 1, [null, null, 0.6096]], ['12in', 1, [null, null, 0.3048]],
    ['150cm', 1, [null, null, 1.5]], ['10;5', 1, [10, 5, null]], ['10 5', 1, [10, 5, null]], ['@2m,50cm', 1, [3, 1.5, null], v(1, 1)],
    ['@-2,.5', 1, [-1, 1.5, null], v(1, 1)], ['100,200', 0.001, [0.1, 0.2, null]], ['abc', 1, null], ['@1,2', 1, null], ['', 1, null],
  ];
  it.each(T)('%s', (s, u, exp, last) => {
    const r = parseCoordinate(s, last, u);
    if (!exp) return void expect(r.error).toBeTruthy();
    expect(r.error).toBeUndefined();
    if (exp[0] !== null) at(r.point as Vec2, exp[0], exp[1] as number); else expect(r.point).toBeUndefined();
    if (exp[2] !== null) expect(r.distance).toBeCloseTo(exp[2], 9);
  });
  it('direct distance follows cursor direction', () => at(parseCoordinate('3000', v(1, 1), 0.001, v(0, 2)).point as Vec2, 1, 4));
});

it('benchmark: 50k entities, 100 snaps < 20 ms', () => {
  let s = 7; const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296, es: DrawEntity[] = [], st: Vec2[] = [];
  for (let i = 0; i < 50000; i++) { const a = v(r() * 1000, r() * 1000); st.push(a); es.push(L(a, v(a.x + r() * 3, a.y + r() * 3))) }
  const e = mk(es, ['endpoint', 'midpoint', 'intersection', 'perpendicular', 'nearest', 'tracking']); e.setView({ pxToWorld: 0.05, origin: v(0, 0) });
  const run = (o: number, k: number) => { for (let i = 0; i < k; i++) { const a = st[(o + i * 491) % 50000]; e.snap(v(a.x + 0.1, a.y + 0.1), v(a.x + 5, a.y)) } };
  run(0, 20); const t0 = performance.now(); run(1000, 100); expect(performance.now() - t0).toBeLessThan(20); e.dispose();
});

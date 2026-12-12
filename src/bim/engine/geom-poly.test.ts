import { describe, it, expect } from 'vitest';
import type { Polygon, Vec2 } from './bim-contract';
import { polyArea, polygonBoolean, offsetPolygon, offsetPolyline, strokePolyline, triangulate, polygonsFromSegments, pointInPolygon, clipSegmentToPolygon, clipPolylineToBox, polygonCentroid, isSimplePolygon, simplifyPolyline } from './geom-poly';

const sq = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const pg = (o: Vec2[], ...h: Vec2[][]): Polygon => ({ outer: o, holes: h });
const area = (ps: Polygon[]) => ps.reduce((s, p) => s + polyArea(p.outer) + p.holes.reduce((t, h) => t + polyArea(h), 0), 0);
const ring = (r: Vec2[]): [Vec2, Vec2][] => r.map((p, i) => [p, r[(i + 1) % r.length]]);
const normalised = (ps: Polygon[]) => ps.every(p => polyArea(p.outer) > 0 && p.holes.every(h => polyArea(h) < 0));

describe('polygonBoolean', () => {
  const A = [pg(sq(0, 0, 2, 2))], B = [pg(sq(1, 1, 3, 3))];
  it('overlapping squares', () => {
    expect(area(polygonBoolean(A, B, 'union'))).toBeCloseTo(7, 9);
    expect(area(polygonBoolean(A, B, 'intersection'))).toBeCloseTo(1, 9);
    expect(area(polygonBoolean(A, B, 'difference'))).toBeCloseTo(3, 9);
    const x = polygonBoolean(A, B, 'xor'); expect(area(x)).toBeCloseTo(6, 9); expect(x.length).toBe(2); expect(normalised(x)).toBe(true);
  });
  it('square with hole minus square', () => {
    const r = polygonBoolean([pg(sq(0, 0, 4, 4), sq(1, 1, 3, 3).reverse())], [pg(sq(2, -1, 5, 5))], 'difference');
    expect(area(r)).toBeCloseTo(6, 9); expect(normalised(r)).toBe(true);
    const h = polygonBoolean([pg(sq(0, 0, 4, 4), sq(1, 1, 3, 3))], [], 'union'); expect(h[0].holes.length).toBe(1); expect(normalised(h)).toBe(true);
  });
  it('shared edge, identical, collinear overlap, vertex on edge', () => {
    const u = polygonBoolean([pg(sq(0, 0, 1, 1))], [pg(sq(1, 0, 2, 1))], 'union');
    expect(u.length).toBe(1); expect(u[0].outer.length).toBe(4); expect(area(u)).toBeCloseTo(2, 9);
    const i = polygonBoolean(A, A, 'union'); expect(i.length).toBe(1); expect(area(i)).toBeCloseTo(4, 9);
    expect(polygonBoolean(A, A, 'difference').length).toBe(0);
    const c = polygonBoolean([pg(sq(0, 0, 2, 1))], [pg(sq(1, 0, 3, 1))], 'union'); expect(c[0].outer.length).toBe(4); expect(area(c)).toBeCloseTo(3, 9);
    const v = polygonBoolean(A, [pg([{ x: 2, y: 1 }, { x: 3, y: 0 }, { x: 3, y: 2 }])], 'union'); expect(v.length).toBe(2); expect(area(v)).toBeCloseTo(5, 9);
  });
});

describe('offset / stroke', () => {
  const S = pg(sq(0, 0, 2, 2));
  it('offset square ±d', () => {
    expect(area(offsetPolygon(S, 0.1))).toBeCloseTo(4.84, 9);
    expect(area(offsetPolygon(S, -0.1))).toBeCloseTo(3.24, 9);
    expect(area(offsetPolygon(S, 0.1, 'bevel'))).toBeCloseTo(4.84 - 4 * 0.005, 9);
    expect(area(offsetPolygon(S, 0.1, 'round'))).toBeCloseTo(4.8 + Math.PI * 0.01, 3);
    expect(area(offsetPolygon(pg(sq(0, 0, 4, 4), sq(1, 1, 3, 3).reverse()), 0.5))).toBeCloseTo(24, 9);
  });
  it('stroke L, square cap, closed ring, polyline offset', () => {
    const L = strokePolyline([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }], 0.2, false);
    expect(L.length).toBe(1); expect(area(L)).toBeCloseTo(1.4, 9);
    expect(area(strokePolyline([{ x: 0, y: 0 }, { x: 4, y: 0 }], 0.2, false, 'square'))).toBeCloseTo(0.84, 9);
    const R = strokePolyline(sq(0, 0, 4, 4), 0.2, true); expect(R.length).toBe(1); expect(R[0].holes.length).toBe(1); expect(area(R)).toBeCloseTo(3.2, 9);
    const o = offsetPolyline([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }], 0.5, false);
    [[0, 0.5], [1.5, 0.5], [1.5, 2]].forEach(([x, y], k) => { expect(o[k].x).toBeCloseTo(x, 12); expect(o[k].y).toBeCloseTo(y, 12); });
  });
});

describe('triangulate', () => {
  const triA = (v: Vec2[], ix: number[], i: number) => polyArea([v[ix[i]], v[ix[i + 1]], v[ix[i + 2]]]);
  it('area incl. holes, CCW, CW input with dup/collinear points', () => {
    const o = [{ x: 0, y: 0 }, { x: 0, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 2 }, { x: 4, y: 0 }, { x: 4, y: 0 }];
    const t = triangulate(pg(o, sq(1, 1, 3, 3))); let s = 0;
    for (let i = 0; i < t.indices.length; i += 3) { const a = triA(t.vertices, t.indices, i); expect(a).toBeGreaterThan(0); s += a; }
    expect(s).toBeCloseTo(12, 9);
  });
  it('5000 vertices < 50 ms', () => {
    const n = 5000, c = Array.from({ length: n }, (_, i) => ({ x: 10 * Math.cos((i / n) * 2 * Math.PI), y: 10 * Math.sin((i / n) * 2 * Math.PI) }));
    const t0 = performance.now(), t = triangulate(pg(c)), dt = performance.now() - t0;
    expect(t.indices.length).toBe((n - 2) * 3); expect(dt).toBeLessThan(50);
  });
});

describe('polygonsFromSegments', () => {
  it('2x2 grid → 4 rooms (dangling pruned)', () => {
    const s: [Vec2, Vec2][] = []; for (const k of [0, 1, 2]) s.push([{ x: k, y: 0 }, { x: k, y: 2 }], [{ x: 0, y: k }, { x: 2, y: k }]);
    s.push([{ x: 2, y: 2 }, { x: 2.5, y: 2.5 }]);
    const f = polygonsFromSegments(s, 1e-6); expect(f.length).toBe(4); f.forEach(p => expect(polyArea(p.outer)).toBeCloseTo(1, 9));
  });
  it('room in room → hole', () => {
    const f = polygonsFromSegments([...ring(sq(0, 0, 10, 10)), ...ring(sq(3, 3, 6, 6))], 1e-6);
    expect(f.length).toBe(2); const o = f.find(p => p.holes.length === 1); expect(o).toBeDefined(); expect(area([o as Polygon])).toBeCloseTo(91, 9);
  });
});

describe('utilities', () => {
  const H = pg(sq(0, 0, 4, 4), sq(1, 1, 3, 3).reverse());
  it('point / clip / centroid / simple / simplify / bad input', () => {
    expect(pointInPolygon({ x: 0.5, y: 0.5 }, H)).toBe('in'); expect(pointInPolygon({ x: 2, y: 2 }, H)).toBe('out'); expect(pointInPolygon({ x: 4, y: 2 }, H)).toBe('edge');
    expect(clipSegmentToPolygon({ x: -1, y: 2 }, { x: 5, y: 2 }, H).length).toBe(2);
    expect(clipPolylineToBox([{ x: -1, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 2 }, { x: 0.6, y: 0.5 }], { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } })).toHaveLength(2);
    const c = polygonCentroid(H); expect(c.x).toBeCloseTo(2, 9); expect(c.y).toBeCloseTo(2, 9);
    expect(isSimplePolygon([{ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 0 }, { x: 0, y: 2 }])).toBe(false); expect(isSimplePolygon(sq(0, 0, 1, 1))).toBe(true);
    expect(simplifyPolyline([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], 1e-9)).toHaveLength(2);
    expect(polygonBoolean([pg([{ x: NaN, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }])], [], 'union')).toEqual([]);
  });
});

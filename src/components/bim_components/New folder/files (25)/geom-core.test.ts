import { describe, it, expect } from 'vitest';
import type { Affine2, Box2, Vec2 } from './bim-contract';
import * as G from './geom-core';
const V = (x: number, y: number): Vec2 => ({ x, y });
const rng = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const near = (a: Vec2, b: Vec2, d = 1e-6) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(d);

describe('segments', () => {
  it('crossing, T, parallel, collinear', () => {
    const x = G.segIntersect(V(0, 0), V(2, 2), V(0, 2), V(2, 0));
    expect(x).not.toBeNull(); near(x!.point, V(1, 1)); expect(x!.t).toBeCloseTo(0.5, 9);
    const t = G.segIntersect(V(0, 0), V(2, 0), V(1, 0), V(1, 1));
    expect(t).not.toBeNull(); near(t!.point, V(1, 0)); expect(t!.u).toBeCloseTo(0, 9);
    expect(G.segIntersect(V(0, 0), V(1, 0), V(0, 1), V(1, 1))).toBeNull();
    expect(G.segIntersect(V(0, 0), V(2, 0), V(1, 0), V(3, 0))).toBeNull();
    expect(G.segIntersect(V(0, 0), V(1, 1), V(2, 0), V(3, 1))).toBeNull();
    const o = G.segsCollinearOverlap(V(0, 0), V(2, 0), V(1, 0), V(3, 0));
    expect(o).not.toBeNull(); near(o![0], V(1, 0)); near(o![1], V(2, 0));
    expect(G.lineIntersect(V(0, 0), V(1, 0), V(0, 1), V(0, 1))?.point).toEqual(V(0, 0));
  });
  it('degenerate/NaN never throw', () => {
    expect(G.segIntersect(V(NaN, 0), V(1, 1), V(0, 0), V(1, 0))).toBeNull();
    expect(G.tessellateArc(V(0, 0), -1, 0, 1)).toEqual([]);
    expect(G.convexHull([])).toEqual([]); expect(G.polylineLength([V(1, 1)])).toBe(0);
  });
});
describe('curves', () => {
  it('bulge 1 is a semicircle of length pi*r', () => {
    const a = G.arcFromBulge(V(-1, 0), V(1, 0), 1)!;
    expect(a.radius).toBeCloseTo(1, 9); near(a.center, V(0, 0)); expect(a.ccw).toBe(true);
    expect(G.arcFromBulge(V(0, 0), V(1, 0), 0)).toBeNull();
    const pl = G.bulgePolyline([V(-1, 0), V(1, 0)], [1], false, 1e-5);
    expect(G.polylineLength(pl)).toBeCloseTo(Math.PI, 3); near(pl[0], V(-1, 0), 1e-12); near(pl[pl.length - 1], V(1, 0), 1e-12);
    expect(G.polylineLength(G.bulgePolyline([V(-1, 0), V(1, 0)], [-1], false, 1e-5))).toBeCloseTo(Math.PI, 3);
  });
  it('spline interpolates end and data points', () => {
    const pts = [V(0, 0), V(1, 2), V(3, 3), V(4, 0), V(6, 1)], f = G.fitSplineThrough(pts);
    expect(f.degree).toBe(3);
    const t = G.tessellateSpline(f.degree, f.controlPoints, f.knots, undefined, false, 1e-4);
    near(t[0], pts[0], 1e-9); near(t[t.length - 1], pts[4], 1e-9);
    for (const p of pts) expect(G.projectOnPolyline(p, t).dist).toBeLessThan(1e-3);
  });
  it('circles', () => {
    const c = G.circleFrom3(V(1, 0), V(0, 1), V(-1, 0))!; near(c.center, V(0, 0)); expect(c.radius).toBeCloseTo(1, 9);
    expect(G.circleCircleIntersect(V(0, 0), 1, V(1, 0), 1)).toHaveLength(2);
    expect(G.lineCircleTangents(V(2, 0), V(0, 0), 1)).toHaveLength(2);
    expect(G.segCircleIntersect(V(-2, 0), V(2, 0), V(0, 0), 1)).toHaveLength(2);
  });
});
describe('transforms and hulls', () => {
  it('affine inverse round-trip', () => {
    const m = G.affMul(G.affRotate(0.7, V(1, 2)), G.affMul(G.affScale(2, 3, V(-1, 0.5)), G.affMirror(V(0, 0), V(1, 1))));
    const i = G.affInvert(m); expect(i).not.toBeNull();
    near(G.affApply(i as Affine2, G.affApply(m, V(3.3, -4.4))), V(3.3, -4.4), 1e-9);
    expect(G.affInvert([1, 2, 2, 4, 0, 0])).toBeNull();
  });
  it('mat4 invert', () => {
    const m = G.m4FromTRS({ x: 1, y: 2, z: 3 }, 0.4, { x: 2, y: 2, z: 2 }), i = G.m4Invert(m)!, p = G.m4Apply(i, G.m4Apply(m, { x: 5, y: -1, z: 2 }));
    expect([p.x, p.y, p.z].map(v => Math.round(v * 1e9) / 1e9)).toEqual([5, -1, 2]);
    expect(G.m4Invert(new Array<number>(16).fill(0))).toBeNull();
  });
  it('oriented box recovers rotated rectangle', () => {
    const r = rng(3), pts: Vec2[] = [];
    for (const [x, y] of [[-2, -1], [2, -1], [2, 1], [-2, 1]]) pts.push(V(x, y));
    for (let i = 0; i < 50; i++) pts.push(V((r() - 0.5) * 3.9, (r() - 0.5) * 1.9));
    const m = G.affMul(G.affTranslate(5, -3), G.affRotate(0.6)), b = G.orientedBBox(pts.map(p => G.affApply(m, p)));
    expect([2 * b.halfU, 2 * b.halfV].sort((a, c) => a - c).map(v => +v.toFixed(9))).toEqual([2, 4]); near(b.center, V(5, -3), 1e-9);
    expect(G.convexHull([V(0, 0), V(1, 0), V(2, 0), V(2, 2), V(0, 2), V(1, 1)])).toHaveLength(4);
  });
});
describe('spatial index', () => {
  it('equals brute force incl. after removals', () => {
    const r = rng(7), bx: Box2[] = [];
    for (let i = 0; i < 500; i++) { const x = r() * 100, y = r() * 100; bx.push({ min: V(x, y), max: V(x + r() * 10, y + r() * 10) }); }
    const ix = G.createSpatialIndex<number>(), alive = new Set<number>(); bx.forEach((b, i) => { ix.insert(b, i); alive.add(i); });
    const chk = () => {
      for (let q = 0; q < 60; q++) {
        const x = r() * 100, y = r() * 100, b: Box2 = { min: V(x, y), max: V(x + r() * 30, y + r() * 30) };
        expect(ix.search(b).slice().sort((a, c) => a - c)).toEqual([...alive].filter(i => G.boxOverlaps(bx[i], b)).sort((a, c) => a - c));
      }
      for (let q = 0; q < 20; q++) {
        const p = V(r() * 100, r() * 100), d = (i: number) => Math.hypot(Math.max(bx[i].min.x - p.x, 0, p.x - bx[i].max.x), Math.max(bx[i].min.y - p.y, 0, p.y - bx[i].max.y));
        expect(d(ix.nearest(p)[0])).toBeCloseTo(Math.min(...[...alive].map(d)), 9);
      }
    };
    chk();
    for (let i = 0; i < 500; i++) if (r() < 0.4) { expect(ix.remove(i)).toBe(true); alive.delete(i); }
    expect(ix.size).toBe(alive.size); chk(); expect(ix.remove(-1)).toBe(false);
  });
});

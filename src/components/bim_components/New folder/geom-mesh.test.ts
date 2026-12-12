import { describe, it, expect } from 'vitest';
import type { MeshGeo, Vec3 } from './bim-contract';
import { meshBox, meshBoxOriented, meshCylinder, meshExtrude, meshSweep, meshRevolve, meshFromPlanarFaces, meshMerge, meshTransform, meshWeld, meshBounds, meshVolume, meshArea, meshIsWatertight } from './geom-mesh';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const p = (x: number, y: number) => ({ x, y });
const outward = (m: MeshGeo): boolean => {
  const P = m.positions, N = m.normals, I = m.indices; let s = 0;
  for (let k = 0; k < I.length; k += 3) {
    const [a, b, c] = [I[k], I[k + 1], I[k + 2]].map(i => [P[3 * i], P[3 * i + 1], P[3 * i + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const g = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    s += a[0] * g[0] + a[1] * g[1] + a[2] * g[2];
    const i = I[k]; if (g[0] * N[3 * i] + g[1] * N[3 * i + 1] + g[2] * N[3 * i + 2] <= 0) return false;
  }
  return s > 0;
};
const solid = (m: MeshGeo, vol: number, rel = 1e-5) => { expect(meshIsWatertight(m)).toBe(true); expect(outward(m)).toBe(true); expect(Math.abs(meshVolume(m) - vol) / vol).toBeLessThan(rel); };
const L = { outer: [p(0, 0), p(4, 0), p(4, 2), p(2, 2), p(2, 4), p(0, 4)], holes: [[p(0.5, 0.5), p(0.5, 1.5), p(1.5, 1.5), p(1.5, 0.5)]] };

describe('geom-mesh', () => {
  it('box volume, area, uvs, bounds', () => {
    const m = meshBox(v(2, 3, 4), v(0, 0, 0));
    solid(m, 24); expect(meshArea(m)).toBeCloseTo(52, 5);
    expect(m.uvs?.length).toBe((m.positions.length / 3) * 2);
    expect(meshBounds(m)).toEqual({ min: v(0, 0, 0), max: v(2, 3, 4) });
    const o = meshBoxOriented(v(1, 1, 1), v(2, 1, 3), Math.PI / 6);
    solid(o, 6); expect(meshBounds(o).min.z).toBeCloseTo(-0.5, 6);
  });
  it('extrude L polygon with hole', () => {
    const m = meshExtrude(L, 0, 3);
    solid(m, 33); expect(meshArea(m)).toBeGreaterThan(0);
    expect(meshIsWatertight(meshExtrude(L, 0, 3, { caps: false }))).toBe(false);
    expect(meshVolume(meshExtrude(L, 3, 0))).toBeCloseTo(33, 5);
  });
  it('cylinder between arbitrary points', () => {
    const m = meshCylinder(v(1, 2, 3), v(4, 6, 3), 0.5);
    solid(m, Math.PI * 0.25 * 5, 0.02);
    expect(meshIsWatertight(meshCylinder(v(0, 0, 0), v(0, 0, 1), 1, 16, false))).toBe(false);
    solid(meshCylinder(v(0, 0, 0), v(0, 0, -2), 1, 64), 2 * Math.PI, 0.02);
  });
  it('sweep rectangle along L path, closed loop, open profile', () => {
    const rect = [p(-0.1, -0.2), p(0.1, -0.2), p(0.1, 0.2), p(-0.1, 0.2)];
    solid(meshSweep(rect, [v(0, 0, 0), v(5, 0, 0), v(5, 5, 0)]), 0.8, 1e-4);
    solid(meshSweep(rect.slice().reverse(), [v(0, 0, 0), v(0, 0, 3), v(2, 0, 3), v(2, 2, 5)]), 0.08 * (5 + Math.SQRT2 * 2), 1e-4);
    solid(meshSweep(rect, [v(0, 0, 0), v(4, 0, 0), v(4, 4, 0), v(0, 4, 0)], true, true), 0.08 * 16, 1e-4);
    const open = meshSweep([p(0, 0), p(1, 0)], [v(0, 0, 0), v(0, 1, 0)], false);
    expect(meshArea(open)).toBeCloseTo(1, 5); expect(meshIsWatertight(open)).toBe(false);
  });
  it('revolve full and partial', () => {
    solid(meshRevolve([p(1, 0), p(1, 1)], 64), Math.PI, 0.02);
    solid(meshRevolve([p(1, 0), p(2, 0), p(2, 1), p(1, 1), p(1, 0)], 64, Math.PI / 2), (Math.PI * 3) / 4, 0.02);
    solid(meshRevolve([p(1, 0), p(1, 1)], 64, -Math.PI), Math.PI / 2, 0.02);
  });
  it('planar faces infer outward orientation', () => {
    const a = v(0, 0, 0), b = v(1, 0, 0), c = v(0, 1, 0), d = v(0, 0, 1);
    solid(meshFromPlanarFaces([[a, b, c], [a, d, b], [a, c, d], [b, d, c]]), 1 / 6);
    solid(meshFromPlanarFaces([[a, c, b], [a, b, d], [a, d, c], [b, c, d]]), 1 / 6);
  });
  it('transform with mirror keeps positive volume and outward normals', () => {
    const m = meshTransform(meshExtrude(L, 0, 3), [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1]);
    solid(m, 33); expect(meshBounds(m).min.x).toBeCloseTo(1, 5);
    solid(meshTransform(meshCylinder(v(0, 0, 0), v(0, 0, 1), 1), [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]), 8 * Math.PI, 0.02);
  });
  it('merge preserves totals; weld modes', () => {
    const a = meshBox(v(0, 0, 0), v(1, 1, 1)), b = meshCylinder(v(5, 0, 0), v(5, 0, 2), 1), m = meshMerge([a, b]);
    expect(meshVolume(m)).toBeCloseTo(meshVolume(a) + meshVolume(b), 4);
    expect(meshArea(m)).toBeCloseTo(meshArea(a) + meshArea(b), 4);
    expect(m.positions.length).toBe(a.positions.length + b.positions.length);
    expect(m.indices.length).toBe(a.indices.length + b.indices.length);
    expect(meshIsWatertight(m)).toBe(true);
    expect(meshWeld(a, 1e-5, true).positions.length / 3).toBe(8);
    expect(meshWeld(a).positions.length).toBe(a.positions.length);
  });
  it('bad input never throws', () => {
    expect(meshBox(v(NaN, 0, 0), v(1, 1, 1)).indices.length).toBe(0);
    expect(meshCylinder(v(0, 0, 0), v(0, 0, 1), -1).indices.length).toBe(0);
    expect(meshExtrude({ outer: [p(0, 0), p(1, 1)], holes: [] }, 0, 1).indices.length).toBe(0);
    expect(meshSweep([], [v(0, 0, 0)]).indices.length).toBe(0);
    expect(meshTransform(a1(), [NaN]).positions.length).toBe(a1().positions.length);
    expect(meshIsWatertight(meshMerge([]))).toBe(false);
    expect(meshBounds(meshMerge([]))).toEqual({ min: v(0, 0, 0), max: v(0, 0, 0) });
  });
});
const a1 = () => meshBox(v(0, 0, 0), v(1, 1, 1));

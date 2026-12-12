import { describe, it, expect } from 'vitest';
import type { BIMModel, DrawingDoc, MeshData, Polygon, SectionDef, Vec2 } from './bim-contract';
import { meshBox } from './geom-mesh';
import { emptyModel } from './bim-store';
import { generateSection, createSectionMark } from './section-engine';

const def = (p: Partial<SectionDef> = {}): SectionDef => ({ id: 's', name: 'A', a: { x: 0, y: 0 }, b: { x: 6, y: 0 }, lookSide: 1, depth: 5, scale: 50, ...p });
const box = (id: string, x0: number, x1: number, z0: number, z1: number, y0 = -0.1, y1 = 0.1, mat = 'concrete', part = 'body'): MeshData =>
  ({ ...meshBox({ x: x0, y: y0, z: z0 }, { x: x1, y: y1, z: z1 }), elementId: id, materialId: mat, part });
const model = (): BIMModel => ({ ...emptyModel(), storeys: [{ id: 'g', name: 'G', index: 0, elevation: 0, height: 3 }, { id: 'f', name: 'F', index: 1, elevation: 3, height: 3 }] });
const run = (meshes: MeshData[], d = def()): DrawingDoc => generateSection(d, meshes, model());
const polys = (d: DrawingDoc, layer: string): Polygon[] => d.entities.flatMap(e => e.type === 'hatch' && e.style.layer === layer ? e.polygons : []);
const size = (r: Vec2[]): number => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
const texts = (d: DrawingDoc): string[] => d.entities.flatMap(e => e.type === 'text' ? [e.content] : []);
const shape = (d: DrawingDoc): string[] => polys(d, 'S-HATCH').map(p => [p.outer, ...p.holes]
  .map(r => r.map(q => `${Math.round(q.x * 1000)},${Math.round(q.y * 1000)}`).sort().join(' ')).sort().join('|')).sort();
const move = (m: MeshData, f: (x: number, y: number) => Vec2): MeshData => {
  const p = Float32Array.from(m.positions);
  for (let i = 0; i < p.length; i += 3) { const q = f(p[i]!, p[i + 1]!); p[i] = q.x; p[i + 1] = q.y; }
  return { ...m, positions: p };
};
const windowWall = [box('w', 1, 5, 0, 1, -0.1, 0.1, 'brick', 'sill'), box('w', 1, 5, 2, 3, -0.1, 0.1, 'brick', 'head'),
  box('w', 1, 2, 1, 2, -0.1, 0.1, 'brick', 'left'), box('w', 4, 5, 1, 2, -0.1, 0.1, 'brick', 'right')];

describe('section engine', () => {
  it('hatches a box wall as a correctly sized rectangle', () => {
    const p = polys(run([box('w', 1, 5, 0, 3)]), 'S-HATCH');
    expect(p).toHaveLength(1);
    expect(p[0]!.outer).toHaveLength(4);
    expect(size(p[0]!.outer)).toBeCloseTo(12, 4);
  });
  it('shows a window as a void', () => {
    const p = polys(run(windowWall), 'S-HATCH');
    expect(p).toHaveLength(1);
    expect(p[0]!.holes).toHaveLength(1);
    expect(size(p[0]!.holes[0]!)).toBeCloseTo(2, 4);
  });
  it('merges same-material slab and wall only', () => {
    const slab = box('sl', 0, 6, -0.2, 0);
    expect(polys(run([slab, box('w', 1, 1.2, 0, 3)]), 'S-HATCH')).toHaveLength(1);
    expect(polys(run([slab, box('w', 1, 1.2, 0, 3, -0.1, 0.1, 'brick')]), 'S-HATCH')).toHaveLength(2);
  });
  it('marks storey levels', () => {
    const t = texts(run([box('w', 1, 5, 0, 3.2)]));
    expect(t).toContain('±0.000 FFL');
    expect(t).toContain('+3.000 FFL');
    expect(t).toContain('SECTION A  1:50');
  });
  it('flips beyond geometry with lookSide', () => {
    const m = [box('b', 1, 2, 0, 1, 2, 3)];
    expect(polys(run(m), 'S-BEYOND')).toHaveLength(1);
    expect(polys(run(m, def({ lookSide: -1 })), 'S-BEYOND')).toHaveLength(0);
  });
  it('is invariant under rotation and mirroring', () => {
    const base = shape(run(windowWall));
    const turn = (x: number, y: number): Vec2 => ({ x: 3 + x * Math.cos(0.7) - y * Math.sin(0.7), y: -2 + x * Math.sin(0.7) + y * Math.cos(0.7) });
    expect(shape(run(windowWall.map(m => move(m, turn)), def({ a: turn(0, 0), b: turn(6, 0) })))).toEqual(base);
    expect(shape(run(windowWall.map(m => move(m, (x, y) => ({ x, y: -y }))), def({ lookSide: -1 })))).toEqual(base);
  });
  it('warns on empty or invalid input without throwing', () => {
    expect(texts(run([])).some(t => t.startsWith('WARNING'))).toBe(true);
    expect(texts(run([], def({ b: { x: 0, y: 0 } })))[0]).toContain('invalid');
    expect(createSectionMark(def({ a: { x: NaN, y: 0 } }))).toEqual([]);
  });
  it('creates a section mark with bubbles and arrows', () => {
    const e = createSectionMark(def({ name: 'A/101' }));
    expect(e.filter(x => x.type === 'circle')).toHaveLength(2);
    expect(e.filter(x => x.type === 'hatch')).toHaveLength(2);
  });
});

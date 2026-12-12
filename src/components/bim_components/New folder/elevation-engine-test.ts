import { describe, it, expect } from 'vitest';
import { generateElevation } from './elevation-engine';
import { meshBox } from './geom-mesh';
import { defaultMaterials } from './materials';
import type { BIMModel, DrawEntity, DrawingDoc, ElevationDef, MeshData } from './bim-contract';

const model = (): BIMModel => ({ schema: 'fundi.bim.v1', id: 'm', meta: { name: 't', location: '', client: '', ncaProjectNumber: '', date: '', author: '', revision: '', description: '', custom: {} },
  storeys: [{ id: 's0', name: 'G', index: 0, elevation: 0, height: 3 }], elements: [], grids: [], sourceFiles: [], materials: defaultMaterials(), unresolved: [] });
const box = (id: string, a: number[], b: number[], mat = 'concrete'): MeshData => ({ ...meshBox({ x: a[0], y: a[1], z: a[2] }, { x: b[0], y: b[1], z: b[2] }), elementId: id, materialId: mat });
const S = -Math.PI / 2, N = Math.PI / 2;
const def = (direction: number, extra: Partial<ElevationDef> = {}): ElevationDef => ({ id: 'e', name: 'E', kind: 'exterior', direction, scale: 100, ...extra });
type L = Extract<DrawEntity, { type: 'line' }>;
const lines = (d: DrawingDoc, layer: string): L[] => d.entities.filter((e): e is L => e.type === 'line' && e.style.layer === layer);
const len = (l: L): number => Math.hypot(l.a.x - l.b.x, l.a.y - l.b.y);
const xs = (d: DrawingDoc, layers: string[]): number[] => layers.flatMap((n) => lines(d, n)).flatMap((l) => [l.a.x, l.b.x]);

describe('generateElevation', () => {
  it('box gives outline rectangle', () => {
    const d = generateElevation(def(S), [box('b', [0, 0, 0], [4, 3, 3])], model());
    const o = lines(d, 'E-OUTLINE');
    expect(d.kind).toBe('elevation');
    expect(o.reduce((s, l) => s + len(l), 0)).toBeCloseTo(14, 4);
    expect(Math.min(...xs(d, ['E-OUTLINE']))).toBeCloseTo(0, 6);
    expect(Math.max(...xs(d, ['E-OUTLINE']))).toBeCloseTo(4, 6);
    expect(lines(d, 'E-GROUND').length).toBe(1);
  });
  it('far edge partly hidden gives shortened segment', () => {
    const d = generateElevation(def(S), [box('f', [0, 0, 0], [2, 1, 2]), box('k', [1, 5, 0], [4, 6, 3])], model());
    const v = lines(d, 'E-OUTLINE').filter((l) => Math.abs(l.a.x - 1) < 1e-6 && Math.abs(l.b.x - 1) < 1e-6);
    expect(v.reduce((s, l) => s + len(l), 0)).toBeCloseTo(1, 3);
    expect(Math.min(...v.flatMap((l) => [l.a.y, l.b.y]))).toBeCloseTo(2, 3);
  });
  it('window void shows reflection lines', () => {
    const w = [box('w1', [0, 0, 0], [4, 0.2, 1]), box('w2', [0, 0, 2], [4, 0.2, 3]), box('w3', [0, 0, 1], [1, 0.2, 2]), box('w4', [2, 0, 1], [4, 0.2, 2]), box('g', [1, 0.05, 1], [2, 0.1, 2], 'glass')];
    const f = lines(generateElevation(def(S), w, model()), 'E-FILL');
    expect(f.length).toBeGreaterThanOrEqual(2);
    for (const l of f) for (const p of [l.a, l.b]) { expect(p.x).toBeGreaterThanOrEqual(1 - 1e-6); expect(p.x).toBeLessThanOrEqual(2 + 1e-6); expect(p.y).toBeGreaterThanOrEqual(1 - 1e-6); expect(p.y).toBeLessThanOrEqual(2 + 1e-6); }
  });
  it('north and south mirror', () => {
    const m = [box('a', [0, 0, 0], [4, 1, 1]), box('t', [0, 0, 1], [1, 1, 3])];
    const s = generateElevation(def(S), m, model()), n = generateElevation(def(N), m, model());
    expect(Math.min(...xs(s, ['E-OUTLINE']))).toBeCloseTo(0, 6);
    expect(Math.max(...xs(n, ['E-OUTLINE']))).toBeCloseTo(0, 6);
    const top = (d: DrawingDoc): number[] => lines(d, 'E-OUTLINE').filter((l) => Math.max(l.a.y, l.b.y) > 2.9).flatMap((l) => [l.a.x, l.b.x]);
    expect(Math.max(...top(s))).toBeCloseTo(1, 6);
    expect(Math.min(...top(n))).toBeCloseTo(-1, 6);
    const t = (d: DrawingDoc): string[] => d.entities.flatMap((e) => (e.type === 'text' ? [e.content] : []));
    expect(t(n)).toContain('NORTH ELEVATION 1:100');
    expect(t(s)).toContain('SOUTH ELEVATION 1:100');
  });
  it('interior clips to bounds', () => {
    const m = [box('c', [1, 1, 0], [3, 3, 2])];
    const i = generateElevation(def(S, { kind: 'interior', storeyId: 's0', bounds: { min: { x: 0, y: 0 }, max: { x: 2, y: 2 } } }), m, model());
    const e = generateElevation(def(S), m, model());
    expect(Math.max(...xs(i, ['E-OUTLINE', 'E-EDGE']))).toBeLessThanOrEqual(2 + 1e-6);
    expect(Math.max(...xs(e, ['E-OUTLINE']))).toBeCloseTo(3, 6);
  });
  it('empty model warns, output deterministic', () => {
    const d = generateElevation(def(S), [], model());
    expect(d.entities.some((x) => x.type === 'text' && x.content.startsWith('WARNING'))).toBe(true);
    const m = [box('a', [0, 0, 0], [4, 1, 1]), box('t', [0, 2, 1], [1, 3, 3])];
    expect(JSON.stringify(generateElevation(def(S), m, model()))).toBe(JSON.stringify(generateElevation(def(S), m, model())));
  });
});
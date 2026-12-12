import { describe, expect, it } from 'vitest';
import type { BIMElement, BIMModel, MeshData, Vec2 } from './bim-contract';
import { meshIsWatertight, meshVolume } from './geom-mesh';
import { buildElementMeshes, buildModelMeshes, elementHash } from './solids';

const base = { name: '', discipline: 'architectural', storeyId: 's', layer: '0', material: 'brick', ifcClass: '', props: {}, confidence: 1 } as const;
const model = (...elements: BIMElement[]): BIMModel => ({ schema: 'fundi.bim.v1', id: 'm', meta: {} as BIMModel['meta'], storeys: [{ id: 's', name: 'G', index: 0, elevation: 3, height: 3 }], elements, grids: [], sourceFiles: [], materials: {}, unresolved: [] });
const P = (x: number, y: number): Vec2 => ({ x, y });
const wall = (id: string, path: Vec2[], o: object = {}): BIMElement => ({ ...base, id, kind: 'wall', path, closed: false, thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'external', finishes: [], ...o });
const door = (o: object = {}): BIMElement => ({ ...base, id: 'd', kind: 'door', hostWallId: 'a', distance: 2.5, position: P(0, 0), rotation: 0, width: 0.9, height: 2.1, sillHeight: 0, frameWidth: 0.05, frameDepth: 0.1, swingSide: 1, hinge: 'left', familyId: 'door.single', operation: 'single', ...o });
const column = (shape: 'rect' | 'circle' | 'L' | 'T'): BIMElement => ({ ...base, id: shape, kind: 'column', position: P(1, 1), shape, width: 0.4, depth: 0.6, webThickness: 0.1, flangeThickness: 0.15, height: 3, baseOffset: 0, rotation: 0.7 });
const total = (m: MeshData[]): number => m.reduce((s, x) => s + meshVolume(x), 0);
function check(els: BIMElement[], volume: number): void {
  const out = buildModelMeshes(model(...els));
  expect(out.length).toBeGreaterThan(0);
  for (const m of out) { expect(meshIsWatertight(m)).toBe(true); expect([...m.positions, ...m.normals, ...(m.uvs ?? [])].every(Number.isFinite)).toBe(true); }
  expect(total(out)).toBeCloseTo(volume, 3);
}
const line = [P(0, 0), P(5, 0)];

describe('solids', () => {
  it('single wall = L*t*h', () => check([wall('a', line)], 3));
  it('door removes w*t*h', () => check([wall('a', line), door()], 3 - 0.9 * 0.2 * 2.1));
  it('window with sill and head', () => check([wall('a', line), door({ sillHeight: 0.9, height: 1.2 })], 3 - 0.9 * 0.2 * 1.2));
  it('opening past the end is clamped', () => check([wall('a', line), door({ distance: 5 })], 3 - 0.45 * 0.2 * 2.1));
  it('L corner has no overlap', () => check([wall('a', [P(0, 0), P(4, 0)]), wall('b', [P(4, 0), P(4, 3)])], 7 * 0.2 * 3));
  it('T junction has no overlap', () => check([wall('a', line), wall('b', [P(2, 0), P(2, 2)])], (5 * 0.2 + 1.9 * 0.2) * 3));
  it('four-wall room', () => check([wall('a', [P(0, 0), P(4, 0)]), wall('b', [P(4, 0), P(4, 3)]), wall('c', [P(4, 3), P(0, 3)]), wall('d', [P(0, 3), P(0, 0)])], 14 * 0.2 * 3));
  it('closed ring wall', () => check([wall('a', [P(0, 0), P(4, 0), P(4, 3), P(0, 3)], { closed: true })], 14 * 0.2 * 3));
  it('finishes are separate parts', () => {
    const els = [wall('a', line, { finishes: [{ side: 'left', material: 'plaster', thickness: 0.02 }, { side: 'right', material: 'tile', thickness: 0.01 }] })];
    expect(buildModelMeshes(model(...els)).map(m => m.part)).toEqual(['core', 'finish-left', 'finish-right']);
    check(els, 5 * 0.23 * 3);
  });
  it('column volumes', () => {
    check([column('rect')], 0.4 * 0.6 * 3);
    check([column('circle')], 12 * 0.04 * Math.sin(Math.PI / 12) * 3);
    check([column('L')], (0.4 * 0.15 + 0.45 * 0.1) * 3);
    check([column('T')], (0.4 * 0.15 + 0.45 * 0.1) * 3);
  });
  it('T and I beam volumes, top face at topZ', () => {
    const beam = (profile: 'T' | 'I'): BIMElement => ({ ...base, id: 'b', kind: 'beam', start: P(0, 0), end: P(3, 4), profile, width: 0.3, depth: 0.5, flangeWidth: 0.4, flangeThickness: 0.1, webThickness: 0.1, topZ: 2.8 });
    check([beam('T')], (0.4 * 0.1 + 0.1 * 0.4) * 5);
    check([beam('I')], (2 * 0.4 * 0.1 + 0.1 * 0.3) * 5);
    const z = [...buildElementMeshes(beam('T'), model())[0]!.positions].filter((_, i) => i % 3 === 2);
    expect(Math.max(...z)).toBeCloseTo(5.8, 4);
  });
  it('slab with hole', () => check([{ ...base, id: 'f', kind: 'slab', boundary: [P(0, 0), P(6, 0), P(6, 4), P(0, 4)], holes: [[P(1, 1), P(3, 1), P(3, 2), P(1, 2)]], thickness: 0.2, topZ: 0, spanDirection: 0, slabType: 'floor' }], (24 - 2) * 0.2));
  it('cache, hash and bad input', () => {
    const cache = new Map<string, MeshData[]>(), m = model(wall('a', line)), warnings: string[] = [];
    expect(buildModelMeshes(m, [], { cache })[0]).toBe(buildModelMeshes(m, [], { cache })[0]);
    expect(elementHash(wall('a', line))).toBe(elementHash(wall('a', line)));
    expect(buildModelMeshes(model(wall('a', line, { thickness: NaN })), [], { warnings })).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});

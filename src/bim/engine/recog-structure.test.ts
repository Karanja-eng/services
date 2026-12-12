import { describe, it, expect } from 'vitest';
import { recognizeStructureAndSpaces, matchFurnitureFamily, type StructInput } from './recog-structure';
import type { RawEntity, Vec2, WallElement, ColumnElement, BeamElement, SlabElement, StairElement, SpaceElement, FurnitureElement } from './bim-contract';

let h = 0;
const b = (layer: string, linetype = 'BYLAYER') => ({ handle: `H${++h}`, layer, color: null, linetype, space: 'model' as const });
const line = (l: string, a: Vec2, c: Vec2, lt?: string): RawEntity => ({ ...b(l, lt), type: 'LINE', a: { ...a, z: 0 }, b: { ...c, z: 0 } });
const pl = (l: string, pts: Vec2[]): RawEntity => ({ ...b(l), type: 'POLYLINE', points: pts, bulges: [], closed: true, elevation: 0, width: 0 });
const rect = (l: string, x0: number, y0: number, x1: number, y1: number) => pl(l, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
const txt = (l: string, x: number, y: number, content: string): RawEntity => ({ ...b(l), type: 'TEXT', position: { x, y }, height: 0.2, rotation: 0, content, width: 1 });
const circ = (l: string, x: number, y: number, r: number): RawEntity => ({ ...b(l), type: 'CIRCLE', center: { x, y }, radius: r, z: 0 });
const ins = (name: string, x: number, y: number): RawEntity => ({ ...b('A-FURN'), type: 'INSERT', blockName: name, position: { x, y, z: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, attributes: {}, columns: 1, rows: 1, colSpacing: 0, rowSpacing: 0 });
const wall = (id: string, path: Vec2[], closed: boolean): WallElement => ({ id, kind: 'wall', name: id, discipline: 'architectural', storeyId: 'L0', layer: 'A-WALL', material: 'blockwork', ifcClass: 'IfcWall',
  props: {}, confidence: 1, path, closed, thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'partition', finishes: [] });

function scene(): StructInput {
  const E: RawEntity[] = [];
  for (const [x, lab] of [[0, '1'], [6, '2']] as const) E.push(line('S-GRID', { x, y: -2 }, { x, y: 6 }, 'CENTER'), circ('S-GRID', x, -2.4, 0.4), txt('S-GRID', x, -2.4, lab));
  for (const [y, lab] of [[0, 'A'], [4, 'B']] as const) E.push(line('S-GRID', { x: -2, y }, { x: 8, y }, 'CENTER'), circ('S-GRID', -2.4, y, 0.4), txt('S-GRID', -2.4, y, lab));
  E.push(rect('S-COL', -0.15, -0.15, 0.15, 0.15), txt('S-ANNO', 0.4, 0.4, 'C1 300x300'), rect('S-COL', 5.85, -0.15, 6.15, 0.15), circ('S-COL', 6, 4, 0.2), txt('S-ANNO', 6.5, 4.5, 'C2 %%c400'));
  E.push({ ...b('0'), type: 'HATCH', solid: true, pattern: 'SOLID', angle: 0, scale: 1, loops: [{ points: [{ x: -0.15, y: 3.85 }, { x: 0.15, y: 3.85 }, { x: 0.15, y: 4.15 }, { x: -0.15, y: 4.15 }], bulges: [], external: true }] });
  E.push(line('S-BEAM', { x: 0, y: 0 }, { x: 6, y: 0 }), line('S-BEAM', { x: 6, y: 0 }, { x: 6, y: 4 }), line('S-BEAM', { x: 6, y: 4 }, { x: 0, y: 4 }), line('S-BEAM', { x: 0, y: 4 }, { x: 0, y: 0 }));
  E.push(txt('S-ANNO', 3, 0.3, 'B1 230x450'), txt('S-ANNO', 6.3, 2, 'B2 300x600'));
  E.push(rect('S-SLAB', -0.5, -0.5, 6.5, 4.5), txt('S-ANNO', 5, 1, '150 THK'), rect('A-STAIR', 1, 1, 2.2, 4));
  for (let k = 1; k <= 11; k++) E.push(line('A-STAIR', { x: 1, y: 1 + k * 0.25 }, { x: 2.2, y: 1 + k * 0.25 }));
  E.push(txt('A-STAIR', 1.6, 1.1, 'UP'));
  E.push(txt('A-ANNO', 22, 2, 'BEDROOM 1'), txt('A-ANNO', 22, 1.5, '99 m2'), txt('A-ANNO', 26, 2, 'KITCHEN'));
  E.push(ins('BED', 21, 1), ins('XYZ123', 26, 1));
  const walls = [wall('w1', [{ x: 20, y: 0 }, { x: 28, y: 0 }, { x: 28, y: 4 }, { x: 20, y: 4 }], true), wall('w2', [{ x: 24, y: 0 }, { x: 24, y: 4 }], false)];
  return { entities: E, unitScale: 1, storeyId: 'L0', sourceFileId: 'F1', layerDiscipline: () => 'unknown', layers: {}, walls,
    blocks: { BED: { name: 'BED', base: { x: 0, y: 0, z: 0 }, entities: [{ ...b('0'), type: 'POLYLINE', points: [{ x: 0, y: 0 }, { x: 1.5, y: 0 }, { x: 1.5, y: 2 }, { x: 0, y: 2 }], bulges: [], closed: true, elevation: 0, width: 0 }] } } };
}
const r = recognizeStructureAndSpaces(scene());
const of = <T>(k: string) => r.elements.filter(e => e.kind === k) as unknown as T[];

describe('recognizeStructureAndSpaces', () => {
  it('labels grids from bubbles and clips to bubble rim', () => {
    expect(r.grids.map(g => g.label)).toEqual(['1', '2', 'A', 'B']);
    const g1 = r.grids[0]; expect(g1.axis).toBe('x'); expect(Math.min(g1.start.y, g1.end.y)).toBeCloseTo(-2, 6); expect(r.grids[2].axis).toBe('y');
  });
  it('finds 4 columns incl. tagged rect, circle and grid-intersection hatch', () => {
    const c = of<ColumnElement>('column'); expect(c).toHaveLength(4);
    const c1 = c.find(x => x.name === 'C1'); expect(c1?.width).toBeCloseTo(0.3); expect(c1?.shape).toBe('rect');
    const cc = c.find(x => x.shape === 'circle'); expect(cc?.width).toBeCloseTo(0.4); expect(cc?.name).toBe('C2');
    expect(c.find(x => Math.abs(x.position.x) < 1e-6 && Math.abs(x.position.y - 4) < 1e-6)?.shape).toBe('rect'); expect(c.every(x => x.height === 3)).toBe(true);
  });
  it('finds beams between columns with tag sizes', () => {
    const bm = of<BeamElement>('beam'); expect(bm).toHaveLength(4);
    const b1 = bm.find(x => x.name === 'B1'); expect(b1?.width).toBeCloseTo(0.23); expect(b1?.depth).toBeCloseTo(0.45);
    const b2 = bm.find(x => x.name === 'B2'); expect(b2?.width).toBeCloseTo(0.3); expect(b2?.depth).toBeCloseTo(0.6);
  });
  it('finds slab with stairwell hole and text thickness', () => {
    const s = of<SlabElement>('slab'); expect(s).toHaveLength(1); expect(s[0].holes).toHaveLength(1); expect(s[0].thickness).toBeCloseTo(0.15); expect(s[0].topZ).toBe(0);
  });
  it('finds 12-tread straight stair going up +Y', () => {
    const st = of<StairElement>('stair'); expect(st).toHaveLength(1);
    expect(st[0].risers).toBe(13); expect(st[0].treadDepth).toBeCloseTo(0.25); expect(st[0].shape).toBe('straight'); expect(st[0].width).toBeCloseTo(1.2);
    expect(st[0].direction).toBeCloseTo(Math.PI / 2); expect(st[0].riserHeight).toBeCloseTo(3 / 13); expect(st[0].origin.y).toBeCloseTo(1);
  });
  it('builds 2 labelled rooms from walls with computed areas', () => {
    const sp = of<SpaceElement>('space'); expect(sp).toHaveLength(2);
    expect(sp.map(s => s.label).sort()).toEqual(['BEDROOM 1', 'KITCHEN']); expect(sp.map(s => s.number).sort()).toEqual(['R01', 'R02']);
    for (const s of sp) expect(s.area).toBeCloseTo(3.8 * 3.8, 3);
    expect(sp.find(s => s.label === 'KITCHEN')?.category).toBe('wet'); expect(sp.find(s => s.label === 'BEDROOM 1')?.category).toBe('habitable');
  });
  it('maps bed block to furn.bed_double, unmatched block to unresolved', () => {
    const f = of<FurnitureElement>('furniture'); expect(f).toHaveLength(1); expect(f[0].familyId).toBe('furn.bed_double');
    expect(f[0].width).toBeCloseTo(1.5); expect(f[0].position.x).toBeCloseTo(21.75);
    expect(r.unresolved.some(u => u.reason.includes('XYZ123'))).toBe(true);
    expect(matchFurnitureFamily('WC_PAN')?.familyId).toBe('san.wc'); expect(matchFurnitureFamily('SGL BED')?.familyId).toBe('furn.bed_single');
  });
  it('reports stats, is deterministic, and never throws on bad input', () => {
    expect(r.stats.columns).toBe(4); expect(r.stats.grids).toBe(4);
    expect(JSON.stringify(recognizeStructureAndSpaces(scene()).elements.map(e => e.id))).toBe(JSON.stringify(recognizeStructureAndSpaces(scene()).elements.map(e => e.id)));
    const bad = recognizeStructureAndSpaces({ entities: [null, { type: 'LINE', a: { x: NaN, y: 0 } }], walls: [{ path: null }] } as unknown as StructInput);
    expect(bad.elements).toHaveLength(0);
  });
});

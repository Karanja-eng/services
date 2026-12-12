import { describe, it, expect } from 'vitest';
import type { DxfDocument, RawEntity } from './bim-contract';
import { classifyLayer, classifyFile, importDxfToModel } from './import-dxf';

const base = { color: null, linetype: 'CONTINUOUS', space: 'model' as const };
let hn = 0;
const h = () => String(++hn);
const L = (layer: string, x1: number, y1: number, x2: number, y2: number): RawEntity => ({ ...base, handle: h(), layer, type: 'LINE', a: { x: x1, y: y1, z: 0 }, b: { x: x2, y: y2, z: 0 } });
const T = (layer: string, x: number, y: number, content: string, height = 0.3): RawEntity => ({ ...base, handle: h(), layer, type: 'TEXT', position: { x, y }, height, rotation: 0, content, width: 0 });
const INS = (name: string, x: number, y: number): RawEntity => ({ ...base, handle: h(), layer: '0', type: 'INSERT', blockName: name, position: { x, y, z: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, attributes: {}, columns: 1, rows: 1, colSpacing: 0, rowSpacing: 0 });
const ARC = (layer: string, x: number, y: number, r: number): RawEntity => ({ ...base, handle: h(), layer, type: 'ARC', center: { x, y }, radius: r, start: 0, end: Math.PI / 2, z: 0 });
const doc = (entities: RawEntity[]): DxfDocument => ({
  version: 'AC1027', units: 'm', unitScaleToMetres: 1, unitsGuessed: false, blocks: {}, entities, layouts: [], extents: null,
  layers: Object.fromEntries([...new Set(entities.map(e => e.layer))].map(n => [n, { name: n, color: 7, frozen: false, off: false, locked: false, linetype: 'CONTINUOUS' }])),
});
const room = (ox: number, oy: number, title: string): RawEntity[] => {
  const W = 'A-WALL', l = (a: number, b: number, c: number, d: number) => L(W, ox + a, oy + b, ox + c, oy + d);
  return [
    l(0, 0, 2, 0), l(3, 0, 6, 0), l(.2, .2, 2, .2), l(3, .2, 5.8, .2), l(2, 0, 2, .2), l(3, 0, 3, .2),
    l(0, 4, 6, 4), l(.2, 3.8, 5.8, 3.8), l(0, 0, 0, 4), l(.2, .2, .2, 3.8), l(6, 0, 6, 4), l(5.8, .2, 5.8, 3.8),
    ARC('A-DOOR', ox + 2, oy + .1, 1), L('A-DOOR', ox + 2, oy + .1, ox + 2, oy + 1.1),
    T('A-TEXT', ox + 2.5, oy + 2, 'BEDROOM'), T('A-TEXT', ox + 1, oy - 2, title, 0.6),
  ];
};
const file = (id: string, es: RawEntity[]) => ({ fileId: id, name: id + '.dxf', doc: doc(es) });

describe('import-dxf', () => {
  it('classifies layer names from several conventions', () => {
    const c: [string, string][] = [['A-WALL', 'architectural'], ['S-COLS', 'structural'], ['E-LITE', 'electrical'], ['P-SANR', 'plumbing'], ['M-HVAC', 'hvac'], ['F-SPRN', 'fire'],
      ['XREF|A-DOOR-FULL', 'architectural'], ['A_Walls', 'architectural'], ['WALLS', 'architectural'], ['SOCKET', 'electrical'], ['CONTOUR', 'site'], ['DRAIN', 'plumbing'], ['zzz', 'unknown']];
    for (const [n, d] of c) expect(classifyLayer(n).discipline).toBe(d);
    expect(classifyLayer('A-WALL').score).toBeGreaterThan(classifyLayer('WALLS').score);
  });
  it('classifies an all-layer-0 file via block names and text', () => {
    const r = classifyFile(doc([INS('SOCKET_13A', 1, 1), INS('SOCKET_13A', 2, 1), INS('DB_1', 0, 0), T('0', 0, 2, 'WC')]));
    expect(r.discipline).toBe('electrical');
    expect((r.scores.electrical ?? 0)).toBeGreaterThan(r.scores.plumbing ?? 0);
  });
  it('splits 3 plans in one DXF into storeys at 0, 3, 6 m', () => {
    const r = importDxfToModel([file('a', [...room(0, 0, 'GROUND FLOOR PLAN'), ...room(40, 0, 'FIRST FLOOR PLAN'), ...room(80, 0, 'SECOND FLOOR PLAN')])], { storeyHeight: 3 });
    expect(r.model.storeys.map(s => s.elevation).sort((a, b) => a - b)).toEqual([0, 3, 6]);
    expect(r.sheets.filter(s => s.kind === 'plan').length).toBe(3);
    expect(r.sheets.every(s => s.storeyId !== null)).toBe(true);
  });
  it('merges the same GROUND FLOOR from two files into one storey', () => {
    const r = importDxfToModel([file('a', room(0, 0, 'GROUND FLOOR PLAN')), file('b', room(500, 300, 'GROUND FLOOR PLAN'))]);
    expect(r.model.storeys.length).toBe(1);
    const ids = new Set(r.sheets.map(s => s.storeyId));
    expect(ids.size).toBe(1);
    expect(r.model.sourceFiles.length).toBe(2);
  });
  it('builds walls, a door and a room end to end', () => {
    const r = importDxfToModel([file('a', room(0, 0, 'GROUND FLOOR PLAN'))]);
    const k = (x: string) => r.model.elements.filter(e => e.kind === x).length;
    expect(k('wall')).toBeGreaterThan(0);
    expect(k('door')).toBeGreaterThan(0);
    expect(k('space')).toBeGreaterThan(0);
  });
  it('never throws on bad input', () => {
    const bad = { ...doc([]), unitScaleToMetres: NaN };
    const r = importDxfToModel([{ fileId: 'x', name: 'bad.dxf', doc: bad }, file('y', [L('0', 0, 0, 1, 1)])]);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(r.model.schema).toBe('fundi.bim.v1');
  });
});

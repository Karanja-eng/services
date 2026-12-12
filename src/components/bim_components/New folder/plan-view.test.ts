import { describe, expect, it } from 'vitest';
import type { BIMElement, BIMModel, DrawEntity, Vec2 } from './bim-contract';
import { generatePlanView } from './plan-view';

const base = (id: string, storeyId = 's1') => ({ id, name: id, discipline: 'architectural' as const, storeyId, layer: '0', material: 'brick', ifcClass: 'X', props: {}, confidence: 1 });
const wall = (id: string, a: Vec2, b: Vec2, storeyId = 's1'): BIMElement => ({ ...base(id, storeyId), kind: 'wall', path: [a, b], closed: false,
  thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'external', finishes: [] });
const P = (x: number, y: number): Vec2 => ({ x, y });
const room = (s = 's1', p = ''): BIMElement[] => [wall(`${p}w1`, P(0, 0), P(4, 0), s), wall(`${p}w2`, P(4, 0), P(4, 3), s),
  wall(`${p}w3`, P(4, 3), P(0, 3), s), wall(`${p}w4`, P(0, 3), P(0, 0), s)];
const opening = { hostWallId: 'w1', position: P(0, 0), rotation: 0, height: 2.1, frameWidth: 0.05, frameDepth: 0.2, swingSide: 1 as const, hinge: 'left' as const };
const extras: BIMElement[] = [
  { ...base('d1'), ...opening, kind: 'door', distance: 1, width: 0.9, sillHeight: 0, familyId: 'door.single', operation: 'single' },
  { ...base('n1'), ...opening, kind: 'window', distance: 3, width: 1.2, height: 1.2, sillHeight: 0.9, familyId: 'window.casement', operation: 'casement', panes: 2 },
  { ...base('c1'), kind: 'column', position: P(2, 1.5), shape: 'rect', width: 0.3, depth: 0.3, webThickness: 0, flangeThickness: 0, height: 3, baseOffset: 0, rotation: 0 },
  { ...base('b1'), kind: 'beam', start: P(0, 1.5), end: P(4, 1.5), profile: 'rect', width: 0.2, depth: 0.4, flangeWidth: 0, flangeThickness: 0, webThickness: 0, topZ: 3 },
  { ...base('r1'), kind: 'space', boundary: [P(0.1, 0.1), P(3.9, 0.1), P(3.9, 2.9), P(0.1, 2.9)], holes: [], number: '101', label: 'Office', area: 0, category: 'office' }];
const model = (elements: BIMElement[]): BIMModel => ({ schema: 'fundi.bim.v1', id: 'm', elements, grids: [], sourceFiles: [], materials: {}, unresolved: [],
  meta: { name: 'p', location: '', client: '', ncaProjectNumber: '', date: '', author: '', revision: '', description: '', custom: {} },
  storeys: [{ id: 's0', name: 'Ground', index: 0, elevation: 0, height: 3 }, { id: 's1', name: 'First', index: 1, elevation: 3, height: 3 }] });
const full = model([...room(), ...extras, ...room('s0', 'g')]);
const of = (es: DrawEntity[], id: string) => es.filter(e => e.sourceId === id);
const hatches = (es: DrawEntity[], layer: string) => es.flatMap(e => (e.type === 'hatch' && e.style.layer === layer ? [e] : []));

describe('generatePlanView', () => {
  it('unions four walls into poché with the room as a hole', () => {
    const polys = hatches(generatePlanView(model(room()), 's1').entities, 'A-WALL-EXT').flatMap(h => h.polygons);
    expect(polys).toHaveLength(1);
    expect(polys[0]!.holes).toHaveLength(1);
    const xs = polys[0]!.holes[0]!.map(p => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3.8, 3);
  });
  const doc = generatePlanView(full, 's1');
  it('cuts openings and places door and window symbols', () => {
    expect(of(doc.entities, 'd1').some(e => e.type === 'arc')).toBe(true);
    expect(of(doc.entities, 'n1').length).toBeGreaterThan(0);
    const verts = hatches(doc.entities, 'A-WALL-EXT').flatMap(h => h.polygons).flatMap(p => [p.outer, ...p.holes]).flat();
    for (const x of [0.55, 1.45, 2.4, 3.6]) expect(verts.some(v => Math.abs(v.x - x) < 0.002 && Math.abs(v.y) < 0.11)).toBe(true);
  });
  it('fills columns, hides beams above cut and labels area', () => {
    expect(of(doc.entities, 'c1').some(e => e.type === 'hatch')).toBe(true);
    const beam = of(doc.entities, 'b1');
    expect(beam).toHaveLength(2);
    expect(beam.every(e => e.style.layer === 'S-BEAM-HID' && e.style.linetype === 'dashed')).toBe(true);
    expect(of(doc.entities, 'r1').some(e => e.type === 'text' && e.content === '10.6 m²')).toBe(true);
  });
  it('shows the underlay only when enabled', () => {
    const under = (es: DrawEntity[]) => es.filter(e => e.style.layer === 'A-UNDERLAY');
    expect(under(doc.entities)).toHaveLength(0);
    const on = under(generatePlanView(full, 's1', { showUnderlay: true }).entities);
    expect(on.length).toBeGreaterThan(0);
    expect(on.every(e => e.sourceId?.startsWith('g'))).toBe(true);
  });
  it('is deterministic, with unique ids and source ids', () => {
    expect(generatePlanView(full, 's1')).toEqual(doc);
    expect(new Set(doc.entities.map(e => e.id)).size).toBe(doc.entities.length);
    expect(doc.entities.every(e => e.sourceId !== undefined)).toBe(true);
  });
  it('warns instead of throwing on bad input', () => {
    expect(generatePlanView(full, 'nope').warnings).toHaveLength(1);
    expect(generatePlanView(model([wall('bad', P(NaN, 0), P(1, 0))]), 's1').warnings).toHaveLength(1);
  });
});

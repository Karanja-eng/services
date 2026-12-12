import { describe, expect, it } from 'vitest';
import type { BIMElement, BIMModel, ColumnElement, DoorElement, DrawEntity, ElementKind, FurnitureElement, SlabElement, StairElement, Vec2, WallElement } from './bim-contract';
import { createBIMStore, emptyModel } from './bim-store';
import { transformDrawEntity, transformElement, type TransformOp } from './transforms';
import { arrayLinear, arrayRadial, copyCommand, mirrorCommand, moveCommand, type TransformCommand } from './transform-commands';

const B = (id: string, kind: ElementKind) => ({ id, kind, name: id, discipline: 'architectural' as const, storeyId: 's', layer: 'A', material: 'generic', ifcClass: 'IfcX', props: {}, confidence: 1 });
const P = (x: number, y: number): Vec2 => ({ x, y });
const sq = [P(0, 0), P(2, 0), P(2, 2), P(0, 2)];
const opn = { distance: 1, position: P(1, 0), rotation: 0, width: 0.9, height: 2.1, sillHeight: 0, frameWidth: 0.05, frameDepth: 0.1, swingSide: 1 as const, hinge: 'left' as const };
const col = { position: P(5, 5), shape: 'rect' as const, width: 0.3, depth: 0.3, webThickness: 0, flangeThickness: 0, height: 3, baseOffset: 0, rotation: 0.2 };
const ELS: BIMElement[] = [
  { ...B('W', 'wall'), kind: 'wall', path: [P(0, 0), P(4, 0)], bulges: [0.2, 0], closed: false, thickness: 0.2, height: 3, baseOffset: 0, justification: 'left', function: 'external', finishes: [{ side: 'left', material: 'plaster', thickness: 0.01 }] },
  { ...B('D', 'door'), kind: 'door', ...opn, hostWallId: 'W', familyId: 'door.single', operation: 'single' },
  { ...B('N', 'window'), kind: 'window', ...opn, hostWallId: null, position: P(9, 9), familyId: 'window.casement', operation: 'casement', panes: 2 },
  { ...B('C', 'column'), kind: 'column', ...col },
  { ...B('CL', 'column'), kind: 'column', ...col, shape: 'L', width: 0.6, depth: 0.4, webThickness: 0.2, flangeThickness: 0.15 },
  { ...B('CT', 'column'), kind: 'column', ...col, shape: 'T', width: 0.6, depth: 0.5, webThickness: 0.2, flangeThickness: 0.15 },
  { ...B('K', 'column'), kind: 'column', ...col, locked: true },
  { ...B('Bm', 'beam'), kind: 'beam', start: P(0, 3), end: P(4, 3), profile: 'rect', width: 0.2, depth: 0.45, flangeWidth: 0, flangeThickness: 0, webThickness: 0, topZ: 3 },
  { ...B('S', 'slab'), kind: 'slab', boundary: sq, holes: [[P(0.5, 0.5), P(0.5, 1), P(1, 1), P(1, 0.5)]], thickness: 0.15, topZ: 3, spanDirection: 0.3, slabType: 'floor' },
  { ...B('R', 'roof'), kind: 'roof', boundary: sq, roofType: 'hip', pitchDeg: 25, ridgeAngle: 0.4, overhang: 0.5, thickness: 0.1, baseZ: 3 },
  { ...B('Sp', 'space'), kind: 'space', boundary: sq, holes: [], number: '1', label: 'Bed', area: 4, category: 'room' },
  { ...B('T', 'stair'), kind: 'stair', origin: P(10, 0), direction: 0.5, width: 1, shape: 'L', turn: 'left', risers: 16, flightSplit: 8, riserHeight: 0.17, treadDepth: 0.27, landingDepth: 1, waist: 0.15, handrail: true, baseZ: 0 },
  { ...B('F', 'furniture'), kind: 'furniture', position: P(1, 0), z: 0, rotation: 0, mirrored: false, familyId: 'furn.desk', width: 1, depth: 0.6, height: 0.75 },
  { ...B('M', 'mep_segment'), kind: 'mep_segment', system: 'cold_water', path: [{ x: 0, y: 0, z: 1 }, { x: 3, y: 1, z: 1 }], section: { shape: 'round', diameter: 0.02 }, circuitId: null },
  { ...B('X', 'mep_fixture'), kind: 'mep_fixture', fixtureType: 'wc', familyId: 'san.wc', position: { x: 2, y: 2, z: 0 }, rotation: 0.3, systems: ['cold_water'], circuitId: null },
];
const st = { layer: '0' };
const ENTS: DrawEntity[] = [
  { id: 'l', style: st, type: 'line', a: P(0, 0), b: P(1, 1) },
  { id: 'p', style: st, type: 'polyline', points: sq, bulges: [0.5, 0, 0, 0], closed: true },
  { id: 'a', style: st, type: 'arc', center: P(1, 1), radius: 2, start: 0.1, end: 1.2 },
  { id: 'c', style: st, type: 'circle', center: P(1, 1), radius: 2 },
  { id: 'e', style: st, type: 'ellipse', center: P(0, 0), major: P(2, 0), ratio: 0.5, start: 0.2, end: 2 },
  { id: 's', style: st, type: 'spline', degree: 3, controlPoints: sq, knots: [0, 0, 0, 0, 1, 1, 1, 1], closed: false },
  { id: 't', style: st, type: 'text', position: P(3, 1), height: 0.25, rotation: 0.2, content: 'A', anchor: 'left' },
  { id: 'h', style: st, type: 'hatch', polygons: [{ outer: sq, holes: [] }], pattern: 'ANSI31', scale: 1, angle: 0.785 },
  { id: 'd', style: st, type: 'dimension', dimKind: 'linear', defPoints: [P(0, 0), P(2, 0)], textPosition: P(1, -0.5), value: 2, styleName: 'S', graphics: [{ id: 'g', style: st, type: 'line', a: P(0, 0), b: P(2, 0) }] },
  { id: 'i', style: st, type: 'insert', block: 'B', position: P(2, 2), rotation: 0.3, scale: P(1, 1) },
  { id: 'r', style: st, type: 'leader', points: sq, arrow: 'closed' },
];
const model: BIMModel = { ...emptyModel(), elements: ELS };
const close = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (Array.isArray(a) && Array.isArray(b)) { const x: unknown[] = a, y: unknown[] = b; return x.length === y.length && x.every((v, i) => close(v, y[i])); }
  if (a && b && typeof a === 'object' && typeof b === 'object') { const A = a as Record<string, unknown>, C = b as Record<string, unknown>; return [...new Set([...Object.keys(A), ...Object.keys(C)])].every(k => close(A[k], C[k])); }
  return a === b;
};
const area = (r: Vec2[]): number => r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * p.y, 0);
const ap = <T extends BIMElement>(e: T, op: TransformOp): T => ({ ...e, ...transformElement(e, op, model) }) as T;
const mv: TransformOp = { kind: 'move', d: { x: 1, y: -2, z: 0.5 } }, rot: TransformOp = { kind: 'rotate', pivot: P(1, 1), angle: 2 * Math.PI };
const mir: TransformOp = { kind: 'mirror', a: P(1, 0), b: P(2, 3) }, scl: TransformOp = { kind: 'scale', base: P(0, 0), factor: 2 };
const by = (m: BIMModel, id: string) => m.elements.find(e => e.id === id);
const run = (c: TransformCommand): BIMModel => {
  const s = createBIMStore(model), before = JSON.stringify(s.getModel()); s.execute(c); const after = s.getModel();
  expect(s.undo()).toBe(true); expect(JSON.stringify(s.getModel())).toBe(before); return after;
};

describe('transforms', () => {
  it('every kind under every op; inverses exact; rotate 360 identity', () => {
    const inv: TransformOp[] = [{ kind: 'move', d: { x: -1, y: 2, z: -0.5 } }, rot, mir, { kind: 'scale', base: P(0, 0), factor: 0.5 }];
    for (const e of ELS) [mv, rot, mir, scl].forEach((op, i) => {
      expect(Object.keys(transformElement(e, op, model)).length).toBeGreaterThan(0);
      expect(close(ap(ap(e, op), inv[i]), e), `${e.id}/${op.kind}`).toBe(true);
    });
    for (const e of ELS) expect(close(ap(e, rot), e), e.id).toBe(true);
  });
  it('mirror flips handedness and keeps winding', () => {
    const w = ap(ELS[0] as WallElement, mir); expect([w.justification, w.finishes[0].side]).toEqual(['right', 'right']); expect(w.bulges).toEqual([-0.2, 0]);
    const s = ap(ELS[8] as SlabElement, mir); expect(area(s.boundary)).toBeGreaterThan(0); expect(area(s.holes[0])).toBeLessThan(0);
    expect(ap(ELS[11] as StairElement, mir).turn).toBe('right'); expect(ap(ELS[12] as FurnitureElement, mir).mirrored).toBe(true);
    const l = ap(ELS[4] as ColumnElement, mir); expect([l.width, l.depth]).toEqual([0.4, 0.6]);
    const d = ap(ELS[1] as DoorElement, mir); expect([d.hinge, d.swingSide]).toEqual(['right', -1]);
  });
  it('draw entities: mirror twice / rotate 360 identity; arc swaps ends', () => {
    for (const e of ENTS) {
      expect(close(transformDrawEntity(transformDrawEntity(e, mir), mir), e), e.type).toBe(true);
      expect(close(transformDrawEntity(e, rot), e), e.type).toBe(true);
      expect(transformDrawEntity(e, scl).id).toBe(e.id);
    }
    const a = transformDrawEntity(ENTS[2], { kind: 'mirror', a: P(0, 0), b: P(1, 0) });
    expect(a.type === 'arc' && [a.start, a.end]).toEqual([-1.2, -0.1]);
  });
});

describe('transform commands (undo byte-equal in every run)', () => {
  it('hosted door follows moved wall', () => { expect(close((by(run(moveCommand(model, ['W'], { x: 1, y: 2, z: 0 })), 'D') as DoorElement).position, P(2, 2))).toBe(true); });
  it('mirrored wall flips hosted door hinge and swing', () => {
    const d = by(run(mirrorCommand(model, ['W'], P(0, 0), P(1, 0), false)), 'D') as DoorElement;
    expect([d.hinge, d.swingSide, d.hostWallId]).toEqual(['right', -1, 'W']);
  });
  it('copy remaps hostWallId', () => {
    const c = copyCommand(model, ['W'], mv); expect(c.created).toHaveLength(2);
    expect((by(run(c), c.created[1]) as DoorElement).hostWallId).toBe(c.created[0]);
  });
  it('linear array count 5 -> 4 copies', () => {
    const c = arrayLinear(model, ['C'], { count: 5, dx: 2, dy: 0, dz: 0 }), m = run(c);
    expect(c.created.map(id => (by(m, id) as ColumnElement).position.x)).toEqual([7, 9, 11, 13]);
  });
  it('radial array 6 over 360 rotates items', () => {
    const c = arrayRadial(model, ['F'], { center: P(0, 0), count: 6, totalAngle: 2 * Math.PI, rotateItems: true }), m = run(c);
    expect(c.created).toHaveLength(5);
    c.created.forEach((id, i) => { const f = by(m, id) as FurnitureElement, t = ((i + 1) * Math.PI) / 3; expect(close([f.position.x, f.position.y, Math.cos(f.rotation), Math.sin(f.rotation)], [Math.cos(t), Math.sin(t), Math.cos(t), Math.sin(t)])).toBe(true); });
  });
  it('locked skipped', () => {
    const c = moveCommand(model, ['K', 'C'], mv); expect(c.skipped).toEqual(['K']);
    const m = run(c); expect(close((by(m, 'K') as ColumnElement).position, P(5, 5))).toBe(true); expect(close((by(m, 'C') as ColumnElement).position, P(6, 3))).toBe(true);
  });
});
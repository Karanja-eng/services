import { describe, it, expect } from 'vitest';
import type { BIMElement, BIMModel, DoorElement, SpaceElement, Vec2, WallElement } from './bim-contract';
import { baselineDim, continueDim, declutterDims, dimTextBoxes, gripPoints, hitTest, makeAligned, makeAngular, makeArcLength, makeDiameter, makeLinear, makeRadial, measure, updateDimension } from './dim-engine';
import type { Dim } from './dim-engine';
import { autoDimensionRoom, autoDimensionStorey } from './auto-dim';
const T = (d: Dim) => { const t = d.graphics.find(g => g.type === 'text'); return t && t.type === 'text' ? t : null; };
const base = { name: '', discipline: 'architectural' as const, storeyId: 's1', layer: 'A', material: 'generic', ifcClass: '', props: {}, confidence: 1 };
const wall = (id: string, path: Vec2[], closed: boolean): WallElement => ({ ...base, id, kind: 'wall', path, closed, thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'external', finishes: [] });
const door = (id: string, host: string, distance: number): DoorElement => ({ ...base, id, kind: 'door', hostWallId: host, distance, position: { x: 0, y: 0 }, rotation: 0, width: 0.9, height: 2.1, sillHeight: 0, frameWidth: 0.05, frameDepth: 0.1, swingSide: 1, hinge: 'left', familyId: 'door.single', operation: 'single' });
const room = (id: string, x0: number, x1: number): SpaceElement => ({ ...base, id, kind: 'space', boundary: [{ x: x0, y: 0.1 }, { x: x1, y: 0.1 }, { x: x1, y: 4.1 }, { x: x0, y: 4.1 }], holes: [], number: '1', label: 'R', area: 0, category: 'room' });
const mdl = (els: BIMElement[]): BIMModel => ({ schema: 'fundi.bim.v1', id: 'm', meta: { name: '', location: '', client: '', ncaProjectNumber: '', date: '', author: '', revision: '', description: '', custom: {} }, storeys: [{ id: 's1', name: 'G', index: 0, elevation: 0, height: 3 }], elements: els, grids: [], sourceFiles: [], materials: {}, unresolved: [] });
const O = { x: 0, y: 0 };
describe('dimension builders', () => {
  it('linear 3000 @1:50 ISO-25', () => {
    const d = makeLinear(O, { x: 3, y: 0 }, { x: 0, y: 1 }, 'horizontal', 0, { style: 'ISO-25', scale: 50 }), t = T(d)!;
    expect(t.content).toBe('3000'); expect(t.height).toBeCloseTo(0.125); expect(d.value).toBeCloseTo(3); expect(d.style.layer).toBe('DIM');
    expect(d.graphics.filter(g => g.type === 'hatch').length).toBe(2); expect(d.graphics.filter(g => g.type === 'line').length).toBe(3);
  });
  it('vertical and rotated', () => {
    const v = makeLinear(O, { x: 0, y: 2 }, { x: 1, y: 0 }, 'vertical'); expect(T(v)!.content).toBe('2000'); expect(T(v)!.rotation).toBeCloseTo(Math.PI / 2);
    expect(T(makeLinear(O, { x: 2, y: 0 }, { x: 0, y: 1 }, 'rotated', Math.PI / 6))!.content).toBe('1732');
  });
  it('angular, radial, diameter, arc length', () => {
    const a = makeAngular(O, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 0.5, y: 0.5 }); expect(T(a)!.content).toBe('90°'); expect(a.value).toBeCloseTo(Math.PI / 2);
    expect(T(makeRadial(O, { x: 2, y: 0 }))!.content).toBe('R2000'); expect(T(makeDiameter(O, { x: 2, y: 0 }))!.content).toBe('Ø4000');
    const al = makeArcLength(O, 1, 0, Math.PI / 2, 0.2); expect(al.value).toBeCloseTo(Math.PI / 2); expect(T(al)!.content).toBe('1571');
  });
  it('text outside when span tiny', () => { expect(T(makeLinear(O, { x: 0.1, y: 0 }, { x: 0, y: 0.5 }, 'horizontal'))!.position.x).toBeGreaterThan(0.1); });
  it('never upside-down', () => {
    for (const [a, b] of [[{ x: 3, y: 0 }, O], [O, { x: -2, y: -2 }], [O, { x: 0, y: -2 }], [O, { x: -2, y: 1 }]] as [Vec2, Vec2][]) {
      const r = T(makeAligned(a, b, { x: (a.x + b.x) / 2 + 0.3, y: (a.y + b.y) / 2 + 1 }))!.rotation; expect(r).toBeGreaterThan(-Math.PI / 2 - 1e-9); expect(r).toBeLessThanOrEqual(Math.PI / 2 + 1e-9);
    }
  });
  it('edit helpers', () => {
    const d = makeLinear(O, { x: 3, y: 0 }, { x: 0, y: 1 }, 'horizontal');
    expect(continueDim(d, { x: 5, y: 0 })!.value).toBeCloseTo(2); expect(baselineDim(d, { x: 5, y: 0 })!.defPoints[2].y).toBeCloseTo(1.35);
    expect(updateDimension(d, [O, { x: 4, y: 0 }, { x: 0, y: 1 }]).value).toBeCloseTo(4); expect(measure(d)).toBeCloseTo(3);
    expect(hitTest(d, { x: 1.5, y: 1 }, 0.01)).toBe(true); expect(hitTest(d, { x: 1.5, y: 5 }, 0.01)).toBe(false); expect(gripPoints(d).length).toBe(5);
  });
  it('NaN input does not throw', () => { expect(() => makeLinear({ x: NaN, y: 0 }, { x: Infinity, y: 1 }, O, 'horizontal')).not.toThrow(); });
});
describe('auto dimensioning', () => {
  it('5x4 room with door: exterior chain', () => {
    const m = mdl([wall('w1', [O, { x: 5.2, y: 0 }, { x: 5.2, y: 4.2 }, { x: 0, y: 4.2 }], true), door('d1', 'w1', 1.3)]);
    const ds = autoDimensionStorey(m, 's1', { sides: ['bottom'] }).filter((e): e is Dim => e.type === 'dimension');
    const ch = ds.filter(d => d.id.includes(':bottom:1:')).sort((a, b) => a.defPoints[0].x - b.defPoints[0].x).map(d => Math.round(measure(d) * 1000));
    expect(ch).toEqual([200, 750, 900, 3350, 200]); expect(ds.some(d => d.id.includes(':bottom:2:') && Math.round(d.value * 1000) === 5400)).toBe(true);
    expect(ds.some(d => d.id.includes(':th:d1') && Math.round(d.value * 1000) === 200)).toBe(true);
    expect(autoDimensionStorey(m, 's1', { sides: ['bottom'] })).toEqual(autoDimensionStorey(m, 's1', { sides: ['bottom'] }));
  });
  it('room clear dims and no overlapping text in 2-room plan', () => {
    const m = mdl([wall('o', [O, { x: 9.4, y: 0 }, { x: 9.4, y: 4.2 }, { x: 0, y: 4.2 }], true), wall('p', [{ x: 5.2, y: 0 }, { x: 5.2, y: 4.2 }], false), room('a', 0.1, 5.1), room('b', 5.3, 9.3)]);
    const a = autoDimensionRoom(m, 'a') as Dim[]; expect(a.map(d => T(d)!.content).sort()).toEqual(['4000', '5000']);
    const all = declutterDims([...a, ...autoDimensionRoom(m, 'b'), ...autoDimensionStorey(m, 's1')]);
    const bx = all.flatMap(e => e.type === 'dimension' ? dimTextBoxes(e) : []);
    for (let i = 0; i < bx.length; i++) for (let j = i + 1; j < bx.length; j++) {
      const p = bx[i], q = bx[j]; expect(p.min.x < q.max.x && q.min.x < p.max.x && p.min.y < q.max.y && q.min.y < p.max.y).toBe(false);
    }
  });
});
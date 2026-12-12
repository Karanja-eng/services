import { describe, expect, it } from 'vitest';
import type { BIMElement, DoorElement, ElementKind, WallElement } from './bim-contract';
import { createBIMStore, emptyModel } from './bim-store';
import { ELEMENT_KINDS, IFC_CLASSES, createEditSession, fieldState, fromDisplay, getSchema, isErr, toDisplay } from './property-schema';
import type { DisplayUnits } from './property-schema';
import { elementQuantities } from './quantities';

const base = { name: 'x', discipline: 'architectural' as const, storeyId: 's1', layer: 'A', material: 'blockwork', props: {}, confidence: 1 };
const wall = (id: string, t = 0.2): WallElement => ({ ...base, id, name: id, kind: 'wall', ifcClass: 'IfcWall', path: [{ x: 0, y: 0 }, { x: 5, y: 0 }], closed: false,
  thickness: t, height: 3, baseOffset: 0, justification: 'center', function: 'partition', finishes: [] });
const door = (host: string): DoorElement => ({ ...base, id: 'd1', kind: 'door', ifcClass: 'IfcDoor', hostWallId: host, distance: 2.5, position: { x: 2.5, y: 0 }, rotation: 0,
  width: 1, height: 2.1, sillHeight: 0, frameWidth: 0.05, frameDepth: 0.1, swingSide: 1, hinge: 'left', familyId: 'door.single', operation: 'single' });
const field = (k: ElementKind, key: string) => { const f = getSchema(k).find(x => x.key === key); if (!f) throw new Error(`missing ${k}.${key}`); return f; };

describe('property schema', () => {
  it('covers every kind', () => {
    const need: Record<ElementKind, string[]> = {
      wall: ['thickness', 'height', 'baseOffset', 'justification', 'function', 'fin.left'], column: ['width', 'depth', 'height', 'baseOffset', 'shape', 'rotation'],
      beam: ['width', 'depth', 'topZ', 'profile'], slab: ['thickness', 'topZ', 'slabType'], roof: ['pitchDeg', 'overhang', 'roofType'],
      door: ['width', 'height', 'sillHeight', 'operation', 'familyId', 'hinge'], window: ['width', 'sillHeight', 'panes'], stair: ['risers', 'riserHeight', 'treadDepth', 'shape'],
      furniture: ['width', 'depth', 'familyId'], space: ['number', 'label'], mep_segment: ['system', 'section.diameter'], mep_fixture: ['fixtureType', 'position.z'],
    };
    for (const k of ELEMENT_KINDS) {
      const keys = getSchema(k).map(f => f.key);
      for (const c of ['name', 'material', 'layer', 'storeyId', 'discipline', 'ifcClass', 'locked', ...need[k]]) expect(keys).toContain(c);
      expect(field(k, 'ifcClass').options).toEqual([...IFC_CLASSES[k]]);
    }
    expect(IFC_CLASSES.mep_fixture).toContain('IfcElectricDistributionBoard');
  });
  it('set clamps and validates', () => {
    const w = wall('w'), th = field('wall', 'thickness');
    expect(th.set(w, 99)).toEqual({ thickness: 3 });
    expect(th.set(w, '0.25')).toEqual({ thickness: 0.25 });
    const bad = th.set(w, 'abc');
    expect(isErr(bad) && bad.error).toMatch(/number/);
    expect(isErr(th.set(w, Infinity))).toBe(true);
    expect(isErr(field('wall', 'justification').set(w, 'diag'))).toBe(true);
    expect(isErr(field('wall', 'name').set(w, '  '))).toBe(true);
    expect(field('door', 'swingSide').set(door('w'), '-1')).toEqual({ swingSide: -1 });
  });
  it('round-trips display units', () => {
    for (const du of ['mm', 'cm', 'm', 'ft-in'] as DisplayUnits[])
      for (const v of [0, 0.2, 1.2345, 12.7, -3.048]) expect(fromDisplay(toDisplay(v, 'm', du), 'm', du)).toBeCloseTo(v, 5);
    expect(toDisplay(0.3048, 'm', 'ft-in')).toBe(`1'-0"`);
    expect(fromDisplay(`5'-6"`, 'm', 'ft-in')).toBeCloseTo(1.6764, 10);
    expect(toDisplay(1.5, 'm', 'mm')).toBe('1500');
    expect(fromDisplay('abc', 'm', 'mm')).toBeNull();
  });
  it('detects mixed values', () => {
    expect(fieldState(field('wall', 'thickness'), [wall('a', 0.2), wall('b', 0.3)]).mixed).toBe(true);
    expect(fieldState(field('wall', 'height'), [wall('a'), wall('b')])).toEqual({ mixed: false, value: 3 });
  });
});
describe('quantities', () => {
  it('wall net area excludes hosted door', () => {
    const w = wall('w1'), m = { ...emptyModel(), elements: [w, door('w1')] as BIMElement[] };
    const q = Object.fromEntries(elementQuantities(w, m).map(x => [x.label, x.value]));
    expect(q['Gross side area']).toBeCloseTo(15);
    expect(q['Net side area']).toBeCloseTo(12.9);
    expect(q['Volume']).toBeCloseTo(2.58);
    expect(q['Openings']).toBe(1);
  });
});
describe('edit session', () => {
  it('coalesces multi-element live edits into one undo step', () => {
    const m0 = emptyModel(), sid = m0.storeys[0]?.id ?? 's1';
    const store = createBIMStore({ ...m0, elements: [wall('a'), wall('b')].map(w => ({ ...w, storeyId: sid })) });
    const th = field('wall', 'thickness'), s = createEditSession(store, ['a', 'b']);
    for (const v of [0.21, 0.25, 0.3]) expect(s.preview(el => th.set(el, v))).toEqual([]);
    s.commit();
    expect(store.getElement('a')).toMatchObject({ thickness: 0.3 });
    expect(store.getElement('b')).toMatchObject({ thickness: 0.3 });
    expect(store.undo()).toBe(true);
    expect(store.getElement('a')).toMatchObject({ thickness: 0.2 });
    expect(store.getElement('b')).toMatchObject({ thickness: 0.2 });
    expect(store.canUndo()).toBe(false);
  });
});

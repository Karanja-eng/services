import { describe, it, expect } from 'vitest';
import { createBIMStore, emptyModel, Commands } from './bim-store';
import { createStoreyManager } from './storey-manager';
import type { ColumnElement, Discipline, DoorElement, ElementKind, Id, Storey, WallElement } from './bim-contract';
const bs = (id: Id, kind: ElementKind, storeyId: Id, d: Discipline = 'architectural') => ({ id, kind, name: id, discipline: d, storeyId, layer: '0', material: 'generic', ifcClass: '', props: {}, confidence: 1 });
const wall = (id: Id, s: Id): WallElement => ({ ...bs(id, 'wall', s), kind: 'wall', path: [{ x: 0, y: 0 }, { x: 4, y: 0 }], closed: false, thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'partition', finishes: [] });
const door = (id: Id, s: Id, h: Id): DoorElement => ({ ...bs(id, 'door', s), kind: 'door', hostWallId: h, distance: 2, position: { x: 2, y: 0 }, rotation: 0, width: 0.9, height: 2.1, sillHeight: 0, frameWidth: 0.05, frameDepth: 0.1, swingSide: 1, hinge: 'left', familyId: 'door.single', operation: 'single' });
const col = (id: Id, s: Id): ColumnElement => ({ ...bs(id, 'column', s, 'structural'), kind: 'column', position: { x: 0, y: 0 }, shape: 'rect', width: 0.3, depth: 0.3, webThickness: 0, flangeThickness: 0, height: 3, baseOffset: 0, rotation: 0 });
const st = (id: Id, i: number): Storey => ({ id, name: id.toUpperCase(), index: i, elevation: i * 3, height: 3 });
const mk = () => {
  const store = createBIMStore({ ...emptyModel(), storeys: [st('g', 0), st('f1', 1), st('f2', 2)], elements: [wall('w1', 'g'), wall('w2', 'g'), door('d1', 'g', 'w1'), col('c1', 'g'), wall('w3', 'f2'), col('c3', 'f2')] });
  return { store, sm: createStoreyManager(store) };
};
const elev = (store: ReturnType<typeof mk>['store']) => Object.fromEntries(store.getModel().storeys.map(s => [s.id, s.elevation]));
const all = { includeOpenings: true, includeFurniture: true, includeMEP: true, structuralOnly: false, replaceExisting: false };
const count = (store: ReturnType<typeof mk>['store'], sid: Id) => store.getModel().elements.filter(e => e.storeyId === sid).length;
describe('storey-manager', () => {
  it('add above restacks upper elevations', () => {
    const { store, sm } = mk();
    sm.setActive('g');
    const r = sm.add('Mezz', 2, 'above'), e = elev(store);
    expect([r.ok, e[r.id as string], e.f1, e.f2]).toEqual([true, 3, 5, 8]);
    store.undo();
    expect([store.getModel().storeys.length, elev(store).f1]).toEqual([3, 3]);
  });
  it('setHeight shifts all above by delta; locked storeys stay', () => {
    const { store, sm } = mk();
    expect(sm.setHeight('g', 4).ok).toBe(true);
    expect(elev(store)).toMatchObject({ g: 0, f1: 4, f2: 7 });
    sm.setElevation('f1', 10, { lock: true });
    sm.setHeight('g', 5);
    expect(elev(store)).toMatchObject({ f1: 10, f2: 13 });
  });
  it('copyStorey remaps door hostWallId; undo reverts whole copy', () => {
    const { store, sm } = mk();
    const n = store.getModel().elements.length;
    const r = sm.copyStorey('g', 'f1', all);
    const els = store.getModel().elements.filter(e => r.ids.includes(e.id));
    const d = els.find(e => e.kind === 'door') as DoorElement;
    expect([els.length, els.every(e => e.storeyId === 'f1')]).toEqual([4, true]);
    expect(els.filter(e => e.kind === 'wall').map(e => e.id)).toContain(d.hostWallId);
    expect(d.hostWallId).not.toBe('w1');
    expect(sm.copyStorey('g', 'f1', { ...all, kinds: ['column'], replaceExisting: true }).removed).toBe(1);
    store.undo(); store.undo();
    expect([store.getModel().elements.length, store.canUndo()]).toEqual([n, false]);
  });
  it('duplicateAbove(3) creates typical floors with equal counts', () => {
    const { store, sm } = mk();
    const r = sm.duplicateAbove('f2', 3);
    const ss = sm.list().filter(s => s.name.startsWith('Typical'));
    expect(r.ok).toBe(true);
    expect(ss.map(s => s.name)).toEqual(['Typical 1', 'Typical 2', 'Typical 3']);
    expect(ss.map(s => s.elevation)).toEqual([9, 12, 15]);
    expect(ss.every(s => count(store, s.id) === count(store, 'f2'))).toBe(true);
    store.undo();
    expect([store.getModel().storeys.length, store.getModel().elements.length]).toEqual([3, 6]);
    const m = mk();
    m.sm.duplicateAbove('g', 2);
    expect([elev(m.store).f1, elev(m.store).f2]).toEqual([9, 12]);
  });
  it('remove with move retains elements; delete removes them', () => {
    const a = mk();
    expect(a.sm.remove('g', 'move', 'f1').ok).toBe(true);
    expect([count(a.store, 'f1'), a.store.getModel().elements.length, a.sm.list().length]).toEqual([4, 6, 2]);
    const b = mk();
    b.sm.remove('g', 'delete');
    expect(b.store.getModel().elements.length).toBe(2);
    expect(b.sm.remove('f1', 'move').ok).toBe(false);
  });
  it('validate catches overlaps, zero height, duplicate names', () => {
    const { store, sm } = mk();
    expect(sm.validate()).toEqual([]);
    store.execute(Commands.updateStorey('f1', { elevation: 2 }));
    store.execute(Commands.updateStorey('f2', { height: 0, name: 'G' }));
    expect(sm.validate().map(i => i.code)).toEqual(expect.arrayContaining(['storey.overlap', 'storey.zero_height', 'storey.duplicate_name']));
  });
  it('ghost, storeyOf, bounds, active listener', () => {
    const { sm } = mk();
    const seen: (Id | null)[] = [];
    const off = sm.onActiveChange(i => seen.push(i));
    sm.setActive('f1');
    off();
    sm.setActive('g');
    expect(seen).toEqual(['f1']);
    const g = sm.ghostInfo('f1');
    expect([g.belowIds.length, g.aboveIds.length]).toEqual([4, 2]);
    expect([sm.storeyOf(3.5)?.id, sm.storeyOf(99), sm.bounds('g')?.max.z, sm.setActive('nope')]).toEqual(['f1', null, 3, false]);
  });
});

import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { BIMElement, BIMModel, BIMStoreAPI, ChangeSet, MeshData } from './bim-contract';
import { SceneManager } from './scene-manager';

const el = (id: string, x: number, y: number, storeyId = 's0'): BIMElement =>
  ({ id, kind: 'column', discipline: 'structural', storeyId, material: 'concrete', props: { x, y } }) as unknown as BIMElement;
const mesh = (e: BIMElement): MeshData[] => {
  const g = new THREE.BoxGeometry(1, 1, 1).translate(Number(e.props['x']), Number(e.props['y']), 0);
  return [{ elementId: e.id, materialId: e.material, positions: new Float32Array(g.getAttribute('position').array), normals: new Float32Array(g.getAttribute('normal').array), indices: new Uint32Array(g.index!.array) }];
};
function setup() {
  let model = { storeys: [], materials: {}, elements: [el('a', 0, 0), el('b', 3, 0), el('c', 0, 5, 's1')] } as unknown as BIMModel;
  let selection: string[] = [];
  const listeners = new Set<Parameters<BIMStoreAPI['subscribe']>[0]>();
  const none: ChangeSet = { added: [], removed: [], modified: [], storeysChanged: false, metaChanged: false };
  const store: BIMStoreAPI = {
    getModel: () => model, getVersion: () => 0, getElement: id => model.elements.find(e => e.id === id),
    execute: () => {}, transaction: () => {}, undo: () => false, redo: () => false, canUndo: () => false, canRedo: () => false,
    historyLabels: () => ({ undo: [], redo: [] }), getSelection: () => selection,
    setSelection: ids => { selection = ids; listeners.forEach(l => l(none, 'selection')); },
    subscribe: l => { listeners.add(l); return () => { listeners.delete(l); }; }, replaceModel: m => { model = m; },
  };
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.up.set(0, 0, 1); camera.position.set(-10, 0, 0); camera.lookAt(0, 0, 0); const builder = vi.fn(mesh);
  const manager = new SceneManager({ store, scene: new THREE.Scene(), meshBuilder: builder, materialFactory: () => new THREE.MeshStandardMaterial(), view: { camera, size: () => ({ width: 200, height: 200 }), invalidate: () => {} } });
  const change = (elements: BIMElement[], c: Partial<ChangeSet>) => { model = { ...model, elements }; listeners.forEach(l => l({ ...none, ...c }, 'execute')); };
  return { manager, store, builder, change, listeners, get elements() { return model.elements; } };
}
const first = (m: SceneManager, id: string) => m.getObject(id)!.children[0] as THREE.Mesh;

describe('SceneManager', () => {
  it('builds the scene with shared materials and element ids', () => {
    const { manager } = setup();
    expect(manager.stats()).toEqual({ elements: 3, geometries: 3, materials: 1 });
    expect(first(manager, 'a').material).toBe(first(manager, 'b').material);
    expect(first(manager, 'a').userData['elementId']).toBe('a');
    expect(manager.getBounds()).toEqual({ min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 3.5, y: 5.5, z: 0.5 } });
  });
  it('rebuilds only changed elements, batched in a microtask', async () => {
    const s = setup();
    const a = first(s.manager, 'a'), b = first(s.manager, 'b');
    const disposed = vi.spyOn(b.geometry, 'dispose');
    s.builder.mockClear();
    s.change([s.elements[0]!, el('b', 4, 0)], { modified: ['b'], removed: ['c'] });
    s.change(s.elements, { modified: ['b'] });
    expect(s.builder).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(s.builder).toHaveBeenCalledTimes(1);
    expect(first(s.manager, 'a')).toBe(a);
    expect(first(s.manager, 'b')).not.toBe(b);
    expect(s.manager.getObject('c')).toBeUndefined();
    expect(disposed).toHaveBeenCalled();
    expect(s.manager.stats().geometries).toBe(2);
  });
  it('picks the nearest visible element and respects clipping', () => {
    const { manager, store } = setup();
    const hit = manager.click({ x: 100, y: 100 })!;
    expect(hit.elementId).toBe('a');
    expect(hit.distance).toBeCloseTo(9.5);
    expect(hit.normal.x).toBeCloseTo(-1);
    expect(store.getSelection()).toEqual(['a']);
    manager.hide(['a']);
    expect(manager.pick({ x: 0, y: 0, ndc: true })?.elementId).toBe('b');
    manager.unhide(); manager.setClippingPlanes([new THREE.Plane(new THREE.Vector3(1, 0, 0), -2)]);
    expect(manager.pick({ x: 100, y: 100 })?.elementId).toBe('b');
    expect(manager.pick({ x: NaN, y: 0 })).toBeNull();
  });
  it('selects by window and crossing box', () => {
    const { manager } = setup();
    expect(manager.pickBox({ x0: 0, y0: 0, x1: 200, y1: 200 })).toEqual(['a', 'b']);
    expect(manager.pickBox({ x0: 101, y0: 101, x1: 99, y1: 99 })).toEqual(['a', 'b']);
    expect(manager.pickBox({ x0: 99, y0: 99, x1: 101, y1: 101 })).toEqual([]);
  });
  it('ghosts non-active storeys and restores them', () => {
    const { manager } = setup();
    manager.setGhostMode('s0');
    const m = first(manager, 'c').material as THREE.Material;
    expect([m.opacity, m.depthWrite, m.transparent]).toEqual([0.15, false, true]);
    expect((first(manager, 'a').material as THREE.Material).opacity).toBe(1);
    manager.setGhostMode(null); expect((first(manager, 'c').material as THREE.Material).opacity).toBe(1);
  });
  it('dispose leaves no tracked resources or listeners', () => {
    const s = setup();
    s.manager.setEdges(true); s.store.setSelection(['a']);
    expect(s.manager.stats().geometries).toBe(6);
    s.manager.dispose(); expect(s.manager.stats()).toEqual({ elements: 0, geometries: 0, materials: 0 });
    expect(s.listeners.size).toBe(0);
  });
});
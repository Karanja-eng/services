import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  disposeThatOpenViewer,
  getContextCount,
  getThatOpenViewer,
  registerContext,
} from '../lib/ThatOpenSingleton';
import { applyStoreyIsolation, type SpatialNode } from '../lib/bim/storeys';
import { createModelLoader } from '../lib/bim/modelLoader';

vi.mock('@thatopen/components', () => {
  class Renderer {
    three = { shadowMap: { enabled: true }, setPixelRatio() {}, forceContextLoss() {} };
    constructor(_c: unknown, _el: unknown, options: unknown) {
      ((globalThis as any).__rendererArgs ??= []).push(options);
    }
  }
  class Worlds {}
  class FragmentsManager {}
  class IfcLoader {}
  class Components {
    get(token: unknown) {
      return token === Worlds ? { create: () => ({}) } : {};
    }
    init() {}
    dispose() {}
  }
  class SimpleScene { setup() {} }
  class OrthoPerspectiveCamera {}
  return { Components, Worlds, FragmentsManager, IfcLoader, SimpleScene, OrthoPerspectiveCamera, SimpleRenderer: Renderer };
});
vi.mock('three', () => ({ Sphere: class {} }));

const rendererArgs = (): any[] => ((globalThis as any).__rendererArgs ??= []);

function setup(userAgent: string) {
  vi.stubGlobal('navigator', { userAgent });
  vi.stubGlobal('document', { createElement: () => ({ style: {}, remove() {} }) });
}

afterEach(() => {
  disposeThatOpenViewer();
  rendererArgs().length = 0;
  vi.unstubAllGlobals();
});

describe('ThatOpenSingleton', () => {
  it('returns the same instance and creates one renderer', () => {
    setup('Desktop');
    expect(getThatOpenViewer()).toBe(getThatOpenViewer());
    expect(rendererArgs().length).toBe(1);
    expect(getContextCount()).toBe(1);
  });

  it('throws on a second context', () => {
    setup('Desktop');
    getThatOpenViewer();
    expect(() => registerContext()).toThrow('second WebGL context');
  });

  it('disables antialias and shadows on Android', () => {
    setup('Mozilla/5.0 (Linux; Android 14) Mobile');
    const viewer = getThatOpenViewer();
    expect(rendererArgs()[0].antialias).toBe(false);
    expect(viewer.world.renderer!.three.shadowMap.enabled).toBe(false);
    expect(viewer.profile.drawCallBudget).toBe(50000);
  });
});

function fakeModel() {
  const tree: SpatialNode = {
    category: 'IFCBUILDING',
    localId: 1,
    children: [
      {
        category: 'IFCBUILDINGSTOREY',
        children: [
          { localId: 10, children: [{ category: 'IFCWALL', children: [{ localId: 11 }, { localId: 12 }] }] },
          { localId: 20, children: [{ category: 'IFCSLAB', children: [{ localId: 21 }] }] },
        ],
      },
    ],
  };
  const visible = new Set([1, 10, 11, 12, 20, 21]);
  const all = [...visible];
  return {
    visible,
    async getSpatialStructure() { return tree; },
    async getLocalIdsByGuids([guid]: string[]) { return [({ L1: 10, L2: 20 } as any)[guid] ?? null]; },
    async setVisible(ids: number[] | undefined, on: boolean) {
      for (const id of ids ?? all) on ? visible.add(id) : visible.delete(id);
    },
    async resetVisible() { all.forEach((id) => visible.add(id)); },
  };
}
const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b);

describe('isolateStorey', () => {
  it('shows only the chosen storey and its elements', async () => {
    const model = fakeModel();
    await applyStoreyIsolation(model, 'L1');
    expect(sorted(model.visible)).toEqual([10, 11, 12]);
    await applyStoreyIsolation(model, 'L2');
    expect(sorted(model.visible)).toEqual([20, 21]);
  });

  it('restores all on null or an unknown GUID', async () => {
    const model = fakeModel();
    await applyStoreyIsolation(model, 'L1');
    await applyStoreyIsolation(model, null);
    expect(model.visible.size).toBe(6);
    expect(await applyStoreyIsolation(model, 'nope')).toBe(false);
    expect(model.visible.size).toBe(6);
  });
});

describe('model loader', () => {
  it('does not reload the same path, and only the first load is "first"', async () => {
    const loads: string[] = [];
    const firsts: boolean[] = [];
    const loader = createModelLoader<string>({
      async load(p) { loads.push(p); return p; },
      async dispose() {},
      async onSwap(_m, isFirst) { firsts.push(isFirst); },
    });
    await loader.request('a.ifc');
    await loader.request('a.ifc');
    await loader.request('b.ifc');
    expect(loads).toEqual(['a.ifc', 'b.ifc']);
    expect(firsts).toEqual([true, false]);
  });
});

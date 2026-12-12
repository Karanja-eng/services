import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';

let webglContextCreations = 0;

// Mock @thatopen/components & three WebGLRenderer so we can verify singleton context count in jsdom
vi.mock('@thatopen/components', () => {
  class SimpleScene {
    three = new THREE.Scene();
    setup() {}
  }
  class SimpleRenderer {
    enabled = true;
    three: any;
    constructor(_c: any, container: HTMLElement) {
      const canvas = document.createElement('canvas');
      canvas.getContext('webgl2');
      container.appendChild(canvas);
      this.three = {
        domElement: canvas,
        shadowMap: { enabled: false },
        clippingPlanes: [],
        setPixelRatio: vi.fn(),
        setSize: vi.fn(),
        getSize: (v: THREE.Vector2) => v.set(320, 200),
        getPixelRatio: () => 1,
        render: vi.fn(),
        forceContextLoss: vi.fn(),
      };
    }
    resize() {}
  }
  class OrthoPerspectiveCamera {
    three = new THREE.PerspectiveCamera();
    controls = { addEventListener: vi.fn(), fitToSphere: vi.fn() };
    updateAspect() {}
  }
  class Components {
    private worlds = {
      create: () => ({
        scene: null as any,
        renderer: null as any,
        camera: null as any,
      }),
    };
    private fragments = {
      initialized: false,
      init: vi.fn(),
      core: { update: vi.fn(), disposeModel: vi.fn(), models: { materials: { list: new Map() } } },
      list: { onItemSet: { add: vi.fn() } },
    };
    private ifcLoader = { setup: vi.fn(), load: vi.fn() };
    get(cls: any) {
      if (cls === Worlds) return this.worlds;
      if (cls === FragmentsManager) return this.fragments;
      if (cls === IfcLoader) return this.ifcLoader;
      return {};
    }
    init() {}
    dispose() {}
  }
  class Worlds {}
  class FragmentsManager {}
  class IfcLoader {}
  return { Components, Worlds, SimpleScene, SimpleRenderer, OrthoPerspectiveCamera, FragmentsManager, IfcLoader };
});

import { getViewportHost, resetViewportHost, createLayerGroupWrapper, getContextCount } from '../ViewportHost';

describe('ViewportHost singleton & runtime WebGL context guard', () => {
  const origGetContext = HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    webglContextCreations = 0;
    HTMLCanvasElement.prototype.getContext = function (type: string, ...args: any[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
        webglContextCreations += 1;
        return {} as any;
      }
      return origGetContext ? origGetContext.call(this, type, ...args) : null;
    } as any;
    resetViewportHost();
  });

  afterEach(() => {
    resetViewportHost();
    HTMLCanvasElement.prototype.getContext = origGetContext;
  });

  it('keeps live WebGL context count <= 1 across tab switches, layers, and PreviewSurface', () => {
    const host = getViewportHost();
    const tabA = document.createElement('div');
    const tabB = document.createElement('div');
    const previewEl = document.createElement('div');
    document.body.append(tabA, tabB, previewEl);

    // Mount into tab A
    const unmountA = host.mount(tabA);
    expect(getContextCount()).toBe(1);
    expect(webglContextCreations).toBe(1);

    // Add a ViewportLayer and switch modes
    const group = new THREE.Group();
    const layer = createLayerGroupWrapper('mode:qs', group, false);
    host.addLayer(layer);
    host.setMode('qs');
    expect(layer.visible).toBe(true);
    host.setMode('3d');
    expect(layer.visible).toBe(false);

    // Create a PreviewSurface (uses 2D canvas snapshot, zero extra WebGL contexts)
    const preview = host.createPreviewSurface(previewEl, { width: 160, height: 100 });
    expect(webglContextCreations).toBe(1);
    preview.update();
    preview.dispose();

    // Switch to tab B (unmount A, mount B)
    unmountA();
    const unmountB = host.mount(tabB);
    expect(getContextCount()).toBe(1);
    expect(webglContextCreations).toBe(1);

    unmountB();
    tabA.remove();
    tabB.remove();
    previewEl.remove();
  });
});

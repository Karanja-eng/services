import * as THREE from 'three';
import { getThatOpenViewer, disposeThatOpenViewer, getContextCount, type ThatOpenViewer } from '../lib/ThatOpenSingleton';
import type { BIMElement, BIMModel, BIMStoreAPI, MaterialId, MeshData } from './engine/bim-contract';
import { SceneManager, type ViewSource } from './engine/scene-manager';
import { buildModelMeshes } from './engine/solids';
import { createThreeMaterial } from './engine/three-materials';

export type ViewportMode = '3d' | 'qs' | 'structure' | 'mep' | 'render';

export interface ViewportLayer {
  id: string;
  group: THREE.Group;
  visible: boolean;
  setVisible(visible: boolean): void;
  update?(model?: BIMModel): void;
  dispose(): void;
  pick?(raycaster: THREE.Raycaster): unknown;
}

export interface PreviewSurfaceOptions {
  camera?: THREE.Camera;
  layerIds?: string[];
  width?: number;
  height?: number;
}

export interface PreviewSurface {
  update(): void;
  dispose(): void;
}

export interface ViewportHostAPI {
  readonly viewer: ThatOpenViewer;
  readonly mode: ViewportMode;
  mount(el: HTMLElement): () => void;
  setMode(mode: ViewportMode): void;
  addLayer(layer: ViewportLayer): void;
  removeLayer(id: string): void;
  setLayerVisible(id: string, visible: boolean): void;
  getLayers(): ViewportLayer[];
  attachSceneManager(
    store: BIMStoreAPI,
    meshBuilder?: (el: BIMElement, m: BIMModel) => MeshData[],
    materialFactory?: (id: MaterialId) => THREE.Material,
  ): SceneManager;
  createPreviewSurface(el: HTMLElement, opts?: PreviewSurfaceOptions): PreviewSurface;
  invalidate(): void;
  suspend(): void;
  resume(): void;
  isSuspended(): boolean;
  dispose(): void;
}

function createLayerGroupWrapper(id: string, group: THREE.Group, visible = true): ViewportLayer {
  group.name = group.name || `layer:${id}`;
  group.visible = visible;
  return {
    id,
    group,
    visible,
    setVisible(v: boolean) {
      this.visible = v;
      group.visible = v;
    },
    dispose() {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          obj.geometry?.dispose?.();
          const mat = obj.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose?.());
          else mat?.dispose?.();
        }
      });
    },
  };
}

export { createLayerGroupWrapper };

class ViewportHostImpl implements ViewportHostAPI {
  private _viewer: ThatOpenViewer | null = null;
  private _mode: ViewportMode = '3d';
  private _layers = new Map<string, ViewportLayer>();
  private _sceneManager: SceneManager | null = null;
  private _activeHost: HTMLElement | null = null;
  private _visibilityCleanup: (() => void) | null = null;
  private _contextListenersAttached = false;
  private _paused = false;
  private _suspended = false;

  get viewer(): ThatOpenViewer {
    if (!this._viewer) {
      this._viewer = getThatOpenViewer();
      this.ensureGlobalHandlers();
    }
    return this._viewer;
  }

  get mode(): ViewportMode {
    return this._mode;
  }

  private ensureGlobalHandlers(): void {
    const v = this._viewer;
    if (!v) return;
    const renderer = v.world.renderer;
    const gl = renderer?.three;
    if (gl && !this._contextListenersAttached) {
      this._contextListenersAttached = true;
      const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
      gl.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, isAndroid ? 1.5 : 2));
      const canvas = gl.domElement;
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        if (v.world.renderer) v.world.renderer.enabled = false;
      });
      canvas.addEventListener('webglcontextrestored', () => {
        if (v.world.renderer && this._activeHost && !this._paused) {
          v.world.renderer.enabled = true;
          this.invalidate();
        }
      });
    }
    if (!this._visibilityCleanup && typeof document !== 'undefined') {
      const onVis = () => {
        this._paused = document.hidden;
        if (this._viewer?.world.renderer) {
          this._viewer.world.renderer.enabled = !this._paused && this._activeHost !== null;
        }
        if (!this._paused && this._activeHost) this.invalidate();
      };
      document.addEventListener('visibilitychange', onVis);
      this._visibilityCleanup = () => document.removeEventListener('visibilitychange', onVis);
    }
  }

  mount(el: HTMLElement): () => void {
    if (this._suspended) {
      this.resume();
    }
    const v = this.viewer;
    const renderer = v.world.renderer!;
    this._activeHost = el;
    el.appendChild(v.container);
    renderer.enabled = !this._paused;

    const resize = () => {
      if (!el.clientWidth || !el.clientHeight) return;
      renderer.resize();
      v.world.camera.updateAspect();
      this.invalidate();
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(el);
    resize();

    return () => {
      observer?.disconnect();
      if (v.container.parentElement === el) {
        el.removeChild(v.container);
      }
      if (this._activeHost === el) {
        this._activeHost = null;
        renderer.enabled = false;
      }
    };
  }

  setMode(mode: ViewportMode): void {
    this._mode = mode;
    for (const layer of this._layers.values()) {
      if (layer.id.startsWith('mode:')) {
        layer.setVisible(layer.id === `mode:${mode}`);
      }
    }
    this.invalidate();
  }

  addLayer(layer: ViewportLayer): void {
    const existing = this._layers.get(layer.id);
    if (existing) this.removeLayer(layer.id);
    this._layers.set(layer.id, layer);
    this.viewer.world.scene.three.add(layer.group);
    layer.setVisible(layer.visible);
    this.invalidate();
  }

  removeLayer(id: string): void {
    const layer = this._layers.get(id);
    if (!layer) return;
    this._layers.delete(id);
    this.viewer.world.scene.three.remove(layer.group);
    layer.dispose();
    this.invalidate();
  }

  setLayerVisible(id: string, visible: boolean): void {
    const layer = this._layers.get(id);
    if (!layer) return;
    layer.setVisible(visible);
    this.invalidate();
  }

  getLayers(): ViewportLayer[] {
    return [...this._layers.values()];
  }

  attachSceneManager(
    store: BIMStoreAPI,
    meshBuilder: (el: BIMElement, m: BIMModel) => MeshData[] = (el, m) =>
      buildModelMeshes({ ...m, elements: [el] }),
    materialFactory: (id: MaterialId) => THREE.Material = (id) =>
      createThreeMaterial({ id, name: id, color: '#bbbbbb' }, THREE),
  ): SceneManager {
    if (this._sceneManager) {
      this._sceneManager.dispose();
      this._sceneManager = null;
    }
    const v = this.viewer;
    const view: ViewSource = {
      camera: v.world.camera.three,
      size: () => ({
        width: v.container.clientWidth || 1,
        height: v.container.clientHeight || 1,
      }),
      invalidate: () => this.invalidate(),
    };
    this._sceneManager = new SceneManager({
      store,
      scene: v.world.scene.three,
      view,
      meshBuilder,
      materialFactory,
    });
    this.invalidate();
    return this._sceneManager;
  }

  createPreviewSurface(el: HTMLElement, opts: PreviewSurfaceOptions = {}): PreviewSurface {
    const v = this.viewer;
    const width = Math.max(1, opts.width ?? (el.clientWidth || 320));
    const height = Math.max(1, opts.height ?? (el.clientHeight || 200));

    // Snapshot 2D canvas rendered by the single shared WebGLRenderer — zero extra WebGL contexts.
    const canvas2d = document.createElement('canvas');
    canvas2d.width = width;
    canvas2d.height = height;
    canvas2d.style.cssText = 'width:100%;height:100%;display:block;object-fit:contain;';
    el.appendChild(canvas2d);

    const cam =
      opts.camera ??
      new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    if (!opts.camera) {
      cam.position.set(12, 12, 10);
      cam.lookAt(0, 0, 0);
    }

    const update = () => {
      const renderer = v.world.renderer?.three;
      const scene = v.world.scene.three;
      if (!renderer) return;

      const prevVis = new Map<string, boolean>();
      if (opts.layerIds) {
        const allow = new Set(opts.layerIds);
        for (const [id, layer] of this._layers) {
          prevVis.set(id, layer.visible);
          layer.setVisible(allow.has(id));
        }
      }

      const prevSize = renderer.getSize(new THREE.Vector2());
      const prevPixelRatio = renderer.getPixelRatio();
      try {
        renderer.setPixelRatio(1);
        renderer.setSize(width, height, false);
        renderer.render(scene, cam);
        const ctx = canvas2d.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(renderer.domElement, 0, 0, width, height);
        }
      } catch {
        // Headless/mock WebGL environments without full canvas blitting
      } finally {
        renderer.setPixelRatio(prevPixelRatio);
        renderer.setSize(Math.max(1, prevSize.x), Math.max(1, prevSize.y), false);
        for (const [id, vis] of prevVis) {
          this._layers.get(id)?.setVisible(vis);
        }
      }
    };

    update();
    return {
      update,
      dispose() {
        if (canvas2d.parentElement === el) el.removeChild(canvas2d);
      },
    };
  }

  invalidate(): void {
    const v = this._viewer;
    if (!v || this._paused) return;
    const renderer = v.world.renderer;
    if (renderer?.enabled) {
      try {
        renderer.three.render(v.world.scene.three, v.world.camera.three);
      } catch {
        // Ignore if context lost or headless mock
      }
    }
  }

  suspend(): void {
    this._paused = true;
    this._suspended = true;
    const v = this._viewer;
    if (!v) return;
    if (v.world.renderer) v.world.renderer.enabled = false;
    try {
      const gl = v.world.renderer?.three?.getContext?.();
      const loseExt = gl?.getExtension?.('WEBGL_lose_context');
      if (loseExt) {
        loseExt.loseContext();
      } else {
        this.dispose();
      }
    } catch {
      this.dispose();
    }
  }

  resume(): void {
    this._suspended = false;
    this._paused = false;
    const v = this._viewer;
    if (!v) return;
    try {
      const gl = v.world.renderer?.three?.getContext?.();
      const loseExt = gl?.getExtension?.('WEBGL_lose_context');
      if (gl?.isContextLost?.() && loseExt) {
        loseExt.restoreContext();
      }
    } catch {
      // Recreate cleanly if restore failed
      this.dispose();
      return;
    }
    if (v.world.renderer && this._activeHost) {
      v.world.renderer.enabled = true;
      this.invalidate();
    }
  }

  isSuspended(): boolean {
    return this._suspended;
  }

  dispose(): void {
    this._visibilityCleanup?.();
    this._visibilityCleanup = null;
    this._sceneManager?.dispose();
    this._sceneManager = null;
    for (const id of [...this._layers.keys()]) {
      this.removeLayer(id);
    }
    this._activeHost = null;
    this._viewer = null;
    this._contextListenersAttached = false;
    disposeThatOpenViewer();
  }
}

let _host: ViewportHostImpl | null = null;

export function getViewportHost(): ViewportHostAPI {
  if (!_host) _host = new ViewportHostImpl();
  return _host;
}

export function resetViewportHost(): void {
  _host?.dispose();
  _host = null;
}

export { getContextCount };

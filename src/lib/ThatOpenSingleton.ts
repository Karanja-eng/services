import * as OBC from '@thatopen/components';
import * as THREE from 'three';
import { getRenderProfile, type RenderProfile } from './bim/renderProfile';
import { createModelLoader } from './bim/modelLoader';

// Copy these from node_modules into public/ so Android works offline.
const BASE_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const WORKER_URL = `${BASE_URL}/thatopen/thatopen-fragments-worker.mjs`;
const WASM_DIR = `${BASE_URL}/thatopen/`;

export type ThatOpenViewer = ReturnType<typeof createViewer>;

interface Registry {
  viewer: ThatOpenViewer | null;
  contexts: number;
}

// On globalThis so that HMR or a duplicated bundle chunk cannot create a second one.
const KEY = '__fundiThatOpen__';
function registry(): Registry {
  const g = globalThis as unknown as Record<string, Registry | undefined>;
  return (g[KEY] ??= { viewer: null, contexts: 0 });
}

export function registerContext(): void {
  const r = registry();
  if (r.contexts >= 1) throw new Error('ThatOpen: a second WebGL context was requested (limit is 1).');
  r.contexts += 1;
}

export const getContextCount = (): number => registry().contexts;

export function getThatOpenViewer(): ThatOpenViewer {
  const r = registry();
  if (r.viewer) return r.viewer;
  registerContext();
  try {
    r.viewer = createViewer(getRenderProfile(globalThis.navigator?.userAgent ?? ''));
  } catch (error) {
    r.contexts -= 1;
    throw error;
  }
  return r.viewer;
}

/** For logout, project close or tests. Never call this on tab switch. */
export function disposeThatOpenViewer(): void {
  const r = registry();
  if (!r.viewer) return;
  const gl = r.viewer.world.renderer!.three;
  r.viewer.components.dispose();
  gl.forceContextLoss();
  r.viewer.container.remove();
  r.viewer = null;
  r.contexts = 0;
}

function createViewer(profile: RenderProfile) {
  // One detached host element. Views move it into their DOM; the canvas is never recreated.
  const container = document.createElement('div');
  container.style.cssText =
    'position:absolute;inset:0;background:linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%);';

  const components = new OBC.Components();
  const world = components
    .get(OBC.Worlds)
    .create<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBC.SimpleRenderer>();
  world.scene = new OBC.SimpleScene(components);
  world.renderer = new OBC.SimpleRenderer(components, container, profile.rendererOptions);
  world.camera = new OBC.OrthoPerspectiveCamera(components);
  world.scene.setup({
    backgroundColor: new THREE.Color(0xf1f3f5),
    ambientLight: { color: new THREE.Color(0xffffff), intensity: 1.2 },
    directionalLight: {
      color: new THREE.Color(0xffffff),
      intensity: 1.6,
      position: new THREE.Vector3(8, 12, 10),
    },
  });
  const grid = new THREE.GridHelper(100, 100, 0xc3cbd3, 0xd9dee3);
  grid.name = 'engineering-reference-grid';
  const gridMaterial = grid.material;
  if (Array.isArray(gridMaterial)) {
    gridMaterial.forEach((material) => {
      material.transparent = true;
      material.opacity = 0.38;
    });
  } else {
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.38;
  }
  world.scene.three.add(grid);
  for (const light of world.scene.directionalLights?.values?.() ?? []) {
    light.castShadow = profile.shadows;
    if (profile.shadows) {
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.near = 0.1;
      light.shadow.camera.far = 150;
      light.shadow.bias = -0.00015;
    }
  }

  const gl = world.renderer.three;
  gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.05;
  gl.shadowMap.enabled = profile.shadows;
  gl.shadowMap.type = THREE.PCFSoftShadowMap;
  gl.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, Math.min(2, profile.maxPixelRatio)));
  world.scene.three.background = null;
  components.init();

  const fragments = components.get(OBC.FragmentsManager);
  const ifcLoader = components.get(OBC.IfcLoader);
  let sequence = 0;
  let initPromise: Promise<void> | null = null;

  const init = (): Promise<void> =>
    (initPromise ??= (async () => {
      if (!fragments.initialized) fragments.init(WORKER_URL);
      await ifcLoader.setup({ autoSetWasm: false, wasm: { path: WASM_DIR, absolute: true } });
      world.camera.controls.addEventListener('update', () => fragments.core.update());
      // Only synchronous calls here: the worker may not know the model yet.
      fragments.list.onItemSet.add(({ value: model }) => {
        model.useCamera(world.camera.three);
        model.getClippingPlanesEvent = () => Array.from(world.renderer!.three.clippingPlanes);
        if (profile.drawCallBudget !== null) model.graphicsQuality = 0;
        world.scene.three.add(model.object);
      });
    })().catch((error) => {
      initPromise = null; // let Retry run setup again
      throw error;
    }));

  let activeIfcModel: Awaited<ReturnType<typeof ifcLoader.load>> | null = null;

  const fitToModel = async (targetModel?: Awaited<ReturnType<typeof ifcLoader.load>> | null) => {
    const model = targetModel ?? activeIfcModel ?? loader.model;
    if (!model) return;
    const box = model.box && !model.box.isEmpty()
      ? model.box
      : new THREE.Box3().setFromObject(model.object);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    if (sphere.radius <= 0 || !Number.isFinite(sphere.radius)) return;
    const cam = world.camera.three;
    const neededFar = Math.max(2000, sphere.radius * 20);
    if (cam.far < neededFar) {
      cam.far = neededFar;
      cam.near = Math.max(0.05, sphere.radius * 0.0005);
      cam.updateProjectionMatrix();
    }
    await world.camera.controls.fitToSphere(sphere, false);
    await fragments.core.update(true);
  };

  const loader = createModelLoader({
    async load(path: string) {
      await init();
      const response = await fetch(path);
      if (!response.ok) throw new Error(`IFC download failed (${response.status}): ${path}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return ifcLoader.load(bytes, true, `ifc-${++sequence}`);
    },
    async dispose(model) {
      await fragments.core.disposeModel(model.modelId);
    },
    async onSwap(_model, isFirst) {
      // A replacement model keeps the user's camera; only the first one is framed.
      if (isFirst) await fitToModel();
      await fragments.core.update(true);
    },
  });

  const loadIfcBytes = async (bytes: Uint8Array, name = 'import.ifc') => {
    await init();
    if (activeIfcModel) {
      try {
        await fragments.core.disposeModel(activeIfcModel.modelId);
      } catch {}
      activeIfcModel = null;
    }
    if (loader.model && loader.model !== activeIfcModel) {
      try {
        await fragments.core.disposeModel(loader.model.modelId);
      } catch {}
    }
    const modelId = `ifc-${++sequence}-${name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const model = await ifcLoader.load(bytes, true, modelId);
    activeIfcModel = model;
    await fragments.core.update(true);
    await fitToModel(model);
    let itemCount = 0;
    try {
      const ids = await model.getItemsIdsWithGeometry();
      itemCount = ids.length;
    } catch {
      itemCount = model.object?.children?.length ?? 0;
    }
    return { model, itemCount };
  };

  const hasLoadedIfc = () => Boolean(activeIfcModel || loader.model);

  return { components, world, fragments, container, profile, loader, fitToModel, loadIfcBytes, hasLoadedIfc };
}

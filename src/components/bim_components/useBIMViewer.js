import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import * as OBC from '../interop/compat/thatOpenComponents';
import { bimEngineStatus } from '../interop/compat/thatOpenComponents';

const PUBLIC_URL = (typeof process !== 'undefined' && process.env && process.env.PUBLIC_URL) || '';
const WORKER_URL = `${PUBLIC_URL}/thatopen/thatopen-fragments-worker.mjs`;
const WASM_PATH = `${PUBLIC_URL}/thatopen/`;

/**
 * Initialise a ThatOpen Components 3.3.3 Simple World inside `containerRef`
 * and expose IFC loading + fragment access.
 *
 * @param {React.RefObject<HTMLElement>} containerRef
 * @returns {{
 *   world: object|null,
 *   components: object|null,
 *   fragments: object|null,
 *   loadIFC: (source: File|ArrayBuffer|Uint8Array|string, name?: string) => Promise<object|null>,
 *   isLoading: boolean,
 *   loadError: string|null,
 * }}
 */
export function useBIMViewer(containerRef) {
  const [world, setWorld] = useState(null);
  const [components, setComponents] = useState(null);
  const [fragments, setFragments] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const engineRef = useRef({
    components: null,
    world: null,
    fragments: null,
    loader: null,
    model: null,
    resizeObserver: null,
    disposed: false,
  });

  useEffect(() => {
    const container = containerRef?.current;
    if (!container) return undefined;

    const status = bimEngineStatus();
    if (!status.available) {
      setLoadError(status.reason || 'ThatOpen Components engine is unavailable.');
      return undefined;
    }

    const state = engineRef.current;
    state.disposed = false;
    let cancelled = false;

    async function init() {
      try {
        const comps = new OBC.Components();
        const worlds = comps.get(OBC.Worlds);
        const w = worlds.create();
        w.scene = new OBC.SimpleScene(comps);
        w.renderer = new OBC.SimpleRenderer(comps, container);
        w.camera = new OBC.SimpleCamera(comps);

        comps.init();
        w.scene.setup?.();
        await w.camera.controls?.setLookAt?.(10, 8, 10, 0, 0, 0);

        const frags = comps.get(OBC.FragmentsManager);
        frags.init(WORKER_URL);

        const loader = comps.get(OBC.IfcLoader);
        loader.settings.autoSetWasm = false;
        loader.settings.wasm = { path: WASM_PATH, absolute: true };
        await loader.setup();

        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect;
            if (!rect || rect.width <= 0 || rect.height <= 0) return;
            try {
              w.renderer?.resize?.(new THREE.Vector2(rect.width, rect.height));
              w.camera?.updateAspect?.();
            } catch {
              /* ignore resize race during teardown */
            }
          });
          ro.observe(container);
          state.resizeObserver = ro;
        }

        if (cancelled || state.disposed) {
          comps.dispose?.();
          return;
        }

        state.components = comps;
        state.world = w;
        state.fragments = frags;
        state.loader = loader;

        setComponents(comps);
        setWorld(w);
        setFragments(frags);
        setLoadError(null);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err?.message || 'Failed to initialise ThatOpen BIM viewer.');
        }
      }
    }

    init();

    return () => {
      cancelled = true;
      state.disposed = true;
      try {
        state.resizeObserver?.disconnect();
      } catch {
        /* ignore */
      }
      try {
        state.components?.dispose?.();
      } catch {
        /* ignore */
      }
      state.components = null;
      state.world = null;
      state.fragments = null;
      state.loader = null;
      state.model = null;
      state.resizeObserver = null;
    };
  }, [containerRef]);

  const loadIFC = useCallback(async (source, name = 'model.ifc') => {
    const state = engineRef.current;
    if (!state.loader || !state.world || !state.fragments) {
      const msg = 'BIM viewer is not ready yet.';
      setLoadError(msg);
      return null;
    }

    setIsLoading(true);
    setLoadError(null);

    try {
      let bytes;
      let modelName = name;
      if (typeof source === 'string') {
        const res = await fetch(source);
        if (!res.ok) throw new Error(`HTTP ${res.status} loading IFC from ${source}`);
        bytes = new Uint8Array(await res.arrayBuffer());
        modelName = source.split('/').pop()?.split('?')[0] || name;
      } else if (source instanceof Uint8Array) {
        bytes = source;
      } else if (source instanceof ArrayBuffer) {
        bytes = new Uint8Array(source);
      } else if (source && typeof source.arrayBuffer === 'function') {
        bytes = new Uint8Array(await source.arrayBuffer());
        modelName = source.name || name;
      } else {
        throw new Error('Unsupported IFC input; pass a File, ArrayBuffer, Uint8Array, or URL.');
      }

      if (state.model?.object) {
        state.world.scene.three.remove(state.model.object);
        state.model.dispose?.();
        state.model = null;
      }

      const model = await state.loader.load(bytes, true, modelName);
      if (state.disposed) {
        model?.dispose?.();
        return null;
      }

      if (model?.object) {
        state.world.scene.three.add(model.object);
      }
      if (model && state.fragments.list?.set) {
        state.fragments.list.set(model.modelId || modelName, model);
      }
      if (typeof model?.useCamera === 'function' && state.world.camera?.three) {
        model.useCamera(state.world.camera.three);
      }
      if (typeof state.world.camera?.fitToItems === 'function') {
        await state.world.camera.fitToItems();
      }

      state.model = model;
      return model;
    } catch (err) {
      const msg = err?.message || 'Failed to load IFC model.';
      setLoadError(msg);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, []);

  return { world, components, fragments, loadIFC, isLoading, loadError };
}

export default useBIMViewer;

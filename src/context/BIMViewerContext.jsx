// Single shared ThatOpen Components + SimpleWorld instance for entire app.
// All consumers get the same initialized world — no second WebGLRenderer ever created.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import * as OBC from '../components/interop/compat/thatOpenComponents';
import { bimEngineStatus } from '../components/interop/compat/thatOpenComponents';

const PUBLIC_URL = (typeof process !== 'undefined' && process.env && process.env.PUBLIC_URL) || '';
const WORKER_URL = `${PUBLIC_URL}/thatopen/thatopen-fragments-worker.mjs`;
const WASM_PATH = `${PUBLIC_URL}/thatopen/`;

const BIMViewerContext = createContext(null);

export function BIMViewerProvider({ children }) {
  const componentsRef = useRef(null);
  const worldRef = useRef(null);
  const fragmentsRef = useRef(null);
  const loaderRef = useRef(null);
  const modelRef = useRef(null);
  const canvasRef = useRef(null);
  const stagingRef = useRef(null);
  const hostElRef = useRef(null);
  const loadedUrlRef = useRef(null);
  const initPromiseRef = useRef(null);
  const unmountedRef = useRef(false);
  const contextLostCleanupRef = useRef(null);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const engineStatus = bimEngineStatus();

  const disposeViewer = useCallback(() => {
    initPromiseRef.current = null;
    try {
      contextLostCleanupRef.current?.();
    } catch (_) {}
    contextLostCleanupRef.current = null;
    try {
      if (modelRef.current && worldRef.current?.scene?.three) {
        worldRef.current.scene.three.remove(modelRef.current.object);
      }
      modelRef.current?.dispose?.();
    } catch (_) {}
    try {
      worldRef.current?.dispose?.();
      componentsRef.current?.dispose?.();
    } catch (_) {}
    componentsRef.current = null;
    worldRef.current = null;
    fragmentsRef.current = null;
    loaderRef.current = null;
    modelRef.current = null;
    canvasRef.current = null;
    loadedUrlRef.current = null;
    if (hostElRef.current && hostElRef.current.parentNode) {
      hostElRef.current.parentNode.removeChild(hostElRef.current);
    }
    hostElRef.current = null;
    if (!unmountedRef.current) {
      setReady(false);
    }
  }, []);

  const ensureInitialized = useCallback(async () => {
    if (componentsRef.current && worldRef.current && loaderRef.current) {
      return true;
    }
    if (!engineStatus.available) {
      const msg = engineStatus.reason || 'ThatOpen Components engine is unavailable.';
      setError(msg);
      return false;
    }
    if (initPromiseRef.current) {
      return initPromiseRef.current;
    }

    initPromiseRef.current = (async () => {
      const hostEl = document.createElement('div');
      hostEl.style.width = '100%';
      hostEl.style.height = '100%';
      hostEl.style.position = 'relative';
      hostElRef.current = hostEl;
      if (stagingRef.current) {
        stagingRef.current.appendChild(hostEl);
      }

      try {
        const components = new OBC.Components();
        if (!components.get) {
          throw new Error('@thatopen/components returned no component container');
        }

        const worlds = components.get(OBC.Worlds);
        const world = worlds.create();
        world.scene = new OBC.SimpleScene(components);
        world.renderer = new OBC.SimpleRenderer(components, hostEl);
        world.camera = new OBC.SimpleCamera(components);

        components.init();
        world.scene.setup?.();

        await world.camera.controls?.setLookAt?.(8, 6, 8, 0, 0, 0);

        const fragments = components.get(OBC.FragmentsManager);
        fragments.init(WORKER_URL);

        const loader = components.get(OBC.IfcLoader);
        loader.settings.autoSetWasm = false;
        loader.settings.wasm = { path: WASM_PATH, absolute: true };
        await loader.setup();

        if (unmountedRef.current) {
          try {
            world.dispose?.();
            components.dispose?.();
          } catch (_) {}
          return false;
        }

        const canvas = world.renderer?.three?.domElement || null;
        if (canvas) {
          const onLost = (ev) => {
            ev.preventDefault();
            if (!unmountedRef.current) {
              setError('3D BIM WebGL context was lost due to GPU memory pressure. Re-open the viewer to recover.');
            }
          };
          const onRestored = () => {
            if (!unmountedRef.current) {
              setError(null);
            }
          };
          canvas.addEventListener('webglcontextlost', onLost, false);
          canvas.addEventListener('webglcontextrestored', onRestored, false);
          contextLostCleanupRef.current = () => {
            canvas.removeEventListener('webglcontextlost', onLost, false);
            canvas.removeEventListener('webglcontextrestored', onRestored, false);
          };
        }

        componentsRef.current = components;
        worldRef.current = world;
        fragmentsRef.current = fragments;
        loaderRef.current = loader;
        canvasRef.current = canvas;
        setError(null);
        setReady(true);
        return true;
      } catch (e) {
        if (!unmountedRef.current) {
          setError(e?.message || String(e));
        }
        initPromiseRef.current = null;
        return false;
      }
    })();

    return initPromiseRef.current;
  }, [engineStatus.available, engineStatus.reason]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      disposeViewer();
    };
  }, [disposeViewer]);

  const attachContainer = useCallback((containerEl) => {
    if (!containerEl) return () => {};
    let detached = false;
    let ro = null;

    const mountHost = () => {
      const hostEl = hostElRef.current;
      if (!hostEl || detached) return;
      containerEl.appendChild(hostEl);

      const syncSize = () => {
        const world = worldRef.current;
        if (!world) return;
        const w = containerEl.clientWidth;
        const h = containerEl.clientHeight;
        if (w <= 0 || h <= 0) return;
        try {
          world.renderer?.resize?.(new THREE.Vector2(w, h));
          world.camera?.updateAspect?.();
        } catch (_) {
          /* ignore resize race during teardown */
        }
      };

      syncSize();
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver((entries) => {
          const rect = entries[0]?.contentRect;
          if (!rect || rect.width <= 0 || rect.height <= 0) return;
          syncSize();
        });
        ro.observe(containerEl);
      }
    };

    ensureInitialized().then((ok) => {
      if (ok && !detached) {
        mountHost();
      }
    });

    return () => {
      detached = true;
      ro?.disconnect?.();
      const hostEl = hostElRef.current;
      if (hostEl && stagingRef.current && hostEl.parentNode === containerEl) {
        stagingRef.current.appendChild(hostEl);
      }
    };
  }, [ensureInitialized]);

  const loadIFC = useCallback(async (source, name = 'model.ifc') => {
    const ok = await ensureInitialized();
    const loader = loaderRef.current;
    const world = worldRef.current;
    const fragments = fragmentsRef.current;
    if (!ok || !loader || !world) {
      throw new Error('BIM engine failed to initialize');
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      let data;
      let resolvedName = name;
      if (typeof source === 'string') {
        const response = await fetch(source);
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${source}`);
        data = new Uint8Array(await response.arrayBuffer());
        resolvedName = source.split('/').pop()?.split('?')[0] || name;
        loadedUrlRef.current = source;
      } else if (source instanceof Uint8Array) {
        data = source;
        loadedUrlRef.current = null;
      } else if (source instanceof ArrayBuffer) {
        data = new Uint8Array(source);
        loadedUrlRef.current = null;
      } else if (source && typeof source.arrayBuffer === 'function') {
        data = new Uint8Array(await source.arrayBuffer());
        resolvedName = source.name || name;
        loadedUrlRef.current = null;
      } else {
        throw new Error('Unsupported IFC source');
      }

      if (!data.byteLength) throw new Error('the IFC file is empty');

      const model = await loader.load(data, true, resolvedName);
      if (!model) throw new Error('the IFC loader returned no model');

      if (modelRef.current) {
        try {
          world.scene.three.remove(modelRef.current.object);
          await fragments?.list?.delete?.(modelRef.current.modelId);
          modelRef.current.dispose?.();
        } catch (_) {
          /* best effort */
        }
      }

      world.scene.three.add(model.object);
      modelRef.current = model;
      try {
        fragments?.list?.set?.(model.modelId ?? resolvedName, model);
      } catch (_) {}

      try {
        await world.camera.fitToItems?.();
      } catch (_) {}

      return model;
    } catch (err) {
      const msg = err?.message || String(err);
      setLoadError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [ensureInitialized]);

  return (
    <BIMViewerContext.Provider
      value={{
        components: componentsRef,
        world: worldRef,
        fragments: fragmentsRef,
        loader: loaderRef,
        model: modelRef,
        canvasRef,
        loadedUrlRef,
        ready,
        error,
        isLoading,
        loadError,
        engineStatus,
        workerUrl: WORKER_URL,
        wasmPath: WASM_PATH,
        ensureInitialized,
        disposeViewer,
        attachContainer,
        loadIFC,
      }}
    >
      {children}
      <div ref={stagingRef} className="hidden" aria-hidden="true" />
    </BIMViewerContext.Provider>
  );
}

export function useBIMContext() {
  const ctx = useContext(BIMViewerContext);
  if (!ctx) throw new Error('useBIMContext must be used inside BIMViewerProvider');
  return ctx;
}

export default BIMViewerContext;

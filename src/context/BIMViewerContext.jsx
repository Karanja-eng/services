// Single shared ThatOpen Components + SimpleWorld instance for entire app.
// All consumers get the same initialized world — no second WebGLRenderer ever created.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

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

  const [engineStatus, setEngineStatus] = useState({ available: true, reason: null });

  const disposeViewer = useCallback(() => {
    initPromiseRef.current = null;
    try {
      contextLostCleanupRef.current?.();
    } catch (_) {}
    contextLostCleanupRef.current = null;
    // KEEP_ALIVE: ViewportHost owns the single WebGLRenderer; never dispose it on component unmount.
    componentsRef.current = null;
    worldRef.current = null;
    fragmentsRef.current = null;
    loaderRef.current = null;
    modelRef.current = null;
    canvasRef.current = null;
    loadedUrlRef.current = null;
    hostElRef.current = null;
    if (!unmountedRef.current) {
      setReady(false);
    }
  }, []);

  const ensureInitialized = useCallback(async () => {
    if (componentsRef.current && worldRef.current && loaderRef.current) {
      return true;
    }
    if (initPromiseRef.current) {
      return initPromiseRef.current;
    }

    initPromiseRef.current = (async () => {
      try {
        const [{ bimEngineStatus }, { getViewportHost }] = await Promise.all([
          import('../components/interop/compat/thatOpenComponents'),
          import('../bim/ViewportHost'),
        ]);
        const status = bimEngineStatus();
        setEngineStatus(status);
        if (!status.available) {
          const msg = status.reason || 'ThatOpen Components engine is unavailable.';
          setError(msg);
          initPromiseRef.current = null;
          return false;
        }
        const host = getViewportHost();
        const v = host.viewer;
        hostElRef.current = v.container;
        componentsRef.current = v.components;
        worldRef.current = v.world;
        fragmentsRef.current = v.fragments;
        loaderRef.current = v.ifcLoader;
        canvasRef.current = v.world.renderer?.three?.domElement || null;

        try {
          if (!v.fragments.initialized) v.fragments.init(WORKER_URL);
        } catch (_) {}

        try {
          v.ifcLoader.settings.autoSetWasm = false;
          v.ifcLoader.settings.wasm = { path: WASM_PATH, absolute: true };
          await v.ifcLoader.setup?.();
        } catch (_) {}

        if (unmountedRef.current) return false;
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
  }, []);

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
    let unmountHost = null;

    ensureInitialized().then((ok) => {
      if (ok && !detached) {
        import('../bim/ViewportHost').then(({ getViewportHost }) => {
          if (!detached) unmountHost = getViewportHost().mount(containerEl);
        });
      }
    });

    return () => {
      detached = true;
      unmountHost?.();
      unmountHost = null;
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

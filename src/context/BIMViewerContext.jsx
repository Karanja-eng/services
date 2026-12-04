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

  const [ready, setReady] = useState(false);
  const [error, setError] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const engineStatus = bimEngineStatus();

  useEffect(() => {
    if (componentsRef.current) return undefined;
    if (!engineStatus.available) {
      setError(engineStatus.reason || 'ThatOpen Components engine is unavailable.');
      return undefined;
    }

    let cancelled = false;
    const hostEl = document.createElement('div');
    hostEl.style.width = '100%';
    hostEl.style.height = '100%';
    hostEl.style.position = 'relative';
    hostElRef.current = hostEl;
    if (stagingRef.current) {
      stagingRef.current.appendChild(hostEl);
    }

    async function init() {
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

        if (cancelled) {
          try {
            world.dispose?.();
            components.dispose?.();
          } catch (_) {}
          return;
        }

        componentsRef.current = components;
        worldRef.current = world;
        fragmentsRef.current = fragments;
        loaderRef.current = loader;
        canvasRef.current = world.renderer?.three?.domElement || null;
        setReady(true);
      } catch (e) {
        if (!cancelled) {
          setError(e?.message || String(e));
        }
      }
    }

    init();

    return () => {
      cancelled = true;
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
      if (hostElRef.current && hostElRef.current.parentNode) {
        hostElRef.current.parentNode.removeChild(hostElRef.current);
      }
      hostElRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const attachContainer = useCallback((containerEl) => {
    const hostEl = hostElRef.current;
    if (!containerEl || !hostEl) return () => {};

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
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        syncSize();
      });
      ro.observe(containerEl);
    }

    return () => {
      ro?.disconnect?.();
      if (stagingRef.current && hostEl.parentNode === containerEl) {
        stagingRef.current.appendChild(hostEl);
      }
    };
  }, []);

  const loadIFC = useCallback(async (source, name = 'model.ifc') => {
    const loader = loaderRef.current;
    const world = worldRef.current;
    const fragments = fragmentsRef.current;
    if (!loader || !world) {
      throw new Error('BIM engine is not initialized yet');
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
  }, []);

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

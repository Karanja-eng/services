import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { useMLightCAD } from '../bim_components/useMLightCAD';

/**
 * Unified borderless MLightCAD 2D viewport wrapper for BIMViewport.
 * Exposes an adapter-compatible event emitter & entity API on ref and via onReady(mlightInstance).
 */
const MLightCADCanvas = forwardRef(function MLightCADCanvas(
  { onReady, onEntityCreated, onEntityModified, onEntityDeleted },
  ref
) {
  const containerRef = useRef(null);
  const { isReady, initError, managerRef, fitToView } = useMLightCAD(containerRef, null);
  const listenersRef = useRef(new Map()); // event -> Set<fn>
  const entitiesRef = useRef(new Map());  // id -> entity

  const emit = (event, payload) => {
    const fns = listenersRef.current.get(event);
    if (fns) {
      fns.forEach((fn) => {
        try { fn(payload); } catch (_) {}
      });
    }
    if (event === 'entity:created') onEntityCreated?.(payload);
    else if (event === 'entity:modified') onEntityModified?.(payload);
    else if (event === 'entity:deleted') onEntityDeleted?.(payload);
  };

  const bridge = useMemo(() => ({
    on(event, fn) {
      if (!listenersRef.current.has(event)) listenersRef.current.set(event, new Set());
      listenersRef.current.get(event).add(fn);
    },
    off(event, fn) {
      listenersRef.current.get(event)?.delete(fn);
    },
    emit,
    addEntity(entity) {
      const id = entity?.id || `ml_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const stored = { ...entity, id };
      entitiesRef.current.set(id, stored);
      if (!stored._fromBIMCore) emit('entity:created', stored);
      return stored;
    },
    updateEntity(id, entity) {
      const stored = { ...entitiesRef.current.get(id), ...entity, id };
      entitiesRef.current.set(id, stored);
      if (!stored._fromBIMCore) emit('entity:modified', stored);
      return stored;
    },
    deleteEntity(id) {
      entitiesRef.current.delete(id);
      emit('entity:deleted', id);
    },
    getEntities() {
      return Array.from(entitiesRef.current.values());
    },
    getManager() {
      return managerRef.current;
    },
    setElements(elements = []) {
      const next = new Map();
      for (const el of elements) {
        for (const ent of el.entities || []) {
          const id = ent.id ?? ent.handle ?? el.id;
          next.set(id, { ...ent, id, layer: el.layer || ent.layer || '0', _fromBIMCore: true });
        }
      }
      entitiesRef.current = next;
    },
    setViewTransform() {
      // View transform is tracked for 2D plan/section/elevation projection
    },
    resize() {
      fitToView?.();
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  useImperativeHandle(ref, () => bridge, [bridge]);

  useEffect(() => {
    // Notify parent as soon as MLightCAD manager is ready (or fallback bridge if headless)
    if (isReady || initError) {
      if (typeof window !== 'undefined') {
        window.__FUNDI_MLIGHT__ = bridge;
      }
      onReady?.(bridge);
    }
  }, [isReady, initError, bridge, onReady]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        border: 'none',
        margin: 0,
        padding: 0,
        position: 'relative',
      }}
    />
  );
});

export default MLightCADCanvas;

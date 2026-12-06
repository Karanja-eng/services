/**
 * BIMViewport — master canvas container.
 *
 * Both canvases mount ONCE and are never unmounted; only CSS `display` toggles,
 * so WebGL contexts survive tab switches.
 *
 * ASSUMED canvas APIs (adjust the adapter calls in `syncActiveCanvas` if yours differ).
 * All calls are optional-chained, so a missing method is skipped instead of crashing:
 *   MLightCADCanvas  (forwardRef) handle:
 *     setViewTransform({ matrix4x4, clipPlane, projectionType, farDistance })
 *     setElements([{ id, type, layer, selected, entities }])   // must be idempotent by entity id
 *     resize()
 *   MLightCADCanvas props: onEntityCreated(entity) / onEntityModified(entity) / onEntityDeleted(entityOrId)
 *     where an entity carries a stable `id` (or `handle`).
 *   ThatOpenCanvas (forwardRef) handle:
 *     setElements(BIMElement[])   resize()
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { useBIMEvent, uuid } from './BIMCore';
import { MLightCADAdapter } from './MLightCADAdapter';
import { ThatOpenAdapter } from './ThatOpenAdapter';

import MLightCADCanvas from '../components/canvas/MLightCADCanvas';
import ThatOpenCanvas from '../components/canvas/ThatOpenCanvas';

const TWO_D_TYPES = ['plan', 'section', 'elevation', 'interior_elevation', 'detail'];
const VIEW_EVENTS = ['view:activated', 'view:updated', 'view:removed', 'project:reset'];
const MODEL_EVENTS = ['element:added', 'element:updated', 'element:removed', 'storey:added', 'project:reset'];

/* ───────────────────────── view transform maths ───────────────────────── */

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const unit = (v) => {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

/** Column-major 4x4 world→view matrix (three.js layout). Camera looks along `forward`. */
function lookAtMatrix(eye, forward, upHint = { x: 0, y: 0, z: 1 }) {
  const f = unit(forward);
  let up = unit(upHint);
  if (Math.abs(dot(f, up)) > 0.999) up = { x: 0, y: 1, z: 0 };
  const r = unit(cross(f, up));
  const u = cross(r, f);
  return [
    r.x, u.x, -f.x, 0,
    r.y, u.y, -f.y, 0,
    r.z, u.z, -f.z, 0,
    -dot(r, eye), -dot(u, eye), dot(f, eye), 1,
  ];
}

// Direction the camera LOOKS for an exterior elevation of each face (viewer stands outside).
const EXTERIOR_LOOK = {
  N: { x: 0, y: -1, z: 0 },
  S: { x: 0, y: 1, z: 0 },
  E: { x: -1, y: 0, z: 0 },
  W: { x: 1, y: 0, z: 0 },
};
// Interior elevation: viewer stands inside the room facing that wall.
const INTERIOR_LOOK = {
  N: { x: 0, y: 1, z: 0 },
  S: { x: 0, y: -1, z: 0 },
  E: { x: 1, y: 0, z: 0 },
  W: { x: -1, y: 0, z: 0 },
};

function boundsFrame(bounds, look) {
  const b = bounds || {};
  const c = {
    x: ((b.minX ?? 0) + (b.maxX ?? 0)) / 2,
    y: ((b.minY ?? 0) + (b.maxY ?? 0)) / 2,
    z: ((b.minZ ?? 0) + (b.maxZ ?? 0)) / 2,
  };
  const extent = Math.max(
    (b.maxX ?? 0) - (b.minX ?? 0),
    (b.maxY ?? 0) - (b.minY ?? 0),
    (b.maxZ ?? 0) - (b.minZ ?? 0),
    0,
  );
  const dist = extent + 1000;
  const f = unit(look);
  return { x: c.x - f.x * dist, y: c.y - f.y * dist, z: c.z - f.z * dist };
}

/**
 * Returns { matrix4x4, clipPlane, projectionType, farDistance }.
 * clipPlane uses the three.js convention: points with dot(normal,p)+constant >= 0 are KEPT.
 *  - plan:       top-down ortho (identity), keeps everything below storey cutZ
 *  - section:    looks along the plane normal, keeps everything at/beyond the plane
 *  - elevation:  front-on ortho facing N/S/E/W, no clip
 */
export function computeViewTransform(viewDef) {
  const cfg = viewDef?.config || {};
  switch (viewDef?.type) {
    case 'plan': {
      const cutZ = Number.isFinite(cfg.cutZ) ? cfg.cutZ : 1200;
      return {
        matrix4x4: [...IDENTITY],
        clipPlane: { normal: { x: 0, y: 0, z: -1 }, constant: cutZ },
        projectionType: 'orthographic',
        farDistance: null,
      };
    }
    case 'section': {
      const plane = cfg.plane || { point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } };
      let n = unit(plane.normal);
      if (cfg.direction === 'backward') n = { x: -n.x, y: -n.y, z: -n.z };
      const p = plane.point;
      return {
        matrix4x4: lookAtMatrix(p, n),
        clipPlane: { normal: n, constant: -dot(n, p) },
        projectionType: 'orthographic',
        farDistance: Number(cfg.depth) > 0 ? Number(cfg.depth) : null,
      };
    }
    case 'elevation': {
      const look = EXTERIOR_LOOK[cfg.face] || EXTERIOR_LOOK.N;
      return {
        matrix4x4: lookAtMatrix(boundsFrame(cfg.bounds, look), look),
        clipPlane: null,
        projectionType: 'orthographic',
        farDistance: null,
      };
    }
    case 'interior_elevation': {
      const look = INTERIOR_LOOK[cfg.face] || INTERIOR_LOOK.N;
      return {
        matrix4x4: lookAtMatrix(boundsFrame(cfg.bounds, look), look),
        clipPlane: null,
        projectionType: 'orthographic',
        farDistance: null,
      };
    }
    case '3d':
      return { matrix4x4: [...IDENTITY], clipPlane: null, projectionType: 'perspective', farDistance: null };
    default: // detail: top-down, unclipped
      return { matrix4x4: [...IDENTITY], clipPlane: null, projectionType: 'orthographic', farDistance: null };
  }
}

/* ───────────────────────────── component ───────────────────────────── */

const entityKey = (e) => (e && typeof e === 'object' ? (e.id ?? e.handle ?? null) : e ?? null);

const toCanvasPayload = (el) => ({
  id: el.id,
  type: el.type,
  layer: el.layer,
  selected: el.selected,
  entities: el.geometry2D?.entities || [],
});

export function BIMViewport({ className, style }) {
  const core = useBIMEvent(VIEW_EVENTS);
  const rootRef = useRef(null);
  const mlightRef = useRef(null);
  const thatOpenRef = useRef(null);
  const mlightAdapterRef = useRef(null);
  const toAdapterRef = useRef(null);
  const kindRef = useRef(null); // '2d' | '3d' | null — what is currently visible
  const syncingRef = useRef(false);
  const entityIndex = useRef(new Map()); // canvas entity id -> BIMElement id
  const syncRaf = useRef(0);

  const activeView = core.getActiveView();
  const is2D = !!activeView && TWO_D_TYPES.includes(activeView.type);
  const is3D = !!activeView && activeView.type === '3d';
  kindRef.current = is2D ? '2d' : is3D ? '3d' : null;

  const resizeVisible = useCallback(() => {
    const target = kindRef.current === '2d' ? mlightRef.current
      : kindRef.current === '3d' ? thatOpenRef.current : null;
    if (target?.resize) target.resize();
    else window.dispatchEvent(new Event('resize')); // fallback for canvases that listen on window
  }, []);

  const syncActiveCanvas = useCallback(() => {
    const view = core.getActiveView();
    if (!view) return;
    syncingRef.current = true;
    try {
      const elements = core.getElementsForView(view);
      if (TWO_D_TYPES.includes(view.type)) {
        const canvas = mlightRef.current;
        if (!canvas) return;
        const index = new Map();
        elements.forEach((el) => {
          (el.geometry2D?.entities || []).forEach((ent) => {
            const k = entityKey(ent);
            if (k != null) index.set(k, el.id);
          });
        });
        entityIndex.current = index;
        canvas.setViewTransform?.(computeViewTransform(view));
        canvas.setElements?.(elements.map(toCanvasPayload));
      } else if (view.type === '3d') {
        thatOpenRef.current?.setElements?.(elements);
      }
    } finally {
      syncingRef.current = false;
    }
  }, [core]);

  const scheduleSync = useCallback(() => {
    cancelAnimationFrame(syncRaf.current);
    syncRaf.current = requestAnimationFrame(syncActiveCanvas);
  }, [syncActiveCanvas]);

  // Resize first (a display:none canvas has no size), then sync content.
  useEffect(() => {
    const raf = requestAnimationFrame(resizeVisible);
    return () => cancelAnimationFrame(raf);
  }, [is2D, is3D, resizeVisible]);

  useEffect(() => { scheduleSync(); }, [activeView, scheduleSync]);

  useEffect(() => {
    MODEL_EVENTS.forEach((e) => core.on(e, scheduleSync));
    return () => {
      MODEL_EVENTS.forEach((e) => core.off(e, scheduleSync));
      cancelAnimationFrame(syncRaf.current);
    };
  }, [core, scheduleSync]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => resizeVisible());
    ro.observe(el);
    return () => ro.disconnect();
  }, [resizeVisible]);

  /* ── MLightCAD → BIMCore ── */

  const onEntityCreated = useCallback((entity) => {
    if (syncingRef.current || !entity) return;
    const key = entityKey(entity);
    if (key != null && entityIndex.current.has(key)) return; // already known
    const view = core.getActiveView();
    const storey = view?.type === 'plan' ? view.config.storey : core.storeys[0];
    const id = uuid();
    if (key != null) entityIndex.current.set(key, id);
    core.addElement({
      id,
      type: 'generic',
      storey,
      layer: entity.layer || '0',
      geometry2D: { entities: [entity] },
    });
  }, [core]);

  const onEntityModified = useCallback((entity) => {
    if (syncingRef.current || !entity) return;
    const key = entityKey(entity);
    const elementId = key != null ? entityIndex.current.get(key) : null;
    const el = elementId ? core.elements.get(elementId) : null;
    if (!el) return;
    core.updateElement(el.id, {
      geometry2D: {
        ...el.geometry2D,
        entities: (el.geometry2D?.entities || []).map((e) => (entityKey(e) === key ? entity : e)),
      },
    });
  }, [core]);

  const onEntityDeleted = useCallback((entityOrId) => {
    if (syncingRef.current || entityOrId == null) return;
    const key = entityKey(entityOrId);
    const elementId = key != null ? entityIndex.current.get(key) : null;
    const el = elementId ? core.elements.get(elementId) : null;
    entityIndex.current.delete(key);
    if (!el) return;
    const remaining = (el.geometry2D?.entities || []).filter((e) => entityKey(e) !== key);
    if (remaining.length) core.updateElement(el.id, { geometry2D: { ...el.geometry2D, entities: remaining } });
    else core.removeElement(el.id);
  }, [core]);

  const handleMlightReady = useCallback((mlightInstance) => {
    if (!mlightInstance || mlightAdapterRef.current) return;
    const adapter = new MLightCADAdapter(mlightInstance, core);
    adapter.start();
    mlightAdapterRef.current = adapter;
  }, [core]);

  const handleThatOpenReady = useCallback(async (components) => {
    if (!components || toAdapterRef.current) return;
    const toAdapter = new ThatOpenAdapter(components, core);
    await toAdapter.init();
    toAdapterRef.current = toAdapter;
  }, [core]);

  useEffect(() => () => {
    mlightAdapterRef.current?.stop();
    mlightAdapterRef.current = null;
    toAdapterRef.current?.dispose?.();
    toAdapterRef.current = null;
  }, []);

  return (
    <div
      ref={rootRef}
      className={`bim-viewport${className ? ` ${className}` : ''}`}
      style={{
        position: 'relative',
        flex: 1,
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
        border: 'none',
        background: '#0f1115',
        ...style,
      }}
    >
      {/* Never unmount either canvas — toggle with CSS only. */}
      <div style={{ display: is2D ? 'block' : 'none', width: '100%', height: '100%', overflow: 'hidden' }}>
        <MLightCADCanvas
          ref={mlightRef}
          onReady={handleMlightReady}
          onEntityCreated={onEntityCreated}
          onEntityModified={onEntityModified}
          onEntityDeleted={onEntityDeleted}
        />
      </div>
      <div style={{ display: is3D ? 'block' : 'none', width: '100%', height: '100%', overflow: 'hidden' }}>
        <ThatOpenCanvas ref={thatOpenRef} onReady={handleThatOpenReady} />
      </div>

      {activeView && (
        <div
          style={{
            position: 'absolute',
            top: 10,
            left: 12,
            padding: '3px 8px',
            borderRadius: 4,
            background: 'rgba(17,19,24,.72)',
            color: '#9ca3af',
            font: '12px system-ui, sans-serif',
            pointerEvents: 'none',
          }}
        >
          {activeView.label}
        </div>
      )}
    </div>
  );
}

export default BIMViewport;

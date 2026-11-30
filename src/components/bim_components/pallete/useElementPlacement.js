import { useCallback, useRef } from 'react';

export const PLACEABLE_TYPES = ['column', 'beam', 'slab', 'wall', 'footing'];

const LABEL_PREFIX = { column: 'C', beam: 'B', slab: 'S', wall: 'W', footing: 'F' };

/**
 * Default sizes (world units, metres) and properties per element type.
 * Beam/wall length and slab footprint come from the grid at placement time.
 */
export const ELEMENT_DEFAULTS = {
  column: { width: 0.4, height: 0.4, properties: { material: 'concrete', section: '400x400' } },
  beam: { height: 0.3, properties: { material: 'concrete', section: '300x600' } },
  slab: { properties: { material: 'concrete', thickness: 200 } },
  wall: { height: 0.2, properties: { material: 'concrete', thickness: 200 } },
  footing: { width: 1.5, height: 1.5, properties: { material: 'concrete', depth: 600 } },
};

const EPS = 1e-6;
const same = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < EPS;
const r4 = (v) => Math.round(v * 10000) / 10000;

function uuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Next unused label for a type, e.g. C1, C2, B1. */
export function nextLabel(type, elements) {
  const prefix = LABEL_PREFIX[type] || 'E';
  const re = new RegExp(`^${prefix}(\\d+)$`);
  let max = 0;
  elements.forEach((el) => {
    if (el.type !== type) return;
    const m = re.exec(el.label || '');
    if (m) max = Math.max(max, Number(m[1]));
  });
  return `${prefix}${max + 1}`;
}

/**
 * Build an element (without id/label) for a type at a world point, using the
 * snapper from useGridSnap. Pure, so it can also drive the hover ghost.
 */
export function buildDraft(type, point, snapper, storyId, free = false) {
  const def = ELEMENT_DEFAULTS[type];
  if (!def) return null;
  const { grid } = snapper;
  let x;
  let y;
  let rotation = 0;
  let width = def.width;
  let height = def.height;

  if (type === 'column' || type === 'footing') {
    ({ x, y } = snapper.snapPoint(point, free));
  } else if (type === 'slab') {
    ({ x, y } = snapper.snapCell(point, free));
    width = grid.spacingX;
    height = grid.spacingY;
  } else {
    const edge = snapper.snapEdge(point, free);
    x = edge.x;
    y = edge.y;
    rotation = edge.rotation;
    width = edge.length;
  }

  return {
    type,
    x: r4(x),
    y: r4(y),
    width: r4(width),
    height: r4(height),
    rotation,
    storyId: storyId ?? null,
    properties: { ...def.properties },
  };
}

/**
 * useElementPlacement
 *
 * Owns every mutation of ws.elements for the canvas: placing, moving/editing,
 * rotating and removing. Each mutation calls ws.setElements(nextArray) and then
 * onSave() (deferred one tick so the parent sees the committed state).
 *
 * @param {{ ws: object, onSave?: Function, snapper: object, storyId?: string|null }} args
 * @returns {{
 *   placeAt: (type: string, point: {x:number,y:number}, free?: boolean) => {ok: boolean, element?: object, message?: string},
 *   updateElement: (id: string, patch: object) => boolean,
 *   rotateElement: (id: string) => boolean,
 *   removeElements: (ids: string[]) => boolean,
 *   requestSave: () => void,
 * }}
 */
export default function useElementPlacement({ ws, onSave, snapper, storyId }) {
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const elementsRef = useRef([]);
  elementsRef.current = Array.isArray(ws?.elements) ? ws.elements : [];
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const requestSave = useCallback(() => {
    setTimeout(() => {
      try {
        const out = onSaveRef.current?.();
        if (out && typeof out.catch === 'function') out.catch((err) => console.error('onSave failed', err));
      } catch (err) {
        console.error('onSave failed', err);
      }
    }, 0);
  }, []);

  const commit = useCallback((next) => {
    const w = wsRef.current;
    if (typeof w?.setElements !== 'function') {
      console.error('useElementPlacement: ws.setElements is not available');
      return false;
    }
    elementsRef.current = next;
    w.setElements(next);
    requestSave();
    return true;
  }, [requestSave]);

  const placeAt = useCallback((type, point, free = false) => {
    const draft = buildDraft(type, point, snapper, storyId, free);
    if (!draft) return { ok: false, message: `Unknown element type "${type}".` };
    const current = elementsRef.current;
    const duplicate = current.some((e) => e.type === draft.type
      && (e.storyId ?? null) === draft.storyId
      && same(e.x, draft.x) && same(e.y, draft.y)
      && same(e.rotation, draft.rotation));
    if (duplicate) return { ok: false, message: `A ${type} already exists at that position.` };
    const element = { id: uuid(), ...draft, label: nextLabel(type, current) };
    if (!commit([...current, element])) return { ok: false, message: 'Could not add the element.' };
    return { ok: true, element };
  }, [snapper, storyId, commit]);

  const updateElement = useCallback((id, patch) => {
    const current = elementsRef.current;
    if (!current.some((e) => e.id === id)) return false;
    const { properties, ...rest } = patch;
    return commit(current.map((e) => (e.id === id
      ? { ...e, ...rest, ...(properties ? { properties: { ...e.properties, ...properties } } : null) }
      : e)));
  }, [commit]);

  const rotateElement = useCallback((id) => {
    const el = elementsRef.current.find((e) => e.id === id);
    if (!el) return false;
    const { grid } = snapper;
    if (el.type === 'slab') return updateElement(id, { width: el.height, height: el.width });

    const current = ((Number(el.rotation) || 0) % 360 + 360) % 360;
    const rotation = (current + 90) % 360;
    const patch = { rotation };
    if (el.type === 'beam' || el.type === 'wall') {
      const oldSpan = current % 180 === 90 ? grid.spacingY : grid.spacingX;
      const newSpan = rotation % 180 === 90 ? grid.spacingY : grid.spacingX;
      if (same(el.width, oldSpan)) patch.width = newSpan;
    }
    const c = snapper.snapCenter(el.type, rotation, { x: el.x, y: el.y }, false);
    patch.x = r4(c.x);
    patch.y = r4(c.y);
    return updateElement(id, patch);
  }, [snapper, updateElement]);

  const removeElements = useCallback((ids) => {
    if (!ids?.length) return false;
    const set = new Set(ids);
    const current = elementsRef.current;
    if (!current.some((e) => set.has(e.id))) return false;
    return commit(current.filter((e) => !set.has(e.id)));
  }, [commit]);

  return { placeAt, updateElement, rotateElement, removeElements, requestSave };
}

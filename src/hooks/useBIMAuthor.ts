import { useCallback, useEffect, useRef } from 'react';
import { useDispatch } from 'react-redux';
import { engineeringModelSynced, manifestRefreshRequested } from '../store/bimAuthorActions';
import { syncFailed, syncQueued, syncStarted, syncSucceeded } from '../store/bimAuthorSlice';

/* ------------------------------------------------------------------ types */

export type EntityOp = 'add' | 'modify' | 'delete';

/**
 * Wire format shared with POST /api/bim/sync-canvas. Geometry is in metres:
 *   start/end: [x, y]          (wall, beam)
 *   center:    [x, y]          (column)
 *   vertices:  [[x, y], ...]   (slab, room)
 *   length / area              (optional explicit overrides)
 */
export interface CanvasEntity {
  id: string;
  type: string;
  layer?: string;
  geometry?: Record<string, unknown>;
  properties?: Record<string, unknown>;
}

export interface EntityDelta {
  op: EntityOp;
  entity: CanvasEntity;
}

export interface SyncCanvasResponse {
  updated_views: string[];
  bom_delta: Record<string, Record<string, number>>;
  ignored_entity_ids?: string[];
}

export type Unsubscribe = () => void;

/** Narrow event surface the hook needs; MLightCAD is wrapped by createMLightCadEventSource. */
export interface CadEntityEventSource {
  onEntityAdded(cb: (entity: CanvasEntity) => void): Unsubscribe;
  onEntityModified(cb: (entity: CanvasEntity) => void): Unsubscribe;
  onEntityDeleted(cb: (entity: CanvasEntity) => void): Unsubscribe;
}

/* ---------------------------------------------------- MLightCAD adapter */

type Listener<T> = (args: T) => void;
interface CmEvent<T> {
  addEventListener(l: Listener<T>): void;
  removeEventListener(l: Listener<T>): void;
}
interface EntityEventArgs {
  entity: unknown;
}

/** Subset of MLightCAD's AcDbDatabase used here (database.events.*). */
export interface MLightCadDatabaseLike {
  events: {
    entityAppended: CmEvent<EntityEventArgs>;
    entityModified: CmEvent<EntityEventArgs>;
    entityErased: CmEvent<EntityEventArgs>;
  };
}

const AUTHORABLE_TYPES = new Set([
  'wall',
  'opening_door',
  'door',
  'opening_window',
  'window',
  'column',
  'beam',
  'slab',
  'room',
  'dimension',
  'text',
]);

type Pt = [number, number];
const toPt = (p: unknown): Pt | undefined => {
  if (!p || typeof p !== 'object') return undefined;
  const { x, y } = p as { x?: unknown; y?: unknown };
  return typeof x === 'number' && typeof y === 'number' ? [x, y] : undefined;
};

/**
 * Converts a raw MLightCAD entity into a CanvasEntity. Entities that were not
 * created by an authoring tool (no recognised BIM type) return null and are
 * never sent to the backend.
 */
export function serializeMLightCadEntity(raw: unknown): CanvasEntity | null {
  const e = (raw ?? {}) as Record<string, unknown>;
  const props = (e.properties ?? {}) as Record<string, unknown>;
  const bimType = String(e.bimType ?? props.bimType ?? '').toLowerCase();
  if (!AUTHORABLE_TYPES.has(bimType)) return null;
  const id = e.objectId ?? e.handle ?? e.id;
  if (id === undefined || id === null) return null;

  const vertices = Array.isArray(e.vertices)
    ? (e.vertices.map(toPt).filter(Boolean) as Pt[])
    : undefined;
  const geometry: Record<string, unknown> = {};
  const start = toPt(e.startPoint);
  const end = toPt(e.endPoint);
  const center = toPt(e.center);
  if (start) geometry.start = start;
  if (end) geometry.end = end;
  if (center) geometry.center = center;
  if (vertices?.length) geometry.vertices = vertices;

  return {
    id: String(id),
    type: bimType,
    layer: typeof e.layer === 'string' ? e.layer : undefined,
    geometry,
    properties: props,
  };
}

export function createMLightCadEventSource(
  db: MLightCadDatabaseLike,
  serialize: (raw: unknown) => CanvasEntity | null = serializeMLightCadEntity
): CadEntityEventSource {
  const subscribe = (ev: CmEvent<EntityEventArgs>) => (cb: (entity: CanvasEntity) => void) => {
    const listener: Listener<EntityEventArgs> = ({ entity }) => {
      const out = serialize(entity);
      if (out) cb(out);
    };
    ev.addEventListener(listener);
    return () => ev.removeEventListener(listener);
  };
  return {
    onEntityAdded: subscribe(db.events.entityAppended),
    onEntityModified: subscribe(db.events.entityModified),
    onEntityDeleted: subscribe(db.events.entityErased),
  };
}

/* --------------------------------------------------------------- coalesce */

/** Folds an event into the pending delta map so each entity is sent at most once per batch. */
export function coalesceDelta(
  pending: Map<string, EntityDelta>,
  op: EntityOp,
  entity: CanvasEntity
): void {
  const prev = pending.get(entity.id);
  if (!prev) {
    pending.set(entity.id, { op, entity });
    return;
  }
  if (op === 'delete') {
    if (prev.op === 'add') pending.delete(entity.id); // created and removed inside one window
    else pending.set(entity.id, { op: 'delete', entity });
    return;
  }
  if (op === 'modify') {
    pending.set(entity.id, { op: prev.op === 'add' ? 'add' : 'modify', entity });
    return;
  }
  // add after delete (undo): the backend already has it, so send a modify
  pending.set(entity.id, { op: prev.op === 'delete' ? 'modify' : 'add', entity });
}

/* ------------------------------------------------------------------- hook */

export interface UseBIMAuthorOptions {
  projectId: string | null;
  storeyId: string | null;
  source: CadEntityEventSource | null;
  debounceMs?: number;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

const MAX_RETRIES = 3;

export function useBIMAuthor({
  projectId,
  storeyId,
  source,
  debounceMs = 500,
  endpoint = '/api/bim/sync-canvas',
  fetchImpl,
}: UseBIMAuthorOptions): { flushNow: () => Promise<void> } {
  const dispatch = useDispatch();
  const flushRef = useRef<() => Promise<void>>(async () => undefined);

  useEffect(() => {
    if (!source || !projectId || !storeyId) {
      flushRef.current = async () => undefined;
      return undefined;
    }

    const doFetch = fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    const pending = new Map<string, EntityDelta>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let failures = 0;
    let disposed = false;

    const schedule = (delay: number) => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void flush();
      }, delay);
    };

    const flush = async (): Promise<void> => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (inFlight || pending.size === 0) return; // finally-block reschedules if needed
      const batch = Array.from(pending.values());
      pending.clear();
      inFlight = true;
      dispatch(syncStarted());
      try {
        const res = await doFetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project_id: projectId, storey_id: storeyId, entities_delta: batch }),
        });
        if (!res.ok) throw new Error(`sync-canvas responded ${res.status}`);
        const data = (await res.json()) as SyncCanvasResponse;
        failures = 0;
        dispatch(syncQueued(pending.size));
        dispatch(
          engineeringModelSynced({
            projectId,
            storeyId,
            updatedViews: data.updated_views,
            bomDelta: data.bom_delta,
          })
        );
        dispatch(manifestRefreshRequested({ projectId, viewIds: data.updated_views }));
        dispatch(syncSucceeded(Date.now()));
      } catch (err) {
        failures += 1;
        // put the failed batch back underneath anything that arrived while it was in flight
        const newer = Array.from(pending.values());
        pending.clear();
        batch.forEach((d) => coalesceDelta(pending, d.op, d.entity));
        newer.forEach((d) => coalesceDelta(pending, d.op, d.entity));
        dispatch(syncQueued(pending.size));
        dispatch(syncFailed(err instanceof Error ? err.message : 'sync failed'));
        if (failures <= MAX_RETRIES && !disposed) {
          schedule(Math.min(debounceMs * 2 ** failures, 8000));
        }
      } finally {
        inFlight = false;
        if (!disposed && pending.size > 0 && timer === null && failures === 0) {
          schedule(debounceMs);
        }
      }
    };

    const enqueue = (op: EntityOp) => (entity: CanvasEntity) => {
      coalesceDelta(pending, op, entity);
      dispatch(syncQueued(pending.size));
      if (pending.size > 0) schedule(debounceMs);
      else if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const unsubs = [
      source.onEntityAdded(enqueue('add')),
      source.onEntityModified(enqueue('modify')),
      source.onEntityDeleted(enqueue('delete')),
    ];
    flushRef.current = flush;

    return () => {
      disposed = true;
      unsubs.forEach((u) => u());
      void flush(); // don't lose edits when the storey/project changes or the view unmounts
      flushRef.current = async () => undefined;
    };
  }, [source, projectId, storeyId, debounceMs, endpoint, fetchImpl, dispatch]);

  const flushNow = useCallback(() => flushRef.current(), []);
  return { flushNow };
}

export default useBIMAuthor;

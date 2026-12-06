/**
 * BIMCore.js — single source of truth for the Fundi Studio building model.
 *
 * Coordinate convention (all units mm):
 *   X = East, Y = North, Z = Up.
 *   Section plane normal = the direction the viewer LOOKS (e.g. {0,1,0} looks North).
 *
 * Undo/redo uses the command pattern. Every mutation that should be undoable goes
 * through `_exec(cmd)`; transient changes (selection, active view) are not recorded.
 */
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useReducer,
  useRef,
} from 'react';

/* ────────────────────────────── constants ────────────────────────────── */

export const ELEMENT_TYPES = Object.freeze([
  'wall', 'slab', 'column', 'beam', 'door', 'window', 'stair',
  'roof', 'sanitation', 'mep_duct', 'mep_pipe', 'electrical', 'generic',
]);

export const VIEW_TYPES = Object.freeze([
  'plan', 'section', 'elevation', 'interior_elevation', '3d', 'detail',
]);

export const DEFAULT_STOREY_HEIGHT = 3000; // mm
export const DEFAULT_PLAN_CUT_HEIGHT = 1200; // mm above floor
const MAX_HISTORY = 200;

/* ─────────────────────────────── helpers ─────────────────────────────── */

export function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function normalizeElement(el = {}) {
  return {
    id: el.id || uuid(),
    type: ELEMENT_TYPES.includes(el.type) ? el.type : 'generic',
    storey: el.storey || null, // BIMCore fills in the first storey when null
    layer: el.layer ?? '0',
    geometry2D: el.geometry2D || { entities: [] },
    geometry3D: el.geometry3D || { vertices: [], faces: [], height: 0 },
    properties: el.properties || {},
    ifc_guid: el.ifc_guid ?? null,
    selected: !!el.selected,
    visible: el.visible !== false,
  };
}

export function defaultViewConfig(type) {
  switch (type) {
    case 'plan':
      return { storey: null, cutZ: null };
    case 'section':
      return {
        plane: { point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } },
        depth: 0, // mm visible beyond the cut plane (0 = only elements the plane cuts)
        direction: 'forward', // 'backward' flips the look direction
      };
    case 'elevation':
      return { face: 'N', bounds: null };
    case 'interior_elevation':
      return { roomId: null, face: 'N' };
    default:
      return {}; // 3d, detail
  }
}

const normalize3 = (v) => {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};

/** Accepts [x,y,z] triples, {x,y,z} objects, or a flat number array. */
function pointsOf(vertices) {
  if (!Array.isArray(vertices) || vertices.length === 0) return [];
  if (typeof vertices[0] === 'number') {
    const out = [];
    for (let i = 0; i + 2 < vertices.length; i += 3) {
      out.push({ x: vertices[i], y: vertices[i + 1], z: vertices[i + 2] });
    }
    return out;
  }
  return vertices
    .map((v) => (Array.isArray(v)
      ? { x: v[0], y: v[1], z: v[2] || 0 }
      : { x: v.x, y: v.y, z: v.z || 0 }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

/** Tolerant XY extraction from MLightCAD-style entities. */
function points2DOf(entities) {
  const pts = [];
  const push = (p) => {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push({ x: p.x, y: p.y });
  };
  for (const e of entities || []) {
    if (!e) continue;
    if (Array.isArray(e.vertices)) e.vertices.forEach(push);
    push(e.start);
    push(e.end);
    push(e.position);
    if (e.center) {
      const r = Number(e.radius) || 0;
      push({ x: e.center.x - r, y: e.center.y - r });
      push({ x: e.center.x + r, y: e.center.y + r });
    }
  }
  return pts;
}

/* ──────────────────────────────── core ──────────────────────────────── */

export class BIMCore {
  constructor() {
    this._listeners = new Map();
    this.reset();
  }

  /* ── project lifecycle ── */

  /** Wipes the model and re-creates the default project (1 storey, 4 views). */
  reset() {
    this.elements = new Map();
    this.storeys = [];
    this.storeyData = new Map(); // name -> { floorZ, ceilingZ }
    this.views = []; // every view in the project (navigator)
    this.openViews = []; // views open as tabs
    this.activeViewId = null;
    this.history = [];
    this.redoStack = [];

    this._applyStorey('Ground Floor', 0, DEFAULT_STOREY_HEIGHT);
    const defs = [
      { label: 'Ground Floor', type: 'plan', config: { storey: 'Ground Floor' } },
      { label: 'North Elevation', type: 'elevation', config: { face: 'N' } },
      { label: 'South Elevation', type: 'elevation', config: { face: 'S' } },
      { label: '3D View 1', type: '3d', config: {} },
    ];
    defs.forEach((d) => this._putView(this._normalizeView(d), { open: true }));
    this.activeViewId = this.views[0].id;
    this.emit('project:reset', {});
    this._historyChanged();
  }

  /* ── event emitter ── */

  on(event, handler) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(handler);
    return () => this.off(event, handler);
  }

  off(event, handler) {
    this._listeners.get(event)?.delete(handler);
  }

  emit(event, payload) {
    const set = this._listeners.get(event);
    if (!set) return;
    [...set].forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[BIMCore] handler for "${event}" threw`, err);
      }
    });
  }

  /* ── command history ── */

  get canUndo() { return this.history.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  _exec(cmd) {
    cmd.do();
    this.history.push(cmd);
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.redoStack = [];
    this._historyChanged();
  }

  _historyChanged() {
    this.emit('history:changed', { canUndo: this.canUndo, canRedo: this.canRedo });
  }

  undo() {
    const cmd = this.history.pop();
    if (!cmd) return;
    cmd.undo();
    this.redoStack.push(cmd);
    this._historyChanged();
  }

  redo() {
    const cmd = this.redoStack.pop();
    if (!cmd) return;
    cmd.do();
    this.history.push(cmd);
    this._historyChanged();
  }

  /* ── elements ── */

  _putElement(el) {
    this.elements.set(el.id, el);
    this.emit('element:added', { element: el });
  }

  _dropElement(id) {
    const el = this.elements.get(id);
    if (!el) return;
    this.elements.delete(id);
    this.emit('element:removed', { element: el });
  }

  _setElement(next, previous, patch) {
    this.elements.set(next.id, next);
    this.emit('element:updated', { element: next, previous, patch });
  }

  /** Adds an element (missing fields are defaulted). Returns its id. */
  addElement(el) {
    const element = normalizeElement(el);
    if (!element.storey) element.storey = this.storeys[0] ?? null;
    if (this.elements.has(element.id)) return element.id;
    this._exec({
      label: 'add element',
      do: () => this._putElement(element),
      undo: () => this._dropElement(element.id),
    });
    return element.id;
  }

  /**
   * Shallow top-level merge; `properties` is merged one level deeper.
   * Selection-only patches are applied without being recorded in history.
   */
  updateElement(id, patch = {}) {
    const prev = this.elements.get(id);
    if (!prev) return;
    const next = { ...prev, ...patch, id: prev.id };
    if (patch.properties) next.properties = { ...prev.properties, ...patch.properties };
    if (patch.type && !ELEMENT_TYPES.includes(patch.type)) next.type = prev.type;
    const cmd = {
      label: 'update element',
      do: () => this._setElement(next, prev, patch),
      undo: () => this._setElement(prev, next, patch),
    };
    if (Object.keys(patch).every((k) => k === 'selected')) cmd.do();
    else this._exec(cmd);
  }

  removeElement(id) {
    const el = this.elements.get(id);
    if (!el) return;
    this._exec({
      label: 'remove element',
      do: () => this._dropElement(id),
      undo: () => this._putElement(el),
    });
  }

  /* ── storeys ── */

  _applyStorey(name, floorZ, ceilingZ) {
    this.storeyData.set(name, { floorZ, ceilingZ });
    this.storeys = [...this.storeyData.keys()].sort(
      (a, b) => this.storeyData.get(a).floorZ - this.storeyData.get(b).floorZ,
    );
  }

  /** Adds a storey (kept sorted by floorZ) plus its plan view (not opened as a tab). */
  addStorey(name, floorZ = 0, ceilingZ = floorZ + DEFAULT_STOREY_HEIGHT) {
    if (!name || this.storeyData.has(name)) return;
    let planView = null;
    this._exec({
      label: 'add storey',
      do: () => {
        this._applyStorey(name, floorZ, ceilingZ);
        planView = planView || this._normalizeView({ label: name, type: 'plan', config: { storey: name } });
        this._putView(planView, { open: false });
        this.emit('storey:added', { name, floorZ, ceilingZ });
      },
      undo: () => {
        this._dropView(planView.id);
        this.storeyData.delete(name);
        this.storeys = this.storeys.filter((s) => s !== name);
        this.emit('storey:removed', { name });
      },
    });
  }

  /* ── views ── */

  getView(id) { return this.views.find((v) => v.id === id) || null; }
  getActiveView() { return this.getView(this.activeViewId); }
  getViewsByType(type) { return this.views.filter((v) => v.type === type); }
  isViewOpen(id) { return this.openViews.some((v) => v.id === id); }

  /** Builds a complete ViewDef (does not add it). */
  createViewDef(type, label, config = {}) {
    return this._normalizeView({ type, label, config });
  }

  _normalizeView(v) {
    const type = VIEW_TYPES.includes(v.type) ? v.type : 'plan';
    const config = { ...defaultViewConfig(type), ...(v.config || {}) };
    if (type === 'plan') {
      if (!config.storey) config.storey = this.storeys[0] ?? null;
      const info = this.storeyData.get(config.storey);
      if (config.cutZ == null) {
        config.cutZ = (info ? info.floorZ : 0) + DEFAULT_PLAN_CUT_HEIGHT;
      }
    }
    return { id: v.id || uuid(), label: v.label || 'Untitled', type, config };
  }

  _replaceView(next) {
    const swap = (list) => list.map((v) => (v.id === next.id ? next : v));
    this.views = swap(this.views);
    this.openViews = swap(this.openViews);
  }

  _putView(view, { open = true, index = null, openIndex = null } = {}) {
    const views = [...this.views];
    if (index == null) views.push(view); else views.splice(index, 0, view);
    this.views = views;
    if (open) {
      const ov = [...this.openViews];
      if (openIndex == null) ov.push(view); else ov.splice(openIndex, 0, view);
      this.openViews = ov;
    }
    if (!this.activeViewId) this.activeViewId = view.id;
    this.emit('view:added', { view });
  }

  _dropView(id) {
    const index = this.views.findIndex((v) => v.id === id);
    if (index < 0) return null;
    const view = this.views[index];
    const openIndex = this.openViews.findIndex((v) => v.id === id);
    this.views = this.views.filter((v) => v.id !== id);
    this.openViews = this.openViews.filter((v) => v.id !== id);
    let activeChanged = false;
    if (this.activeViewId === id) {
      const next = this.openViews[Math.min(Math.max(openIndex, 0), this.openViews.length - 1)]
        || this.views[0] || null;
      this.activeViewId = next ? next.id : null;
      activeChanged = true;
    }
    this.emit('view:removed', { view });
    if (activeChanged) this.emit('view:activated', { view: this.getActiveView(), previousId: id });
    return { view, index, openIndex };
  }

  /**
   * Adds a view. Opens it as a tab by default; pass { activate: true } to switch to it.
   * Returns the view id.
   */
  addView(viewDef, { open = true, activate = false } = {}) {
    const view = this._normalizeView(viewDef);
    if (this.views.some((v) => v.id === view.id)) return view.id;
    this._exec({
      label: 'add view',
      do: () => this._putView(view, { open }),
      undo: () => this._dropView(view.id),
    });
    if (activate) this.setActiveView(view.id);
    return view.id;
  }

  /** Deletes a view from the project (and closes its tab). The last view cannot be deleted. */
  removeView(id) {
    if (!this.getView(id) || this.views.length <= 1) return;
    const prevActive = this.activeViewId;
    let info = null;
    this._exec({
      label: 'remove view',
      do: () => { info = this._dropView(id); },
      undo: () => {
        this._putView(info.view, {
          open: info.openIndex >= 0,
          index: info.index,
          openIndex: info.openIndex >= 0 ? info.openIndex : null,
        });
        if (prevActive === id) this.setActiveView(id);
      },
    });
  }

  renameView(id, label) {
    const prev = this.getView(id);
    const clean = (label || '').trim();
    if (!prev || !clean || clean === prev.label) return;
    const next = { ...prev, label: clean };
    this._exec({
      label: 'rename view',
      do: () => { this._replaceView(next); this.emit('view:updated', { view: next }); },
      undo: () => { this._replaceView(prev); this.emit('view:updated', { view: prev }); },
    });
  }

  setActiveView(id) {
    if (!this.getView(id) || this.activeViewId === id) return;
    const previousId = this.activeViewId;
    this.activeViewId = id;
    this.emit('view:activated', { view: this.getActiveView(), previousId });
  }

  /** Opens a view as a tab (no-op if already open). */
  openView(id, { activate = true } = {}) {
    const view = this.getView(id);
    if (!view) return;
    if (!this.isViewOpen(id)) {
      this.openViews = [...this.openViews, view];
      this.emit('view:opened', { view });
    }
    if (activate) this.setActiveView(id);
  }

  /** Closes a tab (the view stays in the project). Activates the adjacent tab. */
  closeView(id) {
    const idx = this.openViews.findIndex((v) => v.id === id);
    if (idx < 0) {
      // A "preview" view (active but not a tab): fall back to the last open tab.
      if (this.activeViewId === id && this.openViews.length) {
        this.setActiveView(this.openViews[this.openViews.length - 1].id);
      }
      return;
    }
    if (this.openViews.length <= 1) return;
    this.openViews = this.openViews.filter((v) => v.id !== id);
    this.emit('view:closed', { viewId: id });
    if (this.activeViewId === id) {
      const next = this.openViews[idx] || this.openViews[idx - 1];
      this.setActiveView(next.id);
    }
  }

  /** Reorders an open tab. */
  moveOpenView(id, toIndex) {
    const from = this.openViews.findIndex((v) => v.id === id);
    if (from < 0 || toIndex < 0 || toIndex >= this.openViews.length || from === toIndex) return;
    const list = [...this.openViews];
    const [item] = list.splice(from, 1);
    list.splice(toIndex, 0, item);
    this.openViews = list;
    this.emit('view:reordered', { viewId: id, toIndex });
  }

  /* ── view queries ── */

  /** AABB {min,max} in mm, or null when the element has no usable geometry. */
  _elementBounds(el) {
    const st = this.storeyData.get(el.storey);
    const floorZ = st ? st.floorZ : 0;
    const storeyH = st ? st.ceilingZ - st.floorZ : DEFAULT_STOREY_HEIGHT;
    const g3 = el.geometry3D || {};
    const pts3 = pointsOf(g3.vertices);
    if (pts3.length) {
      const b = {
        min: { x: Infinity, y: Infinity, z: Infinity },
        max: { x: -Infinity, y: -Infinity, z: -Infinity },
      };
      pts3.forEach((p) => {
        b.min.x = Math.min(b.min.x, p.x); b.max.x = Math.max(b.max.x, p.x);
        b.min.y = Math.min(b.min.y, p.y); b.max.y = Math.max(b.max.y, p.y);
        b.min.z = Math.min(b.min.z, p.z); b.max.z = Math.max(b.max.z, p.z);
      });
      // Flat footprint + height => treat as an extrusion.
      if (b.min.z === b.max.z && g3.height > 0) b.max.z = b.min.z + g3.height;
      return b;
    }
    const pts2 = points2DOf(el.geometry2D?.entities);
    if (!pts2.length) return null;
    const h = g3.height || el.properties?.height || storeyH;
    const b = {
      min: { x: Infinity, y: Infinity, z: floorZ },
      max: { x: -Infinity, y: -Infinity, z: floorZ + h },
    };
    pts2.forEach((p) => {
      b.min.x = Math.min(b.min.x, p.x); b.max.x = Math.max(b.max.x, p.x);
      b.min.y = Math.min(b.min.y, p.y); b.max.y = Math.max(b.max.y, p.y);
    });
    return b;
  }

  _filterSection(elements, cfg) {
    const plane = cfg.plane;
    if (!plane?.point || !plane?.normal) return [];
    let n = normalize3(plane.normal);
    if (cfg.direction === 'backward') n = { x: -n.x, y: -n.y, z: -n.z };
    const p = plane.point;
    const depth = Number(cfg.depth) || 0;
    return elements.filter((el) => {
      const b = this._elementBounds(el);
      if (!b) return false;
      let lo = Infinity;
      let hi = -Infinity;
      for (const x of [b.min.x, b.max.x]) {
        for (const y of [b.min.y, b.max.y]) {
          for (const z of [b.min.z, b.max.z]) {
            const d = (x - p.x) * n.x + (y - p.y) * n.y + (z - p.z) * n.z;
            if (d < lo) lo = d;
            if (d > hi) hi = d;
          }
        }
      }
      if (lo <= 0 && hi >= 0) return true; // cut by the plane
      return depth > 0 && lo > 0 && lo <= depth; // visible beyond the plane
    });
  }

  _overlapsBounds(el, bounds) {
    const b = this._elementBounds(el);
    if (!b) return true;
    const { minX, maxX, minY, maxY } = bounds;
    if (minX != null && b.max.x < minX) return false;
    if (maxX != null && b.min.x > maxX) return false;
    if (minY != null && b.max.y < minY) return false;
    if (maxY != null && b.min.y > maxY) return false;
    return true;
  }

  /** Visible elements that belong in `viewDef` (a ViewDef or a view id). */
  getElementsForView(viewDef) {
    const view = typeof viewDef === 'string' ? this.getView(viewDef) : viewDef;
    if (!view) return [];
    const cfg = view.config || {};
    const all = [...this.elements.values()].filter((e) => e.visible);
    switch (view.type) {
      case 'plan':
        return all.filter((e) => e.storey === cfg.storey);
      case 'section':
        return this._filterSection(all, cfg);
      case 'elevation':
        return cfg.bounds ? all.filter((e) => this._overlapsBounds(e, cfg.bounds)) : all;
      case 'interior_elevation': {
        const room = cfg.roomId ? this.elements.get(cfg.roomId) : null;
        return room ? all.filter((e) => e.storey === room.storey) : all;
      }
      case '3d':
        return all;
      default: // detail
        return all;
    }
  }
}

/* ───────────────────────── React integration ───────────────────────── */

export const BIMCoreContext = createContext(null);

let singleton = null;
export function getBIMCore() {
  if (!singleton) singleton = new BIMCore();
  return singleton;
}

/** Wrap the app root. Pass `core` to inject an instance (tests); otherwise the singleton is used. */
export function BIMCoreProvider({ children, core }) {
  const ref = useRef(null);
  if (!ref.current) ref.current = core || getBIMCore();
  return createElement(BIMCoreContext.Provider, { value: ref.current }, children);
}

export function useBIMCore() {
  const core = useContext(BIMCoreContext);
  if (!core) throw new Error('useBIMCore must be used inside <BIMCoreProvider>');
  return core;
}

/**
 * Returns the BIMCore and re-renders the calling component whenever any of
 * `events` fires. Pass a module-level constant array.
 */
export function useBIMEvent(events) {
  const core = useBIMCore();
  const [, tick] = useReducer((n) => n + 1, 0);
  const key = events.join('|');
  useEffect(() => {
    const list = key.split('|');
    list.forEach((e) => core.on(e, tick));
    return () => list.forEach((e) => core.off(e, tick));
  }, [core, key]);
  return core;
}

export default BIMCore;

// /src/bim/MLightCADAdapter.js
// Bridges MLightCAD (2D) entity events <-> BIMCore elements.
// Loop prevention: entities pushed in from BIMCore carry `_fromBIMCore`, and
// BIM elements we created ourselves are tracked so the reverse listener ignores them.

const ANNOTATION_RE = /SECTION|ELEV|DIM|TEXT|ANNO|MARK/;

const HEIGHTS = {
  wall: 3000, column: 3000, beam: 500, slab: 200, door: 2100,
  window: 1200, stair: 3000, roof: 1500, electrical: 300, mep_pipe: 100, default: 2500
};
// Thickness (mm) used to turn open polylines/lines into closed footprints
const THICKNESS = {
  wall: 200, beam: 300, door: 100, window: 100, stair: 1000,
  electrical: 100, mep_pipe: 100, default: 100
};
// Base elevation (mm) above storey level
const Z_BASE = { window: 900, beam: 2500, default: 0 };

export class MLightCADAdapter {
  constructor(mlightInstance, bimCore) {
    this.mlight = mlightInstance;
    this.bimCore = bimCore;
    this._elementMap = new Map();      // mlightEntityId -> bimElementId
    this._reverseMap = new Map();      // bimElementId  -> mlightEntityId
    this._listening = false;
    this._applyingRemote = false;      // true while we push BIMCore changes into MLightCAD
    this._handlers = null;
  }

  start() {
    if (this._listening) return;
    this._listening = true;

    this._handlers = {
      mlight: {
        'entity:created': this._onCreated.bind(this),
        'entity:modified': this._onModified.bind(this),
        'entity:deleted': this._onDeleted.bind(this)
      },
      bim: {
        'element:added': this._onBIMElementAdded.bind(this),
        'element:updated': this._onBIMElementUpdated.bind(this),
        'element:removed': this._onBIMElementRemoved.bind(this)
      }
    };

    Object.entries(this._handlers.mlight).forEach(([evt, fn]) => this.mlight.on(evt, fn));
    Object.entries(this._handlers.bim).forEach(([evt, fn]) => this.bimCore.on(evt, fn));
  }

  stop() {
    if (!this._listening) return;
    Object.entries(this._handlers.mlight).forEach(([evt, fn]) => this.mlight.off(evt, fn));
    Object.entries(this._handlers.bim).forEach(([evt, fn]) => this.bimCore.off?.(evt, fn));
    this._handlers = null;
    this._listening = false;
  }

  // ---------------------------------------------------------------- MLightCAD -> BIMCore

  _onCreated(entity) {
    if (!entity || entity._fromBIMCore || this._applyingRemote) return;
    if (this._elementMap.has(entity.id)) return;

    const type = this._classify(entity);
    if (type === 'annotation') return; // dimensions, text, section/elevation markers are not BIM elements

    const bimEl = {
      id: crypto.randomUUID(),
      type,
      storey: this.bimCore.getActiveStorey(),
      layer: entity.layer || '0',
      geometry2D: { entities: [entity] },
      geometry3D: this._extrude(entity, type),
      properties: this._extractProperties(entity, type),
      ifc_guid: null,
      selected: false,
      visible: true
    };

    this._elementMap.set(entity.id, bimEl.id);
    this._reverseMap.set(bimEl.id, entity.id);
    this.bimCore.addElement(bimEl);
  }

  _onModified(entity) {
    if (!entity || entity._fromBIMCore || this._applyingRemote) return;
    const bimId = this._elementMap.get(entity.id);
    if (!bimId) return;
    const existing = this.bimCore.elements.get(bimId);
    const type = existing?.type || this._classify(entity);
    this.bimCore.updateElement(bimId, {
      geometry2D: { entities: [entity] },
      geometry3D: this._extrude(entity, type),
      properties: this._extractProperties(entity, type)
    });
  }

  _onDeleted(entityId) {
    if (this._applyingRemote) return;
    const bimId = this._elementMap.get(entityId);
    if (!bimId) return;
    this._elementMap.delete(entityId);
    this._reverseMap.delete(bimId);
    this.bimCore.removeElement(bimId);
  }

  // ---------------------------------------------------------------- BIMCore -> MLightCAD

  _onBIMElementAdded(el) {
    // Elements we created from CAD already exist in the plan
    if (!el || this._reverseMap.has(el.id)) return;
    if (!el.geometry2D?.entities?.length) return;

    this._applyingRemote = true;
    try {
      el.geometry2D.entities.forEach((e, i) => {
        const entity = { ...e, _fromBIMCore: true };
        const returned = this.mlight.addEntity(entity);
        const mlightId = returned?.id ?? returned ?? entity.id;
        if (i === 0 && mlightId != null) {
          this._elementMap.set(mlightId, el.id);
          this._reverseMap.set(el.id, mlightId);
        }
      });
    } finally {
      this._applyingRemote = false;
    }
  }

  _onBIMElementUpdated(el) {
    if (!el || this._applyingRemote) return;
    const mlightId = this._reverseMap.get(el.id);
    if (mlightId == null) return;
    const entity = el.geometry2D?.entities?.[0];
    if (!entity) return;

    // If the change originated from this same entity there is nothing to push back
    if (entity._fromBIMCore === undefined && entity.id === mlightId) return;

    this._applyingRemote = true;
    try {
      this.mlight.updateEntity(mlightId, { ...entity, id: mlightId, _fromBIMCore: true });
    } finally {
      this._applyingRemote = false;
    }
  }

  _onBIMElementRemoved(id) {
    const mlightId = this._reverseMap.get(id);
    if (mlightId == null) return;
    this._reverseMap.delete(id);
    this._elementMap.delete(mlightId);

    this._applyingRemote = true;
    try {
      this.mlight.deleteEntity(mlightId);
    } finally {
      this._applyingRemote = false;
    }
  }

  // ---------------------------------------------------------------- Classification & geometry

  _classify(entity) {
    const layer = (entity.layer || '').toUpperCase();
    if (ANNOTATION_RE.test(layer)) return 'annotation';
    if (/WALL|WL/.test(layer)) return 'wall';
    if (/COLUMN|COL/.test(layer)) return 'column';
    if (/BEAM|BM/.test(layer)) return 'beam';
    if (/SLAB|FL|FLOOR/.test(layer)) return 'slab';
    if (/DOOR|DR/.test(layer)) return 'door';
    if (/WINDOW|WIN/.test(layer)) return 'window';
    if (/STAIR|ST/.test(layer)) return 'stair';
    if (/ROOF|RF/.test(layer)) return 'roof';
    if (/ELEC|EL/.test(layer)) return 'electrical';
    if (/PIPE|PLUMB/.test(layer)) return 'mep_pipe';
    return 'generic';
  }

  /** Normalise any supported entity shape to an array of [x, y] points. */
  _points(entity) {
    if (Array.isArray(entity.vertices) && entity.vertices.length) {
      return entity.vertices.map(v => (Array.isArray(v) ? [v[0], v[1]] : [v.x, v.y]));
    }
    if (entity.start && entity.end) {
      const s = entity.start, e = entity.end;
      return [
        [s.x ?? s[0], s.y ?? s[1]],
        [e.x ?? e[0], e.y ?? e[1]]
      ];
    }
    if (entity.x != null && entity.y != null && entity.width != null && entity.height != null) {
      const { x, y, width: w, height: h } = entity;
      return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    }
    if (entity.center && entity.radius) {
      const c = entity.center, r = entity.radius, n = 24;
      const cx = c.x ?? c[0], cy = c.y ?? c[1];
      return Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
      });
    }
    return [];
  }

  _isClosed(pts, entity) {
    if (entity.closed) return true;
    if (pts.length < 3) return false;
    const a = pts[0], b = pts[pts.length - 1];
    return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 || pts.length >= 3;
  }

  /** Offset an open polyline by +-t/2 and return a closed footprint polygon. */
  _thicken(pts, t) {
    if (pts.length < 2) return pts;
    const half = t / 2;
    const left = [], right = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let dx = next[0] - prev[0], dy = next[1] - prev[1];
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const nx = -dy, ny = dx;
      left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
      right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
    }
    return [...left, ...right.reverse()];
  }

  _extrude(entity, type) {
    const h = HEIGHTS[type] ?? HEIGHTS.default;
    let pts = this._points(entity);

    // Open linear elements (walls, beams, doors...) get a thickness; areas stay as drawn.
    const areaTypes = new Set(['slab', 'roof', 'column', 'generic']);
    const isOpenLinear = !areaTypes.has(type) && !entity.closed;
    if (isOpenLinear && pts.length >= 2) {
      pts = this._thicken(pts, THICKNESS[type] ?? THICKNESS.default);
    }

    const storeyElev = this.bimCore.getStoreyElevation?.(this.bimCore.getActiveStorey()) ?? 0;
    let z = (Z_BASE[type] ?? Z_BASE.default) + storeyElev;
    if (type === 'beam') z = storeyElev + 3000 - h; // beams hang under the slab line

    return { type: 'extrusion', vertices2D: pts, extrusionHeight: h, z_base: z };
  }

  _extractProperties(entity, type) {
    const pts = this._points(entity);
    if (!pts.length) return {};

    const pathLength = () =>
      pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

    const area = () => {
      let a = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        a += x1 * y2 - x2 * y1;
      }
      return Math.abs(a) / 2;
    };

    if ((type === 'wall' || type === 'beam') && pts.length >= 2) {
      return { length: pathLength().toFixed(0) + 'mm' };
    }
    if ((type === 'slab' || type === 'roof') && pts.length >= 3) {
      return { area: (area() / 1e6).toFixed(2) + 'm2' };
    }
    return {};
  }
}

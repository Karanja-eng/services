/**
 * DXFImporter
 * -----------
 * Turns the parsed-DXF JSON returned by POST /api/bim/import-dxf into BIMCore
 * elements, then generates the default views.
 *
 * Input JSON:
 *   {
 *     layers:   [{ name, color, linetype, zOffset? }],
 *     entities: [{ type, layer, vertices:[[x,y],...], closed, blockName, attributes, z? }],
 *     blocks:   [{ name, entities:[{ type, layer, vertices, closed, attributes }] }],
 *     extents:  { minX, minY, maxX, maxY },
 *     unitScale?: number   // millimetres per drawing unit (default 1)
 *   }
 *
 * BIMCore contract used (from AG-BIM1):
 *   addElement(el)            (may be sync or async)
 *   addStorey(storey)         (optional; if absent storeys are only used locally)
 *   getStoreys() | storeys    (read by AutoViewGenerator)
 *   getFamilyRegistry()       (optional; Map|object  blockName -> element type)
 *   addView / setActiveView   (used by AutoViewGenerator)
 *
 * All geometry is millimetres, Z up.
 *
 * Classification order (per entity):
 *   1. INSERT whose blockName is a known Cad_Generator family  -> registry type
 *   2. Layer-name rules (see LAYER_RULES)
 *   3. Geometry heuristics (4-vertex closed polylines, parallel LINE pairs)
 *   4. 'generic'
 *
 * Notes on deliberate deviations from the plain regex list:
 *   - Drainage/manhole tokens are tested before the door rule, because
 *     /DR/ would otherwise swallow "DRAINAGE" layers as doors.
 *   - Annotation layers (DIM, TEXT, GRID, DEFPOINTS, ...) are skipped.
 */

import { AutoViewGenerator, getStoreys, DEFAULT_STOREY_HEIGHT } from './AutoViewGenerator.js';

export const ELEMENT_TYPES = Object.freeze([
  'wall', 'column', 'beam', 'slab', 'door', 'window', 'stair', 'roof',
  'sanitation', 'electrical', 'mep_pipe', 'mep_duct', 'generic',
]);
const TYPE_SET = new Set(ELEMENT_TYPES);

/** Layer rules, in priority order. */
export const LAYER_RULES = Object.freeze([
  [/WALL|WL|W-/i, 'wall'],
  [/COLUMN|COL|C-/i, 'column'],
  [/BEAM|BM/i, 'beam'],
  [/SLAB|FL|FLOOR/i, 'slab'],
  [/MANHOLE|MH|DRAINAGE/i, 'sanitation'], // hoisted ahead of DOOR so "DRAINAGE" is not a door
  [/DOOR|DR/i, 'door'],
  [/WINDOW|WIN|WD/i, 'window'],
  [/STAIR|ST/i, 'stair'],
  [/ROOF|RF/i, 'roof'],
  [/ELEC|EL|LIGHT|POWER/i, 'electrical'],
  [/PIPE|PLUMB|PL/i, 'mep_pipe'],
  [/DUCT|HVAC|AC/i, 'mep_duct'],
]);

/** Layers that carry annotation only; their entities are not imported as elements. */
const ANNOTATION_LAYER_RE = /^(DEFPOINTS|DIM|DIMS|DIMENSION|TEXT|ANNO|ANNOTATION|GRID|TITLE|TITLEBLOCK|VPORTS?|VIEWPORTS?|HATCH|NOTES?|SYMBOLS?)([-_ ].*)?$/i;

/** Storey label detection (spec). */
const STOREY_LABEL_RE = /GROUND|GF|FLOOR\s*1|F1|LEVEL/i;

/**
 * Cad_Generator family registry. Exact block names win over patterns.
 * Extend with DXFImporter.registerFamily() or by passing `families` / providing
 * bimCore.getFamilyRegistry().
 */
const DEFAULT_FAMILY_PATTERNS = [
  [/^(CG|CADGEN|CAD_GEN)[_-]?(COL|COLUMN)/i, 'column'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(BEAM|BM)/i, 'beam'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(WALL|WL)/i, 'wall'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(SLAB|FLOOR)/i, 'slab'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(DOOR|DR)/i, 'door'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(WINDOW|WIN)/i, 'window'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(STAIR|ST)/i, 'stair'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(ROOF|RF)/i, 'roof'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(MANHOLE|MH|SEPTIC|SOAKAWAY|GULLY)/i, 'sanitation'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(DB|SOCKET|SWITCH|LIGHT|LUMINAIRE)/i, 'electrical'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(PIPE|VALVE|SINK|WC|BASIN)/i, 'mep_pipe'],
  [/^(CG|CADGEN|CAD_GEN)[_-]?(DUCT|AHU|DIFFUSER)/i, 'mep_duct'],
  [/^(COLUMN|COL)[_-]?\w*$/i, 'column'],
  [/^(MANHOLE|MH)[_-]?\w*$/i, 'sanitation'],
];

const DEFAULTS = Object.freeze({
  storeyHeight: DEFAULT_STOREY_HEIGHT, // mm
  slabThickness: 200,
  otherHeight: 2500,
  wallThickness: 200,
  beamWidth: 300,
  minDimension: 100,          // minimum footprint dimension for degenerate geometry
  parallelWallMaxGap: 300,    // spec: parallel LINE pairs within 300 mm
  parallelWallMinGap: 20,
  minWallLength: 1000,
  parallelAngleTolDeg: 2,
  columnAspectLimit: 3,
  curveSegments: 32,
});

/* ----------------------------- small helpers ----------------------------- */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function bboxOf(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (!p || !isNum(p[0]) || !isNum(p[1])) continue;
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  if (minX === Infinity) return null;
  return { minX, minY, maxX, maxY };
}

function rectFromBBox(b, minDim) {
  let { minX, minY, maxX, maxY } = b;
  if (maxX - minX < minDim) { const c = (minX + maxX) / 2; minX = c - minDim / 2; maxX = c + minDim / 2; }
  if (maxY - minY < minDim) { const c = (minY + maxY) / 2; minY = c - minDim / 2; maxY = c + minDim / 2; }
  return [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

function pathLength(pts, closed) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (closed && pts.length > 2) len += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  return len;
}

/** Drop the duplicated closing vertex of a closed polyline. */
function openRing(vertices) {
  const v = vertices.filter((p) => p && isNum(p[0]) && isNum(p[1])).map((p) => [p[0], p[1]]);
  if (v.length > 1) {
    const a = v[0], b = v[v.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) v.pop();
  }
  return v;
}

function circlePolygon(cx, cy, r, segs) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function arcPath(cx, cy, r, startDeg, endDeg, segs) {
  let s = (startDeg * Math.PI) / 180;
  let e = (endDeg * Math.PI) / 180;
  while (e <= s) e += 2 * Math.PI;
  const n = Math.max(4, Math.ceil((segs * (e - s)) / (2 * Math.PI)));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = s + ((e - s) * i) / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

/** Offset a polyline's centreline into a closed footprint of the given thickness. */
function bufferPolyline(path, thickness) {
  const half = thickness / 2;
  const n = path.length;
  if (n < 2) return null;
  const left = [];
  const right = [];
  for (let i = 0; i < n; i++) {
    let dx, dy;
    if (i === 0) { dx = path[1][0] - path[0][0]; dy = path[1][1] - path[0][1]; }
    else if (i === n - 1) { dx = path[n - 1][0] - path[n - 2][0]; dy = path[n - 1][1] - path[n - 2][1]; }
    else { dx = path[i + 1][0] - path[i - 1][0]; dy = path[i + 1][1] - path[i - 1][1]; }
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    left.push([path[i][0] + nx * half, path[i][1] + ny * half]);
    right.push([path[i][0] - nx * half, path[i][1] - ny * half]);
  }
  return [...left, ...right.reverse()];
}

let idCounter = 0;
function newId(type) {
  idCounter += 1;
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${type}_${idCounter.toString(36)}_${rand}`;
}

/* -------------------------------- importer -------------------------------- */

export class DXFImporter {
  /**
   * @param {object} [options]
   * @param {AutoViewGenerator} [options.autoViewGenerator]
   * @param {Object<string,string>|Map<string,string>} [options.families] extra blockName -> type
   * @param {number} [options.storeyHeight] default storey height (mm)
   * and any key of DEFAULTS.
   */
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.autoViewGenerator = options.autoViewGenerator || new AutoViewGenerator();
    this.families = new Map();
    this.familyPatterns = [...DEFAULT_FAMILY_PATTERNS];
    if (options.families) this._mergeFamilies(options.families);
  }

  /** Register a block-name family. `match` is an exact name (case-insensitive) or a RegExp. */
  registerFamily(match, type) {
    if (!TYPE_SET.has(type)) throw new Error(`DXFImporter.registerFamily: unknown element type "${type}"`);
    if (match instanceof RegExp) this.familyPatterns.unshift([match, type]);
    else this.families.set(String(match).toUpperCase(), type);
    return this;
  }

  _mergeFamilies(src) {
    const entries = src instanceof Map ? [...src.entries()] : Object.entries(src || {});
    for (const [name, type] of entries) {
      if (TYPE_SET.has(type)) this.families.set(String(name).toUpperCase(), type);
    }
  }

  /**
   * @param {object} parsedDXF
   * @param {object} bimCore
   * @returns {Promise<{elementCount:number, viewCount:number}>}
   */
  async import(parsedDXF, bimCore) {
    if (!parsedDXF || typeof parsedDXF !== 'object') throw new TypeError('DXFImporter.import: parsedDXF is required');
    if (!bimCore || typeof bimCore.addElement !== 'function') {
      throw new TypeError('DXFImporter.import: bimCore must provide addElement()');
    }

    if (typeof bimCore.getFamilyRegistry === 'function') {
      try { this._mergeFamilies(bimCore.getFamilyRegistry()); } catch (_) { /* optional */ }
    }

    const data = this._normalize(parsedDXF);
    const storeys = this._detectStoreys(data, bimCore);

    // 1) classify every entity
    const items = [];
    for (const entity of data.entities) {
      if (entity.type === 'TEXT') continue; // text is used for storey labels only
      if (ANNOTATION_LAYER_RE.test(entity.layer)) continue;
      const item = this._classify(entity, data);
      if (item) items.push(item);
    }

    // 2) merge parallel LINE pairs into walls
    const merged = this._pairParallelLines(items);

    // 3) build and add elements
    let elementCount = 0;
    for (const item of merged) {
      const storey = this._storeyFor(item, data, storeys);
      const element = this._buildElement(item, storey, data);
      if (!element) continue;
      await bimCore.addElement(element);
      elementCount += 1;
    }

    // 4) views
    this.autoViewGenerator.generate(bimCore, data.extents);
    const viewCount = this.autoViewGenerator.lastViewIds ? this.autoViewGenerator.lastViewIds.length : 0;

    return { elementCount, viewCount };
  }

  /* ------------------------------ normalisation ------------------------------ */

  _normalize(parsed) {
    const k = isNum(parsed.unitScale) && parsed.unitScale > 0 ? parsed.unitScale : 1;
    const scalePts = (pts) => (Array.isArray(pts) ? pts.map((p) => [p[0] * k, p[1] * k, ...(p.length > 2 ? [p[2] * k] : [])]) : []);

    const scaleEntity = (e) => {
      const attrs = { ...(e.attributes || {}) };
      for (const key of ['radius', 'elevation', 'z', 'thickness']) if (isNum(attrs[key])) attrs[key] *= k;
      if (e.type === 'INSERT') {
        // block geometry is scaled via block table below; keep insert scale as is
      }
      return {
        type: String(e.type || '').toUpperCase(),
        layer: e.layer != null ? String(e.layer) : '0',
        vertices: scalePts(e.vertices),
        closed: !!e.closed,
        blockName: e.blockName ?? null,
        attributes: attrs,
        z: isNum(e.z) ? e.z * k : null,
      };
    };

    const entities = (Array.isArray(parsed.entities) ? parsed.entities : []).map(scaleEntity);
    const layers = new Map();
    for (const l of Array.isArray(parsed.layers) ? parsed.layers : []) {
      if (l && l.name != null) layers.set(String(l.name), { ...l, zOffset: isNum(l.zOffset) ? l.zOffset * k : isNum(l.elevation) ? l.elevation * k : null });
    }
    const blocks = new Map();
    for (const b of Array.isArray(parsed.blocks) ? parsed.blocks : []) {
      if (!b || b.name == null) continue;
      blocks.set(String(b.name), (Array.isArray(b.entities) ? b.entities : []).map(scaleEntity));
    }

    let extents = parsed.extents && ['minX', 'minY', 'maxX', 'maxY'].every((key) => isNum(parsed.extents[key]))
      ? { minX: parsed.extents.minX * k, minY: parsed.extents.minY * k, maxX: parsed.extents.maxX * k, maxY: parsed.extents.maxY * k }
      : null;
    if (!extents || (extents.maxX - extents.minX <= 0 && extents.maxY - extents.minY <= 0)) {
      const pts = [];
      for (const e of entities) {
        if (e.type === 'CIRCLE' || e.type === 'ARC') {
          const r = e.attributes.radius || 0;
          if (e.vertices[0]) pts.push([e.vertices[0][0] - r, e.vertices[0][1] - r], [e.vertices[0][0] + r, e.vertices[0][1] + r]);
        } else pts.push(...e.vertices);
      }
      extents = bboxOf(pts) || { minX: 0, minY: 0, maxX: 10000, maxY: 10000 };
    }
    return { entities, layers, blocks, extents };
  }

  /* ------------------------------ storey detection ------------------------------ */

  _parseElevation(text) {
    // Needs a sign, a decimal point or a unit so that "FLOOR 1" is not read as 1 m.
    const m = /([+-]\s*\d+(?:\.\d+)?|\d+\.\d+|\d+(?=\s*mm\b))\s*(mm|m)?\b/i.exec(text);
    if (!m) return null;
    const v = parseFloat(m[1].replace(/\s+/g, ''));
    if (!Number.isFinite(v)) return null;
    const unit = (m[2] || '').toLowerCase();
    if (unit === 'mm') return v;
    if (unit === 'm') return v * 1000;
    return Math.abs(v) < 100 ? v * 1000 : v;
  }

  _detectStoreys(data, bimCore) {
    const h = this.options.storeyHeight;
    const found = new Map(); // normalized label -> { name, floorZ|null, order }
    let order = 0;
    for (const e of data.entities) {
      if (e.type !== 'TEXT') continue;
      const text = String(e.attributes.text ?? '').replace(/\\P/g, ' ').trim();
      if (!text || !STOREY_LABEL_RE.test(text)) continue;
      const key = text.replace(/\s+/g, ' ').toUpperCase();
      if (found.has(key)) continue;
      let floorZ = null;
      if (isNum(e.attributes.z) && e.attributes.z !== 0) floorZ = e.attributes.z;
      else if (isNum(e.z) && e.z !== 0) floorZ = e.z;
      else floorZ = this._parseElevation(text);
      found.set(key, { name: text.replace(/\s+/g, ' '), floorZ, order: order++ });
    }

    let storeys;
    if (!found.size) {
      storeys = [{ id: 'storey_ground', name: 'Ground Floor', floorZ: 0, height: h }];
    } else {
      const list = [...found.values()];
      // Assign sequential elevations to labels that carry none.
      let nextZ = 0;
      const withZ = list.some((s) => s.floorZ != null);
      list.sort((a, b) => (a.floorZ != null && b.floorZ != null ? a.floorZ - b.floorZ : a.order - b.order));
      for (const s of list) {
        if (s.floorZ == null) s.floorZ = withZ ? nextZ : nextZ;
        nextZ = s.floorZ + h;
      }
      list.sort((a, b) => a.floorZ - b.floorZ);
      storeys = list.map((s, i) => ({
        id: `storey_${i}`,
        name: s.name,
        floorZ: s.floorZ,
        height: i < list.length - 1 && list[i + 1].floorZ - s.floorZ > 0 ? list[i + 1].floorZ - s.floorZ : h,
      }));
    }

    if (typeof bimCore.addStorey === 'function') {
      const existing = getStoreys(bimCore);
      const hasReal = Array.isArray(bimCore.storeys) ? bimCore.storeys.length > 0 : typeof bimCore.getStoreys === 'function' && bimCore.getStoreys()?.length > 0;
      if (!hasReal || existing.length === 0) {
        for (const s of storeys) bimCore.addStorey(s);
      }
    }
    // Prefer BIMCore's own storey list (it may have assigned ids) when available.
    const fromCore = getStoreys(bimCore);
    const coreHasStoreys = (typeof bimCore.getStoreys === 'function' && (bimCore.getStoreys() || []).length) || (bimCore.storeys && (bimCore.storeys.length || bimCore.storeys.size));
    return coreHasStoreys ? fromCore : storeys;
  }

  _storeyFor(item, data, storeys) {
    if (storeys.length === 1) return storeys[0];
    const layer = data.layers.get(item.entity.layer);
    let z = null;
    if (isNum(item.entity.z) && item.entity.z !== 0) z = item.entity.z;
    else if (isNum(item.entity.attributes.elevation)) z = item.entity.attributes.elevation;
    else if (layer && isNum(layer.zOffset)) z = layer.zOffset;
    if (z == null) return storeys[0];
    let chosen = storeys[0];
    for (const s of storeys) if (s.floorZ <= z + 50) chosen = s;
    return chosen;
  }

  /* ------------------------------ classification ------------------------------ */

  _familyType(blockName) {
    if (!blockName) return null;
    const exact = this.families.get(String(blockName).toUpperCase());
    if (exact) return exact;
    for (const [re, type] of this.familyPatterns) if (re.test(blockName)) return type;
    return null;
  }

  _layerType(layer) {
    for (const [re, type] of LAYER_RULES) if (re.test(layer)) return type;
    return null;
  }

  /** Returns a work item, or null when the entity cannot produce an element. */
  _classify(entity, data) {
    const item = { entity, type: null, via: null, family: null, pair: null };

    if (entity.type === 'INSERT') {
      const familyType = this._familyType(entity.blockName);
      if (familyType) { item.type = familyType; item.via = 'family'; item.family = entity.blockName; return item; }
    }

    const layerType = this._layerType(entity.layer);
    if (layerType) { item.type = layerType; item.via = 'layer'; return item; }

    // Geometry heuristics for entities on unrecognised layers.
    if (entity.type === 'LWPOLYLINE' && entity.closed) {
      const ring = openRing(entity.vertices);
      if (ring.length === 4) {
        const a = Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]);
        const b = Math.hypot(ring[2][0] - ring[1][0], ring[2][1] - ring[1][1]);
        const lo = Math.min(a, b), hi = Math.max(a, b);
        if (lo > 0) {
          item.type = hi / lo < this.options.columnAspectLimit ? 'column' : 'wall';
          item.via = 'geometry';
          return item;
        }
      }
    }
    // LINEs on unclassified layers stay pending: they may pair up into walls.
    item.type = 'generic';
    item.via = entity.type === 'LINE' ? 'pending-line' : 'default';
    return item;
  }

  /* ------------------------ parallel LINE pairs -> walls ------------------------ */

  _pairParallelLines(items) {
    const o = this.options;
    const candidates = [];
    items.forEach((item, idx) => {
      const e = item.entity;
      if (e.type !== 'LINE' || e.vertices.length < 2) return;
      if (!(item.via === 'pending-line' || item.type === 'wall')) return;
      const [p0, p1] = e.vertices;
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
      const len = Math.hypot(dx, dy);
      if (len < o.minWallLength) return;
      let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      ang = ((ang % 180) + 180) % 180;
      candidates.push({ idx, p0, ux: dx / len, uy: dy / len, len, ang });
    });
    if (candidates.length < 2) return this._finalizePending(items);

    const buckets = new Map();
    for (const c of candidates) {
      const key = Math.round(c.ang) % 180;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(c);
    }

    const used = new Set();
    const consumed = new Set();
    const pairs = [];
    const ordered = [...candidates].sort((a, b) => b.len - a.len);

    for (const a of ordered) {
      if (used.has(a.idx)) continue;
      const key = Math.round(a.ang) % 180;
      const nx = -a.uy, ny = a.ux;
      let best = null;
      for (const dk of [-1, 0, 1]) {
        const list = buckets.get((key + dk + 180) % 180);
        if (!list) continue;
        for (const b of list) {
          if (b.idx === a.idx || used.has(b.idx)) continue;
          let dAng = Math.abs(a.ang - b.ang);
          dAng = Math.min(dAng, 180 - dAng);
          if (dAng > o.parallelAngleTolDeg) continue;
          // signed perpendicular offsets of b's endpoints relative to a
          const bq = items[b.idx].entity.vertices;
          const s0 = (bq[0][0] - a.p0[0]) * nx + (bq[0][1] - a.p0[1]) * ny;
          const s1 = (bq[1][0] - a.p0[0]) * nx + (bq[1][1] - a.p0[1]) * ny;
          const s = (s0 + s1) / 2;
          const gap = Math.abs(s);
          if (gap < o.parallelWallMinGap || gap > o.parallelWallMaxGap) continue;
          // overlap along a's axis
          const t0 = (bq[0][0] - a.p0[0]) * a.ux + (bq[0][1] - a.p0[1]) * a.uy;
          const t1 = (bq[1][0] - a.p0[0]) * a.ux + (bq[1][1] - a.p0[1]) * a.uy;
          const lo = Math.max(0, Math.min(t0, t1));
          const hi = Math.min(a.len, Math.max(t0, t1));
          const overlap = hi - lo;
          if (overlap < o.minWallLength || overlap < 0.6 * Math.min(a.len, b.len)) continue;
          if (!best || overlap > best.overlap) best = { b, s, lo, hi, overlap };
        }
      }
      if (!best) continue;
      used.add(a.idx);
      used.add(best.b.idx);
      const { s, lo, hi } = best;
      const A0 = [a.p0[0] + a.ux * lo, a.p0[1] + a.uy * lo];
      const A1 = [a.p0[0] + a.ux * hi, a.p0[1] + a.uy * hi];
      const B1 = [A1[0] + nx * s, A1[1] + ny * s];
      const B0 = [A0[0] + nx * s, A0[1] + ny * s];
      const mid0 = [A0[0] + nx * s / 2, A0[1] + ny * s / 2];
      const mid1 = [A1[0] + nx * s / 2, A1[1] + ny * s / 2];
      pairs.push({
        at: a.idx,
        item: {
          entity: items[a.idx].entity,
          type: 'wall',
          via: 'geometry',
          family: null,
          pair: { path: [mid0, mid1], outline: [A0, A1, B1, B0], thickness: Math.abs(s) },
        },
      });
      consumed.add(a.idx);
      consumed.add(best.b.idx);
    }

    const out = [];
    const pairAt = new Map(pairs.map((p) => [p.at, p.item]));
    items.forEach((item, idx) => {
      if (pairAt.has(idx)) out.push(pairAt.get(idx));
      else if (!consumed.has(idx)) out.push(item);
    });
    return this._finalizePending(out);
  }

  _finalizePending(items) {
    for (const it of items) if (it.via === 'pending-line') it.via = 'default';
    return items;
  }

  /* ------------------------------ element building ------------------------------ */

  /** Footprint of a block inserted at entity.vertices[0]. */
  _insertFootprint(entity, data) {
    const geom = data.blocks.get(entity.blockName) || [];
    const pts = [];
    for (const be of geom) {
      if (be.type === 'CIRCLE' || be.type === 'ARC') {
        const c = be.vertices[0];
        const r = be.attributes.radius || 0;
        if (c && r) pts.push([c[0] - r, c[1] - r], [c[0] + r, c[1] + r]);
      } else pts.push(...be.vertices);
    }
    const bb = bboxOf(pts);
    const base = bb ? rectFromBBox(bb, this.options.minDimension) : rectFromBBox({ minX: -200, minY: -200, maxX: 200, maxY: 200 }, 0);
    const sx = isNum(entity.attributes.xscale) && entity.attributes.xscale !== 0 ? entity.attributes.xscale : 1;
    const sy = isNum(entity.attributes.yscale) && entity.attributes.yscale !== 0 ? entity.attributes.yscale : 1;
    const rot = ((isNum(entity.attributes.rotation) ? entity.attributes.rotation : 0) * Math.PI) / 180;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const ip = entity.vertices[0] || [0, 0];
    return base.map(([x, y]) => {
      const X = x * sx, Y = y * sy;
      return [ip[0] + X * cos - Y * sin, ip[1] + X * sin + Y * cos];
    });
  }

  /** Raw 2D geometry of an entity: { path, closed, footprint? }. */
  _rawGeometry(entity, data) {
    const segs = this.options.curveSegments;
    switch (entity.type) {
      case 'INSERT': {
        const fp = this._insertFootprint(entity, data);
        return { path: fp, closed: true, footprint: fp };
      }
      case 'CIRCLE': {
        const c = entity.vertices[0];
        const r = entity.attributes.radius;
        if (!c || !isNum(r) || r <= 0) return null;
        const poly = circlePolygon(c[0], c[1], r, segs);
        return { path: poly, closed: true, footprint: poly };
      }
      case 'ARC': {
        const c = entity.vertices[0];
        const a = entity.attributes;
        if (!c || !isNum(a.radius) || a.radius <= 0) return null;
        return { path: arcPath(c[0], c[1], a.radius, a.start_angle ?? 0, a.end_angle ?? 360, segs), closed: false };
      }
      case 'LINE':
      case 'LWPOLYLINE':
      case 'SPLINE': {
        const closed = entity.closed || false;
        const v = closed ? openRing(entity.vertices) : entity.vertices.filter((p) => isNum(p[0]) && isNum(p[1])).map((p) => [p[0], p[1]]);
        if (v.length < 2) return null;
        return { path: v, closed: closed && v.length >= 3 };
      }
      default:
        return null;
    }
  }

  _buildElement(item, storey, data) {
    const o = this.options;
    const { entity } = item;
    let type = TYPE_SET.has(item.type) ? item.type : 'generic';

    let path, closed, footprint, thickness = null;
    if (item.pair) {
      path = item.pair.path;
      closed = false;
      footprint = item.pair.outline;
      thickness = item.pair.thickness;
    } else {
      const raw = this._rawGeometry(entity, data);
      if (!raw) return null;
      path = raw.path; closed = raw.closed; footprint = raw.footprint || null;
    }
    if (!path || path.length < 1) return null;

    const zBase = storey.floorZ;
    const storeyHeight = storey.height > 0 ? storey.height : o.storeyHeight;
    let geometry3D;
    let vertices2D;

    if (type === 'wall') {
      if (item.pair) {
        vertices2D = footprint;
      } else if (closed) {
        // closed rectangle: centreline runs between midpoints of the two short edges
        const ring = path;
        if (ring.length === 4) {
          const e0 = Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]);
          const e1 = Math.hypot(ring[2][0] - ring[1][0], ring[2][1] - ring[1][1]);
          const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          if (e0 >= e1) { path = [mid(ring[3], ring[0]), mid(ring[1], ring[2])]; thickness = e1; }
          else { path = [mid(ring[0], ring[1]), mid(ring[2], ring[3])]; thickness = e0; }
        } else {
          thickness = thickness ?? o.wallThickness;
        }
        vertices2D = footprint || openRing(entity.vertices);
      } else {
        thickness = thickness ?? (isNum(entity.attributes.thickness) && entity.attributes.thickness > 0 ? entity.attributes.thickness : o.wallThickness);
        vertices2D = bufferPolyline(path, thickness) || path;
      }
      geometry3D = {
        type: 'extrusion',
        path,
        height: storeyHeight,
        thickness,
        vertices2D,
        extrusionHeight: storeyHeight,
        z_base: zBase,
        closed: true,
      };
    } else if (type === 'column') {
      vertices2D = footprint || (closed ? path : rectFromBBox(bboxOf(path), o.minDimension));
      geometry3D = { type: 'extrusion', path: vertices2D, height: storeyHeight, vertices2D, extrusionHeight: storeyHeight, z_base: zBase, closed: true };
    } else if (type === 'slab') {
      vertices2D = footprint || (closed ? path : rectFromBBox(bboxOf(path), o.minDimension));
      geometry3D = { type: 'extrusion', path: vertices2D, height: o.slabThickness, vertices2D, extrusionHeight: o.slabThickness, z_base: zBase, closed: true };
    } else {
      // everything else: bounding-box extrusion
      vertices2D = rectFromBBox(bboxOf(footprint || path), o.minDimension);
      geometry3D = { type: 'extrusion', path: vertices2D, height: o.otherHeight, vertices2D, extrusionHeight: o.otherHeight, z_base: zBase, closed: true };
    }

    const bb = bboxOf(vertices2D);
    const length = item.pair ? pathLength(path, false) : pathLength(path, closed);
    const element = {
      id: newId(type),
      type,
      name: entity.blockName || `${type}`,
      layer: entity.layer,
      storeyId: storey.id,
      storey: storey.name,
      family: item.family,
      geometry2D: { vertices: path, closed: !!closed, footprint: vertices2D },
      geometry3D,
      bbox: bb ? { ...bb, minZ: zBase, maxZ: zBase + geometry3D.extrusionHeight } : null,
      properties: {
        classifiedBy: item.via,
        dxfType: entity.type,
        blockName: entity.blockName,
        length,
        area: polygonArea(vertices2D),
        height: geometry3D.extrusionHeight,
        ...(thickness != null ? { thickness } : {}),
        ...(entity.type === 'INSERT'
          ? { rotation: entity.attributes.rotation ?? 0, xscale: entity.attributes.xscale ?? 1, yscale: entity.attributes.yscale ?? 1 }
          : {}),
      },
      source: { format: 'dxf', layer: entity.layer, dxfType: entity.type, blockName: entity.blockName },
    };
    return element;
  }
}

export default DXFImporter;

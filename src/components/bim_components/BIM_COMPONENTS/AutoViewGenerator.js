/**
 * AutoViewGenerator
 * -----------------
 * Generates the default set of views for a BIM project (after a DXF import or
 * on new project creation):
 *
 *   1. Floor Plan      (plan, lowest storey, cutZ = floorZ + 1200)
 *   2. Section A-A     (cut at X = midX, looking East)
 *   3. Section B-B     (cut at Y = midY, looking North)
 *   4. Elevation North (looking South)
 *   5. Elevation South (looking North)
 *   6. Elevation East  (looking West)
 *   7. Elevation West  (looking East)
 *   8. 3D View
 *
 * BIMCore contract used (from AG-BIM1):
 *   bimCore.addView(viewDef)        -> optional id / view object (sync)
 *   bimCore.setActiveView(viewId)
 *   bimCore.getStoreys() | bimCore.storeys   (optional; falls back to a default
 *                                             'Ground Floor' storey, floorZ 0,
 *                                             height 3000)
 *
 * Coordinates are in millimetres, Z up, X east, Y north.
 */

export const DEFAULT_STOREY_HEIGHT = 3000;
export const PLAN_CUT_HEIGHT = 1200;

const DEFAULT_STOREY = Object.freeze({
  id: 'storey_ground',
  name: 'Ground Floor',
  floorZ: 0,
  height: DEFAULT_STOREY_HEIGHT,
});

function num(v, fallback) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : fallback;
}

function normalizeStorey(s, index) {
  const floorZ = num(s.floorZ ?? s.elevation ?? s.z, 0);
  const height = num(s.height, DEFAULT_STOREY_HEIGHT);
  const name = s.name ?? s.label ?? `Level ${index + 1}`;
  return { ...s, id: s.id ?? `storey_${index}`, name, floorZ, height: height > 0 ? height : DEFAULT_STOREY_HEIGHT };
}

/**
 * Resolve storeys from a BIMCore instance, sorted bottom-up.
 * Always returns at least one storey.
 */
export function getStoreys(bimCore) {
  let raw = null;
  try {
    if (bimCore && typeof bimCore.getStoreys === 'function') raw = bimCore.getStoreys();
    else if (bimCore && bimCore.storeys) raw = bimCore.storeys;
  } catch (_) {
    raw = null;
  }
  if (raw instanceof Map) raw = [...raw.values()];
  else if (raw && !Array.isArray(raw) && typeof raw === 'object') raw = Object.values(raw);
  const list = (Array.isArray(raw) ? raw : []).filter(Boolean).map(normalizeStorey);
  if (!list.length) return [{ ...DEFAULT_STOREY }];
  return list.sort((a, b) => a.floorZ - b.floorZ);
}

function normalizeExtents(extents) {
  const e = extents || {};
  const minX = num(e.minX, NaN);
  const minY = num(e.minY, NaN);
  const maxX = num(e.maxX, NaN);
  const maxY = num(e.maxY, NaN);
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) {
    throw new TypeError('AutoViewGenerator: extents must contain finite minX, minY, maxX, maxY');
  }
  const out = {
    minX: Math.min(minX, maxX),
    maxX: Math.max(minX, maxX),
    minY: Math.min(minY, maxY),
    maxY: Math.max(minY, maxY),
  };
  // A degenerate building (single point / single line) still needs a usable window.
  if (out.maxX - out.minX < 1) { out.minX -= 500; out.maxX += 500; }
  if (out.maxY - out.minY < 1) { out.minY -= 500; out.maxY += 500; }
  return out;
}

let viewCounter = 0;
function makeViewId(slug) {
  viewCounter += 1;
  return `view_${slug}_${Date.now().toString(36)}${viewCounter.toString(36)}`;
}

export class AutoViewGenerator {
  constructor() {
    /** Ids of the views created by the last generate() call, in creation order. */
    this.lastViewIds = [];
    /** Id of the floor plan opened by the last generate() call. */
    this.lastFloorPlanId = null;
  }

  /**
   * @param {object} bimCore   BIMCore instance
   * @param {{minX:number,minY:number,maxX:number,maxY:number}} extents building extents (mm)
   * @returns {void}
   */
  generate(bimCore, extents) {
    if (!bimCore || typeof bimCore.addView !== 'function' || typeof bimCore.setActiveView !== 'function') {
      throw new TypeError('AutoViewGenerator.generate: bimCore must provide addView() and setActiveView()');
    }
    const ext = normalizeExtents(extents);
    const storeys = getStoreys(bimCore);
    const ground = storeys[0];
    const top = storeys[storeys.length - 1];

    const width = ext.maxX - ext.minX;
    const depth = ext.maxY - ext.minY;
    const midX = (ext.minX + ext.maxX) / 2;
    const midY = (ext.minY + ext.maxY) / 2;
    const pad = Math.max(500, Math.max(width, depth) * 0.05);

    const zMin = ground.floorZ - 500; // a little below ground for foundations
    const zMax = top.floorZ + top.height + 1000; // storey top + parapet/roof allowance
    const midZ = (zMin + zMax) / 2;

    const paddedBounds = {
      minX: ext.minX - pad,
      minY: ext.minY - pad,
      maxX: ext.maxX + pad,
      maxY: ext.maxY + pad,
    };

    const defs = [];

    // 1. Floor plan
    const planId = makeViewId('floorplan');
    defs.push({
      id: planId,
      name: `Floor Plan - ${ground.name}`,
      type: 'plan',
      storeyId: ground.id,
      storey: ground.name,
      cutZ: ground.floorZ + PLAN_CUT_HEIGHT,
      viewRange: {
        cutZ: ground.floorZ + PLAN_CUT_HEIGHT,
        topZ: ground.floorZ + ground.height,
        bottomZ: ground.floorZ,
      },
      viewDirection: [0, 0, -1],
      up: [0, 1, 0],
      bounds: paddedBounds,
      scale: 100,
      auto: true,
    });

    // 2. Section A-A: plane x = midX, looking East (+X), full building depth (Y)
    defs.push({
      id: makeViewId('section_aa'),
      name: 'Section A-A',
      type: 'section',
      label: 'A-A',
      cutPlane: { origin: [midX, midY, midZ], normal: [1, 0, 0] },
      cutLine: { start: [midX, ext.minY - pad], end: [midX, ext.maxY + pad] },
      direction: 'E',
      viewDirection: [1, 0, 0],
      up: [0, 0, 1],
      bounds: {
        horizontal: { axis: 'Y', min: ext.minY - pad, max: ext.maxY + pad },
        depth: { axis: 'X', min: midX, max: ext.maxX + pad },
        vertical: { axis: 'Z', min: zMin, max: zMax },
      },
      scale: 100,
      auto: true,
    });

    // 3. Section B-B: plane y = midY, looking North (+Y), full building width (X)
    defs.push({
      id: makeViewId('section_bb'),
      name: 'Section B-B',
      type: 'section',
      label: 'B-B',
      cutPlane: { origin: [midX, midY, midZ], normal: [0, 1, 0] },
      cutLine: { start: [ext.minX - pad, midY], end: [ext.maxX + pad, midY] },
      direction: 'N',
      viewDirection: [0, 1, 0],
      up: [0, 0, 1],
      bounds: {
        horizontal: { axis: 'X', min: ext.minX - pad, max: ext.maxX + pad },
        depth: { axis: 'Y', min: midY, max: ext.maxY + pad },
        vertical: { axis: 'Z', min: zMin, max: zMax },
      },
      scale: 100,
      auto: true,
    });

    // 4-7. Elevations. face = side of the building seen; viewDirection = direction the camera looks.
    const elevations = [
      { face: 'N', name: 'Elevation North', dir: [0, -1, 0], axis: 'X', lo: ext.minX, hi: ext.maxX },
      { face: 'S', name: 'Elevation South', dir: [0, 1, 0], axis: 'X', lo: ext.minX, hi: ext.maxX },
      { face: 'E', name: 'Elevation East', dir: [-1, 0, 0], axis: 'Y', lo: ext.minY, hi: ext.maxY },
      { face: 'W', name: 'Elevation West', dir: [1, 0, 0], axis: 'Y', lo: ext.minY, hi: ext.maxY },
    ];
    for (const el of elevations) {
      defs.push({
        id: makeViewId(`elev_${el.face.toLowerCase()}`),
        name: el.name,
        type: 'elevation',
        face: el.face,
        viewDirection: el.dir,
        up: [0, 0, 1],
        bounds: {
          horizontal: { axis: el.axis, min: el.lo - pad, max: el.hi + pad },
          vertical: { axis: 'Z', min: zMin, max: zMax },
          extents: { ...ext },
        },
        scale: 100,
        auto: true,
      });
    }

    // 8. 3D view: south-west isometric looking at the building centre
    const radius = Math.hypot(width, depth, zMax - zMin) / 2;
    const d = radius * 1.6;
    defs.push({
      id: makeViewId('3d'),
      name: '3D View',
      type: '3d',
      camera: {
        projection: 'perspective',
        position: [midX - d, midY - d, midZ + d * 0.8],
        target: [midX, midY, midZ],
        up: [0, 0, 1],
        fov: 45,
      },
      bounds: { ...paddedBounds, minZ: zMin, maxZ: zMax },
      auto: true,
    });

    const ids = [];
    let floorPlanId = planId;
    defs.forEach((def, i) => {
      const ret = bimCore.addView(def);
      const id = typeof ret === 'string' || typeof ret === 'number' ? ret : ret && ret.id != null ? ret.id : def.id;
      ids.push(id);
      if (i === 0) floorPlanId = id;
    });

    this.lastViewIds = ids;
    this.lastFloorPlanId = floorPlanId;

    // Open the floor plan first.
    bimCore.setActiveView(floorPlanId);
  }
}

export default AutoViewGenerator;

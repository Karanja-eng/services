import { UNITS, makeId } from '../../state/engineeringModel/core';

/**
 * @typedef {Object} CanonicalElement
 * @property {string} id
 * @property {'column'|'beam'|'slab'|'wall'} type
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 * @property {string} storyId
 * @property {Object} properties
 */

/**
 * @typedef {Object} CanonicalModel
 * @property {CanonicalElement[]} elements
 * @property {Array<{id: string, name: string, elevation: number, height: number}>} stories
 * @property {{spacingX: number, spacingY: number, originX: number, originY: number}} grid
 * @property {Object} units
 */

function classifyLayer(layerName) {
  const upper = String(layerName || '').trim().toUpperCase();
  if (upper.startsWith('COLUMN') || upper.includes('COL')) return 'column';
  if (upper.startsWith('BEAM') || upper.includes('BM')) return 'beam';
  if (upper.startsWith('SLAB') || upper.includes('FLOOR')) return 'slab';
  if (upper.startsWith('WALL')) return 'wall';
  return null;
}

function deriveGrid(elements) {
  const xs = [...new Set(elements.map((e) => Number(e.x.toFixed(2))))].sort((a, b) => a - b);
  const ys = [...new Set(elements.map((e) => Number(e.y.toFixed(2))))].sort((a, b) => a - b);

  const spacing = (vals) => {
    const diffs = [];
    for (let i = 1; i < vals.length; i += 1) {
      const d = vals[i] - vals[i - 1];
      if (d > 0.5) diffs.push(d);
    }
    return diffs.length ? Number((diffs.reduce((a, b) => a + b, 0) / diffs.length).toFixed(3)) : 5.0;
  };

  return {
    spacingX: spacing(xs),
    spacingY: spacing(ys),
    originX: xs.length ? xs[0] : 0,
    originY: ys.length ? ys[0] : 0,
  };
}

/**
 * Map a LibreDWG entity list into the Fundi canonical workspace model shape.
 *
 * @param {Array<{handle: string, type: string, layer: string, geometry: {x: number, y: number, w: number, h: number}}>} entities
 * @returns {CanonicalModel}
 */
export function mapEntitiesToCanonical(entities = []) {
  const defaultStoryId = 'story-1';
  const elements = [];

  for (const ent of entities) {
    const structuralType = classifyLayer(ent?.layer);
    if (!structuralType) continue;

    const geom = ent.geometry || {};
    const x = Number(geom.x) || 0;
    const y = Number(geom.y) || 0;
    const width = Math.max(0.1, Number(geom.w) || 0.3);
    const height = Math.max(0.1, Number(geom.h) || (structuralType === 'column' ? 0.3 : 0.5));

    elements.push({
      id: makeId(structuralType.slice(0, 3)),
      type: structuralType,
      x,
      y,
      width,
      height,
      storyId: defaultStoryId,
      properties: {
        handle: ent.handle,
        sourceLayer: ent.layer,
        sourceType: ent.type,
        material: 'concrete',
      },
    });
  }

  return {
    elements,
    stories: [{ id: defaultStoryId, name: 'Floor 1', elevation: 0, height: 3.5 }],
    grid: deriveGrid(elements),
    units: UNITS,
  };
}

export default mapEntitiesToCanonical;

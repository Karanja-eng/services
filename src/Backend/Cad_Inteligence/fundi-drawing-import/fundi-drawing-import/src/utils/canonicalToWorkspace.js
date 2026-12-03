const PRECISION = 1000;

function round(value) {
  return Math.round(value * PRECISION) / PRECISION;
}

function toNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normaliseRotation(degrees) {
  const r = toNumber(degrees, 0) % 360;
  return round(r < 0 ? r + 360 : r);
}

function titleCase(str) {
  return String(str)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function generateId(index) {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `imp-${index}-${rand}`;
}

/**
 * Normalise a canonical story list into a clean array.
 */
export function normaliseStories(stories) {
  if (!Array.isArray(stories)) return [];
  const seen = new Set();
  const out = [];
  stories.forEach((s, i) => {
    if (!isPlainObject(s)) return;
    const id = s.id !== undefined && s.id !== null ? String(s.id) : null;
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push({
      id,
      name: nonEmptyString(s.name) ?? `Story ${i + 1}`,
      elevation: toNumber(s.elevation, 0),
      height: Math.max(0, toNumber(s.height, 0)),
    });
  });
  return out;
}

/**
 * Convert a canonical model to an array of workspace elements.
 *
 * @param {object} model canonical model { elements, stories, grid }
 * @param {object} [options]
 * @param {string|null} [options.defaultStoryId] story used when an element has no valid story
 * @param {boolean} [options.snapToGrid=false] snap x/y to the canonical grid
 * @returns {Array<{id:string,type:string,x:number,y:number,width:number,height:number,rotation:number,storyId:string|null,label:string,properties:object}>}
 */
export function canonicalToWorkspace(model, options = {}) {
  if (!isPlainObject(model) || !Array.isArray(model.elements)) return [];

  const { defaultStoryId = null, snapToGrid = false } = options;
  const stories = normaliseStories(model.stories);
  const storyIds = new Set(stories.map((s) => s.id));
  const fallbackStoryId =
    (defaultStoryId !== null && defaultStoryId !== undefined ? String(defaultStoryId) : null) ??
    stories[0]?.id ??
    null;

  const grid = isPlainObject(model.grid) ? model.grid : null;
  const spacingX = grid ? toNumber(grid.spacingX, 0) : 0;
  const spacingY = grid ? toNumber(grid.spacingY, 0) : 0;
  const originX = grid ? toNumber(grid.originX, 0) : 0;
  const originY = grid ? toNumber(grid.originY, 0) : 0;

  const snap = (value, spacing, origin) =>
    snapToGrid && spacing > 0 ? origin + Math.round((value - origin) / spacing) * spacing : value;

  const usedIds = new Set();
  const typeCounters = new Map();
  const result = [];

  model.elements.forEach((raw, index) => {
    if (!isPlainObject(raw)) return;

    const geometry = isPlainObject(raw.geometry) ? raw.geometry : raw;
    const properties = isPlainObject(raw.properties) ? { ...raw.properties } : {};

    const type = nonEmptyString(raw.type) ?? 'unknown';

    let id = raw.id !== undefined && raw.id !== null && raw.id !== '' ? String(raw.id) : generateId(index);
    if (usedIds.has(id)) {
      let n = 2;
      while (usedIds.has(`${id}-${n}`)) n += 1;
      id = `${id}-${n}`;
    }
    usedIds.add(id);

    const x = snap(toNumber(geometry.x, 0), spacingX, originX);
    const y = snap(toNumber(geometry.y, 0), spacingY, originY);
    const width = Math.abs(toNumber(geometry.width, 0));
    const height = Math.abs(toNumber(geometry.height, 0));
    const rotation = normaliseRotation(
      geometry.rotation ?? properties.rotation ?? raw.rotation ?? 0
    );

    let storyId;
    const rawStory = raw.storyId !== undefined && raw.storyId !== null ? String(raw.storyId) : null;
    if (stories.length > 0) {
      storyId = rawStory && storyIds.has(rawStory) ? rawStory : fallbackStoryId;
    } else {
      storyId = rawStory ?? fallbackStoryId;
    }

    const count = (typeCounters.get(type) ?? 0) + 1;
    typeCounters.set(type, count);
    const label =
      nonEmptyString(properties.label) ??
      nonEmptyString(properties.name) ??
      nonEmptyString(raw.label) ??
      nonEmptyString(raw.name) ??
      `${titleCase(type)} ${count}`;

    result.push({
      id,
      type,
      x: round(x),
      y: round(y),
      width: round(width),
      height: round(height),
      rotation,
      storyId,
      label,
      properties,
    });
  });

  return result;
}

/**
 * Count workspace elements by type, sorted by count descending then name.
 * @returns {Array<{type: string, count: number}>}
 */
export function summarizeByType(elements) {
  if (!Array.isArray(elements)) return [];
  const counts = new Map();
  elements.forEach((el) => {
    const type = el?.type ?? 'unknown';
    counts.set(type, (counts.get(type) ?? 0) + 1);
  });
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

/**
 * Append incoming elements to existing ones, remapping any colliding ids.
 */
export function mergeImportedElements(existing, incoming) {
  const base = Array.isArray(existing) ? existing : [];
  const used = new Set(base.map((e) => e?.id));
  const remapped = (Array.isArray(incoming) ? incoming : []).map((el) => {
    let id = el.id;
    if (used.has(id)) {
      let n = 2;
      while (used.has(`${el.id}-${n}`)) n += 1;
      id = `${el.id}-${n}`;
    }
    used.add(id);
    return id === el.id ? el : { ...el, id };
  });
  return [...base, ...remapped];
}

/**
 * Merge elements into the workspace and persist. Rolls back on save failure.
 * @returns {Promise<number>} number of elements imported
 */
export async function commitImportedElements(ws, incoming) {
  if (!ws || typeof ws.setElements !== 'function' || typeof ws.saveNow !== 'function') {
    throw new Error('Workspace is not ready to receive imported elements.');
  }
  const list = Array.isArray(incoming) ? incoming : [];
  if (list.length === 0) return 0;

  const previous = Array.isArray(ws.elements) ? ws.elements : [];
  ws.setElements(mergeImportedElements(previous, list));
  try {
    await ws.saveNow();
  } catch (err) {
    ws.setElements(previous);
    throw err;
  }
  return list.length;
}

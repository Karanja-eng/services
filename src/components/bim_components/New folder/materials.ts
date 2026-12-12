import type { BIMElement, BIMModel, ElementKind, MaterialDef, MaterialId } from './bim-contract';

export type MaterialMap = Record<MaterialId, MaterialDef>;
export type MaterialResult =
  | { ok: true; id: MaterialId; materials: MaterialMap; warnings: string[] }
  | { ok: false; errors: string[] };

const TEXTURES: readonly MaterialDef['texture'][] = ['none', 'brick', 'blockwork', 'wood', 'concrete', 'plaster', 'tile', 'steel', 'roof_sheet', 'stone'];
type Row = [string, string, string, number, number, number, MaterialDef['texture'], number, string, number];
// id, name, colour, roughness, metalness, opacity, texture, textureScale, hatch, density
const ROWS: Row[] = [
  ['concrete', 'Concrete', '#9a9a96', 0.95, 0, 1, 'concrete', 2, 'concrete', 2400],
  ['brick', 'Brick', '#a8432f', 0.9, 0, 1, 'brick', 0.9, 'brick', 1920],
  ['blockwork', 'Blockwork', '#b4b1a8', 0.92, 0, 1, 'blockwork', 1.2, 'blockwork', 1900],
  ['stone', 'Stone', '#8d8577', 0.9, 0, 1, 'stone', 1.5, 'stone', 2600],
  ['timber', 'Timber', '#9b6b3d', 0.7, 0, 1, 'wood', 1, 'timber', 600],
  ['glass', 'Glass', '#a9d3e6', 0.05, 0.1, 0.35, 'none', 1, 'glass', 2500],
  ['steel', 'Steel', '#8c9298', 0.35, 0.9, 1, 'steel', 1, 'steel', 7850],
  ['plaster', 'Plaster', '#f1efe9', 0.85, 0, 1, 'plaster', 1, 'plaster', 1700],
  ['tile', 'Tile', '#d9d4c7', 0.4, 0, 1, 'tile', 1.2, 'tile', 2000],
  ['paint', 'Paint', '#e8e4da', 0.6, 0, 1, 'none', 1, 'generic', 1300],
  ['roofing_sheet', 'Roofing sheet', '#7d8b93', 0.45, 0.6, 1, 'roof_sheet', 0.762, 'steel', 7850],
  ['insulation', 'Insulation', '#e6c65c', 1, 0, 1, 'none', 1, 'insulation', 40],
  ['soil', 'Soil', '#6e5238', 1, 0, 1, 'none', 1, 'earth', 1800],
  ['generic', 'Generic', '#bbbbbb', 0.8, 0, 1, 'none', 1, 'generic', 1000],
];

export function defaultMaterials(): MaterialMap {
  const out: MaterialMap = {};
  for (const [id, name, color, roughness, metalness, opacity, texture, textureScale, hatch, density] of ROWS)
    out[id] = { id, name, color, roughness, metalness, opacity, texture, textureScale, hatch, hatchScale: 1, hatchAngle: 0, density };
  return out;
}

const has = (m: object, k: string): boolean => Object.prototype.hasOwnProperty.call(m, k);
const lookup = (m: BIMModel, id: MaterialId): MaterialDef | undefined => {
  if (has(m.materials, id)) return m.materials[id];
  const d = defaultMaterials();
  return has(d, id) ? d[id] : undefined;
};

export function getMaterialDef(m: BIMModel, id: MaterialId): MaterialDef {
  return lookup(m, id) ?? lookup(m, 'generic') ?? defaultMaterials()['generic']!;
}

export function defaultMaterialFor(kind: ElementKind, el?: BIMElement, part?: 'frame'): MaterialId {
  if (part === 'frame') return kind === 'window' ? 'steel' : 'timber';
  switch (kind) {
    case 'wall': {
      if (el && el.material && el.material !== 'generic') return el.material;
      const f = el?.kind === 'wall' ? el.function : undefined;
      return f === 'retaining' ? 'concrete' : f === 'partition' ? 'plaster' : f === 'load_bearing' ? 'blockwork' : 'brick';
    }
    case 'column': case 'beam': case 'slab': case 'stair': return 'concrete';
    case 'roof': return 'roofing_sheet';
    case 'door': case 'furniture': return 'timber';
    case 'window': return 'glass';
    case 'mep_segment': return 'steel';
    default: return 'generic';
  }
}

export function materialForElement(el: BIMElement, model: BIMModel): MaterialDef {
  const o = el.props['materialOverride'];
  if (typeof o === 'string') { const d = lookup(model, o); if (d) return d; }
  const own = el.material && el.material !== 'generic' ? lookup(model, el.material) : undefined;
  return own ?? getMaterialDef(model, defaultMaterialFor(el.kind, el));
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function validate(v: unknown): { def?: MaterialDef; errors: string[] } {
  if (!isRec(v)) return { errors: ['material is not an object'] };
  const errors: string[] = [];
  const str = (k: string): string => {
    const x = v[k];
    if (typeof x === 'string' && x.trim() && x !== '__proto__') return x;
    errors.push(`${k}: non-empty string required`); return '';
  };
  const num = (k: string, lo: number, hi: number): number => {
    const x = v[k];
    if (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi) return x;
    errors.push(`${k}: number in [${lo}, ${hi}] required`); return lo;
  };
  const texture = TEXTURES.find(t => t === v['texture']);
  if (!texture) errors.push('texture: unknown value');
  const def: MaterialDef = {
    id: str('id'), name: str('name'), color: str('color'), roughness: num('roughness', 0, 1), metalness: num('metalness', 0, 1),
    opacity: num('opacity', 0, 1), texture: texture ?? 'none', textureScale: num('textureScale', 0.001, 1000), hatch: str('hatch'),
    hatchScale: num('hatchScale', 0.001, 1000), hatchAngle: num('hatchAngle', -Math.PI * 2, Math.PI * 2), density: num('density', 0, 30000),
  };
  if (def.color && !/^#[0-9a-fA-F]{6}$/.test(def.color)) errors.push('color: #rrggbb required');
  return errors.length ? { errors } : { def, errors };
}

function put(model: BIMModel, draft: unknown): MaterialResult {
  const { def, errors } = validate(draft);
  return def ? { ok: true, id: def.id, materials: { ...model.materials, [def.id]: def }, warnings: [] } : { ok: false, errors };
}

const freeId = (model: BIMModel, base: string): MaterialId => {
  const stem = base.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'material';
  let id = stem;
  for (let i = 2; lookup(model, id); i++) id = `${stem}_${i}`;
  return id;
};

export function createMaterial(model: BIMModel, init: Partial<MaterialDef> & { name: string }): MaterialResult {
  const id = init.id ?? freeId(model, init.name);
  if (lookup(model, id)) return { ok: false, errors: [`id "${id}" already exists`] };
  return put(model, { ...defaultMaterials()['generic'], ...init, id });
}

export function updateMaterial(model: BIMModel, id: MaterialId, patch: Partial<Omit<MaterialDef, 'id'>>): MaterialResult {
  const cur = lookup(model, id);
  return cur ? put(model, { ...cur, ...patch, id }) : { ok: false, errors: [`unknown material "${id}"`] };
}

export function duplicateMaterial(model: BIMModel, id: MaterialId, name?: string): MaterialResult {
  const cur = lookup(model, id);
  if (!cur) return { ok: false, errors: [`unknown material "${id}"`] };
  const n = name ?? `${cur.name} copy`;
  return put(model, { ...cur, name: n, id: freeId(model, n) });
}

export function deleteMaterial(model: BIMModel, id: MaterialId): MaterialResult {
  if (!has(model.materials, id)) return { ok: false, errors: [`"${id}" is not a custom material or override`] };
  const materials = { ...model.materials };
  delete materials[id];
  const used = model.elements.filter(e => e.material === id || e.props['materialOverride'] === id).length;
  const warnings = used && !has(defaultMaterials(), id) ? [`${used} element(s) still reference "${id}" and will fall back`] : [];
  return { ok: true, id, materials, warnings };
}

export function exportMaterials(materials: MaterialMap): string {
  const list = Object.keys(materials).sort().map(k => materials[k]);
  return JSON.stringify({ schema: 'fundi.materials.v1', materials: list }, null, 2);
}

export function importMaterials(text: string): { materials: MaterialMap; warnings: string[] } {
  const materials: MaterialMap = {}, warnings: string[] = [];
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { materials, warnings: ['invalid JSON'] }; }
  if (!isRec(data) || data['schema'] !== 'fundi.materials.v1' || !Array.isArray(data['materials']))
    return { materials, warnings: ['not a fundi.materials.v1 file'] };
  data['materials'].forEach((item: unknown, i: number) => {
    const { def, errors } = validate(item);
    if (!def) { warnings.push(`entry ${i} skipped: ${errors.join('; ')}`); return; }
    if (has(materials, def.id)) warnings.push(`duplicate id "${def.id}": last one kept`);
    materials[def.id] = def;
  });
  return { materials, warnings };
}

export type Rec = Record<string, unknown>;
export const CURRENT_FORMAT = 5;
export const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
export interface Migration { from: number; to: number; run(raw: Rec): Rec }
export interface LegacyV0 {
  version?: 0;
  meta?: { projectName?: string; ncaNumber?: string; [flatKey: string]: unknown };
  levels?: { id: string; name?: string; index?: number; elevation?: number; elev?: number; height?: number }[];
  elements: { id: string; type: string; level?: string; levelId?: string; [field: string]: unknown }[];
  views?: Rec;
}
const META_KEYS = ['name', 'location', 'client', 'ncaProjectNumber', 'date', 'author', 'revision', 'description'];
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const v0to1 = (raw: Rec): Rec => {
  const old: Rec = isRec(raw.meta) ? raw.meta : {};
  const meta: Rec = {};
  const custom: Rec = isRec(old.custom) ? { ...old.custom } : {};
  for (const [k, v] of Object.entries(old)) {
    const key = k === 'projectName' ? 'name' : k === 'ncaNumber' ? 'ncaProjectNumber' : k;
    if (META_KEYS.includes(key)) meta[key] = v;
    else if (key !== 'custom') custom[key] = v;
  }
  meta.custom = custom;
  const storeys = list(raw.levels ?? raw.storeys).map((l, i) => {
    if (!isRec(l)) return l;
    const { elev, ...rest } = l;
    return { ...rest, name: l.name ?? `Level ${i}`, index: l.index ?? i, elevation: l.elevation ?? elev ?? 0, height: l.height ?? 3 };
  });
  const elements = list(raw.elements).map(e => {
    if (!isRec(e)) return e;
    const { type, level, levelId, ...rest } = e;
    return { ...rest, kind: e.kind ?? type, storeyId: e.storeyId ?? levelId ?? level };
  });
  return {
    magic: 'FUNDI', format: 1, schema: 'fundi.bim.v1',
    model: { schema: 'fundi.bim.v1', id: raw.id ?? 'model_legacy', meta, storeys, elements, grids: list(raw.grids), sourceFiles: list(raw.sourceFiles), unresolved: list(raw.unresolved), materials: raw.materials },
    views: isRec(raw.views) ? raw.views : {}, extras: isRec(raw.extras) ? raw.extras : {},
  };
};
const v1to2 = (raw: Rec): Rec => {
  const model = isRec(raw.model) ? { ...raw.model } : raw.model;
  return { ...raw, format: 2, model };
};
const v2to3 = (raw: Rec): Rec => {
  const model = isRec(raw.model) ? { ...raw.model } : raw.model;
  return { ...raw, format: 3, model };
};
const v3to4 = (raw: Rec): Rec => {
  const model = isRec(raw.model) ? { ...raw.model } : raw.model;
  return { ...raw, format: 4, model };
};
const v4to5 = (raw: Rec): Rec => {
  const model = isRec(raw.model) ? { ...raw.model } : raw.model;
  return { ...raw, format: 5, model };
};
export const migrations: Migration[] = [
  { from: 0, to: 1, run: v0to1 },
  { from: 1, to: 2, run: v1to2 },
  { from: 2, to: 3, run: v2to3 },
  { from: 3, to: 4, run: v3to4 },
  { from: 4, to: 5, run: v4to5 },
];
export function migrate(raw: unknown): { data: Rec; applied: number[]; future: boolean } {
  let data: Rec = isRec(raw) ? raw : {};
  let v = typeof data.format === 'number' && Number.isFinite(data.format) ? data.format : 0;
  const applied: number[] = [];
  while (v < CURRENT_FORMAT) {
    const m = migrations.find(x => x.from === v);
    if (!m) break;
    data = m.run(data);
    applied.push(m.from);
    v = m.to;
  }
  return { data, applied, future: v > CURRENT_FORMAT };
}

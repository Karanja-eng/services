import type { BIMElement, BIMModel, Box2, DrawingDoc, ElementKind, ProjectMeta, SiteModel, Storey, UnresolvedItem, Vec2, ViewsState } from './bim-contract';
import { emptyModel } from './bim-store';
import { defaultMaterials } from './materials';
import { ensureCCW, ensureCW } from './geom-poly';
import { CURRENT_FORMAT, isRec, migrate, type Rec } from './fundi-migrate';

export interface FundiExtras { drawings?: DrawingDoc[]; thumbnail?: string; settings?: Record<string, unknown>; qs?: unknown }
export interface LoadError { code: 'gzip' | 'parse' | 'not_fundi' | 'internal'; message: string; position: number }
export interface LoadReport { ok: boolean; error?: LoadError; warnings: string[]; fixes: string[]; applied: number[]; tampered: boolean; readOnly: boolean; compressed: boolean }
export interface LoadResult { model: BIMModel; views: ViewsState; extras: FundiExtras; report: LoadReport }
const APP = { name: 'Fundi', version: '1.0.0' };
const GZIP_MIN = 65536;
const enc = new TextEncoder();

export function canon(v: unknown, depth = 0): unknown {
  if (typeof v === 'number') return !Number.isFinite(v) ? null : Number.isInteger(v) || Math.abs(v) >= 1e9 ? v + 0 : Math.round(v * 1e6) / 1e6 + 0;
  if (typeof v === 'string' || typeof v === 'boolean' || v === null) return v;
  if (typeof v !== 'object' || ArrayBuffer.isView(v) || v instanceof ArrayBuffer || depth > 100) return undefined;
  if (Array.isArray(v)) return v.map(x => canon(x, depth + 1) ?? null);
  if ('toJSON' in v && typeof v.toJSON === 'function') return canon(v.toJSON(), depth + 1);
  const o = v as Rec;
  const out: Rec = {};
  for (const k of Object.keys(o).sort()) {
    if (k === '__proto__') continue;
    const c = canon(o[k], depth + 1);
    if (c !== undefined) out[k] = c;
  }
  return out;
}
export const canonicalString = (v: unknown): string => JSON.stringify(canon(v)) ?? 'null';

function canonicalBytes(root: unknown): Uint8Array {
  const parts: Uint8Array[] = [];
  let buf: string[] = [];
  let pending = 0;
  let total = 0;
  const flush = (): void => {
    const b = enc.encode(buf.join(''));
    parts.push(b);
    total += b.length;
    buf = [];
    pending = 0;
  };
  const put = (s: string): void => {
    buf.push(s);
    pending += s.length;
    if (pending > 1 << 20) flush();
  };
  const emit = (v: unknown, d: number): void => {
    if (d < 3 && Array.isArray(v)) {
      put('[');
      v.forEach((x, i) => { if (i) put(','); emit(x, d + 1); });
      put(']');
    } else if (d < 3 && isRec(v) && !ArrayBuffer.isView(v)) {
      put('{');
      let first = true;
      for (const k of Object.keys(v).sort()) {
        const x = v[k];
        if (x === undefined || typeof x === 'function' || ArrayBuffer.isView(x) || k === '__proto__') continue;
        put(`${first ? '' : ','}${JSON.stringify(k)}:`);
        first = false;
        emit(x, d + 1);
      }
      put('}');
    } else put(canonicalString(v));
  };
  emit(root, 0);
  flush();
  return concat(parts, total);
}
function concat(parts: Uint8Array[], total = parts.reduce((n, p) => n + p.length, 0)): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export async function sha256Hex(data: Uint8Array): Promise<string> {
  try {
    const d = await globalThis.crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>);
    return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}
const pipe = async (data: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(t)).arrayBuffer());
async function gzip(data: Uint8Array): Promise<Uint8Array> {
  try {
    if (typeof CompressionStream !== 'undefined') return await pipe(data, new CompressionStream('gzip'));
    return (await import('fflate')).gzipSync(data, { level: 4, mtime: 0 });
  } catch { return data; }
}
async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') return pipe(data, new DecompressionStream('gzip'));
  return (await import('fflate')).gunzipSync(data);
}

export function normaliseMeta(raw: unknown): { meta: ProjectMeta; warnings: string[] } {
  const r: Rec = isRec(raw) ? raw : {};
  const s = (k: string): string => { const v = r[k]; return typeof v === 'string' ? v.trim() : ''; };
  const meta: ProjectMeta = {
    name: s('name'), location: s('location'), client: s('client'), date: s('date'), author: s('author'), revision: s('revision'), description: s('description'),
    ncaProjectNumber: typeof r.ncaProjectNumber === 'string' ? r.ncaProjectNumber : '', custom: isRec(r.custom) ? r.custom : {},
  };
  const warnings: string[] = [];
  const m = /^(\d{4})-(\d\d)-(\d\d)(T[\d:.]+(Z|[+-]\d\d:?\d\d)?)?$/.exec(meta.date);
  const real = m !== null && new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).toISOString().startsWith(`${m[1]}-${m[2]}-${m[3]}`);
  if (meta.date && !real) warnings.push('meta.date is not a valid ISO date');
  if (!meta.ncaProjectNumber) warnings.push('meta.ncaProjectNumber is empty');
  return { meta, warnings };
}

export async function saveFundi(model: BIMModel, views: ViewsState, extras: FundiExtras = {}): Promise<Uint8Array> {
  const { meta } = normaliseMeta(model.meta);
  const body = canonicalBytes({ model: { ...model, meta }, views, extras });
  const { custom: _custom, description: _description, ...project } = meta;
  const head = JSON.stringify({ magic: 'FUNDI', format: CURRENT_FORMAT, schema: 'fundi.bim.v1', app: APP, savedAt: new Date().toISOString(), project, checksum: await sha256Hex(body) });
  const file = concat([enc.encode(`${head.slice(0, -1)},`), body.subarray(1)]);
  return file.length >= GZIP_MIN ? gzip(file) : file;
}

export function jsonErrorPosition(s: string): number {
  const re = /\s*(?:([{}[\],:])|("[^"\\\x00-\x1f]*(?:\\(?:["\\/bfnrt]|u[\da-fA-F]{4})[^"\\\x00-\x1f]*)*")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null))/y;
  const stack: string[] = [];
  let want = 'v';
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const [, p, str, lit] = m;
    const after = stack.length ? 'c' : 'end';
    if ((want === 'v' || want === 'V') && (str || lit)) want = after;
    else if ((want === 'v' || want === 'V') && (p === '{' || p === '[')) { stack.push(p); want = p === '{' ? 'k' : 'V'; }
    else if ((want === 'k' || want === 'K') && str) want = ':';
    else if (want === ':' && p === ':') want = 'v';
    else if (want === 'c' && p === ',') want = stack.at(-1) === '{' ? 'K' : 'v';
    else if ((want === 'c' || want === 'k' || want === 'V') && p === (stack.at(-1) === '{' ? '}' : ']')) { stack.pop(); want = stack.length ? 'c' : 'end'; }
    else break;
    at = re.lastIndex;
  }
  const ws = /\s*/y;
  ws.lastIndex = at;
  ws.exec(s);
  return ws.lastIndex;
}

const SPEC: Record<ElementKind, [ifc: string, fields: string]> = {
  wall: ['IfcWall', 'path:path closed:b:false thickness:n:0.2 height:n:3 baseOffset:n:0 justification:e:center|left|right function:e:partition|load_bearing|external|retaining|parapet finishes:list bulges:nums'],
  column: ['IfcColumn', 'position:v2 shape:e:rect|circle|L|T width:n:0.3 depth:n:0.3 webThickness:n:0.1 flangeThickness:n:0.1 height:n:3 baseOffset:n:0 rotation:n:0'],
  beam: ['IfcBeam', 'start:v2 end:v2 profile:e:rect|T|I width:n:0.2 depth:n:0.4 flangeWidth:n:0.4 flangeThickness:n:0.1 webThickness:n:0.1 topZ:n:3'],
  slab: ['IfcSlab', 'boundary:ring holes:holes thickness:n:0.15 topZ:n:0 spanDirection:n:0 slabType:e:floor|roof|foundation|landing'],
  roof: ['IfcRoof', 'boundary:ring roofType:e:flat|mono|gable|hip pitchDeg:n:0 ridgeAngle:n:0 overhang:n:0 thickness:n:0.15 baseZ:n:3'],
  door: ['IfcDoor', 'hostWallId:ref distance:n:0 position:v2 rotation:n:0 width:n:0.9 height:n:2.1 sillHeight:n:0 frameWidth:n:0.05 frameDepth:n:0.1 swingSide:e:1|-1 hinge:e:left|right familyId:s:door.single operation:e:single|double|sliding|folding|revolving|opening'],
  window: ['IfcWindow', 'hostWallId:ref distance:n:0 position:v2 rotation:n:0 width:n:1.2 height:n:1.2 sillHeight:n:0.9 frameWidth:n:0.05 frameDepth:n:0.1 swingSide:e:1|-1 hinge:e:left|right familyId:s:window.casement operation:e:casement|fixed|sliding|awning|double_hung|opening panes:n:1'],
  stair: ['IfcStair', 'origin:v2 direction:n:0 width:n:1 shape:e:straight|L|U turn:e:left|right risers:n:17 flightSplit:n:8 riserHeight:n:0.175 treadDepth:n:0.25 landingDepth:n:1 waist:n:0.15 handrail:b:true baseZ:n:0'],
  furniture: ['IfcFurniture', 'position:v2 z:n:0 rotation:n:0 mirrored:b:false familyId:s:furn.chair width:n:0.5 depth:n:0.5 height:n:0.8'],
  space: ['IfcSpace', 'boundary:ring holes:holes number:s: label:s: area:n:0 category:s:'],
  mep_segment: ['IfcFlowSegment', 'system:e:conduit|cable_tray|cold_water|hot_water|drainage|storm|vent|duct_supply|duct_return|duct_exhaust|fire_sprinkler|gas path:path3 section:section circuitId:ref'],
  mep_fixture: ['IfcFlowTerminal', 'fixtureType:s: familyId:s:elec.socket position:v3 rotation:n:0 systems:list circuitId:ref'],
  proxy: ['IfcBuildingElementProxy', 'assemblyId:s: footprint:ring baseZ:n:0 height:n:1'],
};
const BASE = 'name:s: discipline:e:unknown|architectural|structural|electrical|plumbing|hvac|fire|site layer:s:0 material:s:generic confidence:n:1';
const FIELDS = new Map(Object.entries(SPEC).map(([k, [ifc, f]]) => [k, `${BASE} ifcClass:s:${ifc} ${f}`.split(' ').map(x => x.split(':') as [string, string, string?])]));
const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const v2 = (v: unknown): boolean => isRec(v) && num(v.x) && num(v.y);
const v3 = (v: unknown): boolean => v2(v) && num((v as Rec).z);
const arr = (v: unknown, min: number, ok: (x: unknown) => boolean): boolean => Array.isArray(v) && v.length >= min && v.every(ok);
const CHECK: Record<string, (v: unknown) => boolean> = {
  n: num, v2, v3, b: v => typeof v === 'boolean', s: v => typeof v === 'string', ref: v => v === null || typeof v === 'string',
  path: v => arr(v, 2, v2), path3: v => arr(v, 2, v3), ring: v => arr(v, 3, v2), holes: v => arr(v, 0, h => arr(h, 3, v2)), nums: v => arr(v, 0, num), list: Array.isArray,
  section: v => isRec(v) && (v.shape === 'round' ? num(v.diameter) : v.shape === 'rect' && num(v.width) && num(v.height)),
};
const finite = (v: unknown): boolean => typeof v === 'number' ? Number.isFinite(v) : typeof v !== 'object' || v === null || Object.values(v).every(finite);

function checkElement(raw: Rec): { el: Rec; bad: string[]; filled: string[] } {
  const el: Rec = { ...raw };
  const bad: string[] = [];
  const filled: string[] = [];
  const fields = FIELDS.get(String(raw.kind));
  if (!fields) return { el, bad: [`unknown kind ${String(raw.kind)}`], filled };
  if (!isRec(el.props)) { el.props = {}; filled.push('props'); }
  for (const [key, type, def] of fields) {
    const v = el[key];
    const opts = type === 'e' ? def!.split('|') : [];
    const fallback = type === 'n' ? Number(def) : type === 'b' ? def === 'true' : type === 's' ? def : type === 'e' ? (opts[0] === '1' ? 1 : opts[0]) : type === 'holes' || type === 'list' ? [] : type === 'ref' ? null : undefined;
    if (v === undefined) {
      if (fallback !== undefined) { el[key] = fallback; filled.push(key); }
      else if (type !== 'nums') bad.push(`missing ${key}`);
    } else if (type === 'e' ? !opts.includes(String(v)) : !CHECK[type]!(v)) bad.push(`invalid ${key}`);
  }
  if (!finite(el)) bad.push('non-finite number');
  return { el, bad, filled };
}
export const validateElement = (e: unknown): string[] => isRec(e) ? checkElement(e).bad : ['not an object'];

function boundsOf(v: unknown): Box2 {
  const box: Box2 = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
  const walk = (x: unknown): void => {
    if (typeof x !== 'object' || x === null) return;
    if (v2(x)) {
      const p = x as Vec2;
      box.min = { x: Math.min(box.min.x, p.x), y: Math.min(box.min.y, p.y) };
      box.max = { x: Math.max(box.max.x, p.x), y: Math.max(box.max.y, p.y) };
    } else Object.values(x).forEach(walk);
  };
  walk(v);
  return box.min.x <= box.max.x ? box : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
}

export function repair(model: BIMModel): { model: BIMModel; fixes: string[] } {
  const fixes: string[] = [];
  const src = (isRec(model) ? model : {}) as unknown as Rec;
  const list = (k: string): unknown[] => { const v = src[k]; if (Array.isArray(v)) return v; fixes.push(`model.${k} reset`); return []; };
  const clean = <T>(k: string): T[] => list(k).filter(x => { const ok = isRec(x) && finite(x); if (!ok) fixes.push(`dropped invalid ${k} entry`); return ok; }) as T[];
  const storeyIds = new Set<string>();
  const storeys = clean<Storey>('storeys').filter(s => {
    const ok = typeof s.id === 'string' && !storeyIds.has(s.id);
    if (ok) storeyIds.add(s.id); else fixes.push(`dropped duplicate or unnamed storey ${String(s.id)}`);
    return ok;
  });
  const unresolved = clean<UnresolvedItem>('unresolved').slice();
  const raws = list('elements');
  const taken = new Set<string>(raws.flatMap(e => isRec(e) && typeof e.id === 'string' ? [e.id] : []));
  const seen = new Set<string>();
  const next = new Map<string, number>();
  const kept: Rec[] = [];
  let ground: string | undefined;
  raws.forEach((raw, i) => {
    if (!isRec(raw)) { fixes.push(`dropped non-object element at ${i}`); return; }
    const { el, bad, filled } = checkElement(raw);
    let id = typeof el.id === 'string' && el.id ? el.id : '';
    if (!id || seen.has(id)) {
      const stem = id || `el_fix_${i}`;
      let n = next.get(stem) ?? 1;
      let fresh = id ? '' : stem;
      while (!fresh || taken.has(fresh)) fresh = `${stem}~${++n}`;
      next.set(stem, n);
      fixes.push(id ? `duplicate id ${id} renamed ${fresh}` : `assigned id ${fresh}`);
      id = el.id = fresh;
      taken.add(id);
    }
    seen.add(id);
    if (bad.length) {
      const from = isRec(el.source) ? el.source : {};
      unresolved.push({ id, sourceFileId: String(from.fileId ?? ''), ...(typeof from.handle === 'string' ? { handle: from.handle } : {}), layer: String(el.layer ?? '0'), reason: bad.join('; '), bounds: boundsOf(el), ...(FIELDS.has(String(el.kind)) ? { suggestedKind: el.kind as ElementKind } : {}), confidence: 0 });
      fixes.push(`element ${id} moved to unresolved: ${bad.join('; ')}`);
      return;
    }
    if (filled.length) fixes.push(`element ${id}: defaulted ${filled.join(',')}`);
    const c = Math.min(1, Math.max(0, el.confidence as number));
    if (c !== el.confidence) { el.confidence = c; fixes.push(`element ${id}: confidence clamped`); }
    if (typeof el.storeyId !== 'string' || !storeyIds.has(el.storeyId)) {
      ground ??= storeys.find(s => s.elevation === 0)?.id;
      if (ground === undefined) {
        ground = 'storey_ground';
        storeys.push({ id: ground, name: 'Ground', index: 0, elevation: 0, height: 3 });
        storeyIds.add(ground);
        fixes.push('added ground storey');
      }
      el.storeyId = ground;
      fixes.push(`element ${id}: moved to ground storey`);
    }
    if (el.kind === 'slab' || el.kind === 'roof' || el.kind === 'space') {
      const wind = (r: Vec2[], fn: (p: Vec2[]) => Vec2[]): Vec2[] => {
        const out = fn(r.slice());
        if (out.every((p, j) => p.x === r[j]!.x && p.y === r[j]!.y)) return r;
        fixes.push(`element ${id}: winding fixed`);
        return out;
      };
      el.boundary = wind(el.boundary as Vec2[], ensureCCW);
      if (Array.isArray(el.holes)) el.holes = (el.holes as Vec2[][]).map(h => wind(h, ensureCW));
    }
    kept.push(el);
  });
  const walls = new Set(kept.filter(e => e.kind === 'wall').map(e => e.id));
  for (const e of kept) if ((e.kind === 'door' || e.kind === 'window') && e.hostWallId !== null && !walls.has(e.hostWallId)) {
    fixes.push(`element ${String(e.id)}: detached from missing wall ${String(e.hostWallId)}`);
    e.hostWallId = null;
  }
  let materials = src.materials as BIMModel['materials'];
  if (!isRec(materials)) { materials = defaultMaterials(); fixes.push('default materials restored'); }
  let site: SiteModel | undefined;
  if (src.site !== undefined) {
    if (isRec(src.site) && finite(src.site)) site = src.site as unknown as SiteModel;
    else fixes.push('dropped invalid site');
  }
  return {
    model: {
      schema: 'fundi.bim.v1', id: typeof src.id === 'string' ? src.id : 'model_recovered', meta: normaliseMeta(src.meta).meta, storeys,
      elements: kept as unknown as BIMElement[], grids: clean('grids'), sourceFiles: clean('sourceFiles'), materials, unresolved,
      ...(site !== undefined ? { site } : {}),
    },
    fixes,
  };
}
export function repairViews(raw: unknown, fixes: string[] = []): ViewsState {
  const r: Rec = isRec(raw) ? raw : {};
  const list = <T>(k: string): T[] => Array.isArray(r[k]) ? (r[k] as unknown[]).filter(isRec) as T[] : [];
  const tabs = list<ViewsState['tabs'][number]>('tabs');
  let activeTabId = typeof r.activeTabId === 'string' ? r.activeTabId : null;
  if (activeTabId !== null && !tabs.some(t => t.id === activeTabId)) {
    activeTabId = tabs[0]?.id ?? null;
    fixes.push('active tab reset');
  }
  return { sections: list('sections'), elevations: list('elevations'), details: list('details'), savedViews: list('savedViews'), tabs, activeTabId, custom: isRec(r.custom) ? r.custom : {} };
}

export async function loadFundi(input: Uint8Array | string): Promise<LoadResult> {
  const report: LoadReport = { ok: false, warnings: [], fixes: [], applied: [], tampered: false, readOnly: false, compressed: false };
  const fail = (code: LoadError['code'], message: string, position: number): LoadResult => {
    report.error = { code, message, position };
    return { model: emptyModel(), views: repairViews({}), extras: {}, report };
  };
  try {
    let bytes = typeof input === 'string' ? undefined : input;
    if (bytes && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      report.compressed = true;
      try { bytes = await gunzip(bytes); } catch (e) { return fail('gzip', `corrupt or truncated gzip: ${String(e)}`, input.length); }
    }
    const text = (bytes ? new TextDecoder().decode(bytes) : (input as string)).replace(/^﻿/, '');
    let raw: unknown;
    try { raw = JSON.parse(text); } catch (e) { return fail('parse', String(e), jsonErrorPosition(text)); }
    if (!isRec(raw) || (raw.magic !== 'FUNDI' && !Array.isArray(raw.elements))) return fail('not_fundi', 'not a Fundi project', 0);
    const sum = raw.checksum;
    if (typeof sum === 'string' && sum) {
      const mark = `"checksum":"${sum}",`;
      const at = text.indexOf(mark);
      let match = at >= 0 && (await sha256Hex(enc.encode(`{${text.slice(at + mark.length)}`))) === sum;
      if (!match) {
        const actual = await sha256Hex(canonicalBytes({ model: raw.model, views: raw.views, extras: raw.extras }));
        if (!actual) report.warnings.push('checksum could not be verified');
        match = !actual || actual === sum;
      }
      report.tampered = !match;
    } else report.tampered = typeof raw.format === 'number' && raw.format >= 1;
    if (report.tampered) report.warnings.push('tampered: checksum mismatch');
    const { data, applied, future } = migrate(raw);
    report.applied = applied;
    report.readOnly = future;
    if (future) report.warnings.push(`file format ${String(data.format)} is newer than ${CURRENT_FORMAT}; opened read-only`);
    if (!isRec(data.model)) return fail('not_fundi', 'missing model', 0);
    const fixed = repair(data.model as unknown as BIMModel);
    report.fixes = fixed.fixes;
    report.warnings.push(...normaliseMeta(data.model.meta).warnings);
    const views = repairViews(data.views, report.fixes);
    report.ok = true;
    return { model: fixed.model, views, extras: isRec(data.extras) ? (data.extras as FundiExtras) : {}, report };
  } catch (e) { return fail('internal', String(e), 0); }
}

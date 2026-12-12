import type { BIMElement, BIMModel, DoorElement, Id, StairElement, Vec2, WindowElement } from './bim-contract';
import { bulgePolyline, polylineLength } from './geom-core';

export type PV = boolean | number | string | { i: number } | { id: string } | { l: number };
export interface PsetDef { name: string; props: [string, PV][] }
export type QItem = ['L' | 'A' | 'V', string, number];
export interface QtoDef { name: string; items: QItem[] }
export type OpenEl = DoorElement | WindowElement;
export interface PCtx { model: BIMModel; byId: Map<Id, BIMElement>; opens: Map<Id, OpenEl[]>; n: number }

export const fin = (n: number, d = 0): number => (Number.isFinite(n) ? n : d);
export const pos = (n: number, d: number): number => (Number.isFinite(n) && n > 0 ? n : d);
export const real = (n: number): string => { let s = String(+fin(n).toFixed(6)); if (/e/i.test(s)) s = '0'; return s.includes('.') ? s : `${s}.`; };
export const esc = (s: string): string => s.replace(/[\\']/g, m => m + m).replace(/[^\x20-\x7e]/gu, ch => { const c = ch.codePointAt(0) ?? 63; return c > 0xffff ? `\\X4\\${c.toString(16).toUpperCase().padStart(8, '0')}\\X0\\` : `\\X2\\${c.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`; });
export const pvRaw = (v: PV): string => typeof v === 'boolean' ? `IFCBOOLEAN(${v ? '.T.' : '.F.'})` : typeof v === 'number' ? `IFCREAL(${real(v)})` : typeof v === 'string' ? `IFCLABEL('${esc(v)}')` : 'i' in v ? `IFCINTEGER(${Math.round(fin(v.i))})` : 'id' in v ? `IFCIDENTIFIER('${esc(v.id)}')` : `IFCPOSITIVELENGTHMEASURE(${real(pos(v.l, 0.001))})`;
export const sa = (p: Vec2[]): number => { let a = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; a += u.x * v.y - v.x * u.y; } return a / 2; };
const pm = (p: Vec2[]): number => { let s = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; s += Math.hypot(v.x - u.x, v.y - u.y); } return s; };

const cache = new WeakMap<BIMModel, PCtx>();
export function makeCtx(model: BIMModel): PCtx {
  const h = cache.get(model);
  if (h && h.n === model.elements.length) return h;
  const byId = new Map<Id, BIMElement>(), opens = new Map<Id, OpenEl[]>();
  for (const e of model.elements) {
    byId.set(e.id, e);
    if ((e.kind === 'door' || e.kind === 'window') && e.hostWallId) { const l = opens.get(e.hostWallId); if (l) l.push(e); else opens.set(e.hostWallId, [e]); }
  }
  const c: PCtx = { model, byId, opens, n: model.elements.length };
  cache.set(model, c);
  return c;
}

export function stairSplit(s: StairElement): number[] {
  const n = Math.max(1, Math.round(fin(s.risers, 1)));
  if (s.shape === 'straight' || n < 4) return [n];
  const f = Math.round(fin(s.flightSplit)), a = f >= 2 && f <= n - 2 ? f : Math.floor(n / 2);
  return [a, n - a];
}

export function psetsFor(el: BIMElement, c: PCtx): PsetDef[] {
  const P = el.props, out: PsetDef[] = [];
  const fl = (ks: string[], d: boolean): boolean => { for (const k of ks) { const v = P[k]; if (typeof v === 'boolean') return v; if (typeof v === 'string' && /^(true|false)$/i.test(v)) return v.toLowerCase() === 'true'; } return d; };
  const ref: [string, PV] = ['Reference', { id: el.name || el.id }];
  const ext = (d: boolean): [string, PV] => ['IsExternal', fl(['IsExternal', 'isExternal'], d)];
  const ld = (d: boolean): [string, PV] => ['LoadBearing', fl(['LoadBearing', 'loadBearing'], d)];
  const fr: [string, PV] = ['FireRating', typeof P.FireRating === 'string' ? P.FireRating : ''];
  const hostExt = (e: OpenEl): boolean => { const h = e.hostWallId ? c.byId.get(e.hostWallId) : undefined; return h?.kind === 'wall' && (h.function === 'external' || h.function === 'parapet'); };
  switch (el.kind) {
    case 'wall': out.push({ name: 'Pset_WallCommon', props: [ref, ext(el.function === 'external' || el.function === 'parapet'), ld(el.function === 'load_bearing' || el.function === 'retaining'), fr] }); break;
    case 'column': out.push({ name: 'Pset_ColumnCommon', props: [ref, ext(false), ld(true), fr] }); break;
    case 'beam': out.push({ name: 'Pset_BeamCommon', props: [ref, ['Span', { l: Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) }], ext(false), ld(true), fr] }); break;
    case 'slab': out.push({ name: 'Pset_SlabCommon', props: [ref, ['PredefinedType', { floor: 'FLOOR', roof: 'ROOF', foundation: 'BASESLAB', landing: 'LANDING' }[el.slabType]], ext(el.slabType === 'roof'), ld(el.slabType !== 'landing'), fr] }); break;
    case 'door': out.push({ name: 'Pset_DoorCommon', props: [ref, ext(hostExt(el)), fr, ['HandicapAccessible', el.width >= 0.9]] }); break;
    case 'window': out.push({ name: 'Pset_WindowCommon', props: [ref, ext(hostExt(el)), fr] }); break;
    case 'stair': { const n = Math.max(1, Math.round(fin(el.risers, 1))); out.push({ name: 'Pset_StairCommon', props: [ref, ['NumberOfRiser', { i: n }], ['NumberOfTreads', { i: n - stairSplit(el).length }], ['RiserHeight', { l: el.riserHeight }], ['TreadLength', { l: el.treadDepth }], ext(false), fr] }); break; }
    case 'space': out.push({ name: 'Pset_SpaceCommon', props: [['Reference', { id: el.number || el.name }], ['Category', el.category || ''], ['IsExternal', fl(['IsExternal'], false)], ['GrossPlannedArea', Math.abs(sa(el.boundary))], ['NetPlannedArea', Math.abs(sa(el.boundary)) - el.holes.reduce((a, h) => a + Math.abs(sa(h)), 0)]] }); break;
    case 'roof': out.push({ name: 'Pset_RoofCommon', props: [ref, ext(true), fr] }); break;
    default: break;
  }
  const src = el.source, cp: [string, PV][] = [['confidence', fin(el.confidence)]];
  if (src) cp.push(['sourceFile', c.model.sourceFiles.find(f => f.id === src.fileId)?.name ?? src.fileId]);
  cp.push(['layer', el.layer], ['discipline', el.discipline]);
  for (const k of Object.keys(P).sort()) { const v = P[k]; if (!k || v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) || cp.some(x => x[0] === k)) continue; cp.push([k, v]); }
  out.push({ name: 'Pset_FundiStudio', props: cp });
  return out;
}

export function qtoFor(el: BIMElement, c: PCtx, s23: boolean): QtoDef | null {
  const nm = (b: string): string => (s23 ? 'BaseQuantities' : `Qto_${b}BaseQuantities`);
  switch (el.kind) {
    case 'wall': {
      const len = polylineLength(bulgePolyline(el.path, el.bulges, el.closed), el.closed), t = pos(el.thickness, 0.2), h = pos(el.height, 3), g = len * h;
      const net = Math.max(0, g - (c.opens.get(el.id) ?? []).reduce((a, o) => a + fin(o.width) * fin(o.height), 0));
      return { name: nm('Wall'), items: [['L', 'Length', len], ['L', 'Width', t], ['L', 'Height', h], ['A', 'GrossSideArea', g], ['A', 'NetSideArea', net], ['V', 'GrossVolume', g * t], ['V', 'NetVolume', net * t]] };
    }
    case 'slab': {
      const g = Math.abs(sa(el.boundary)), net = Math.max(0, g - el.holes.reduce((a, h) => a + Math.abs(sa(h)), 0)), t = pos(el.thickness, 0.2);
      return { name: nm('Slab'), items: [['L', 'Depth', t], ['L', 'Perimeter', pm(el.boundary)], ['A', 'GrossArea', g], ['A', 'NetArea', net], ['V', 'GrossVolume', g * t], ['V', 'NetVolume', net * t]] };
    }
    case 'column': {
      const w = pos(el.width, 0.3), d = el.shape === 'circle' ? w : pos(el.depth, w), h = pos(el.height, 3), wt = pos(el.webThickness, w / 3), ft = pos(el.flangeThickness, wt);
      const a = el.shape === 'circle' ? Math.PI * w * w / 4 : el.shape === 'L' ? Math.min(w * d, wt * d + (w - wt) * ft) : el.shape === 'T' ? Math.min(w * d, w * ft + wt * (d - ft)) : w * d;
      const p = el.shape === 'circle' ? Math.PI * w : 2 * (w + d);
      return { name: nm('Column'), items: [['L', 'Length', h], ['A', 'CrossSectionArea', a], ['A', 'OuterSurfaceArea', p * h], ['A', 'GrossSurfaceArea', p * h], ['V', 'GrossVolume', a * h], ['V', 'NetVolume', a * h]] };
    }
    case 'beam': {
      const len = Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y), w = pos(el.width, 0.2), d = pos(el.depth, 0.4), fw = pos(el.flangeWidth, w), ft = pos(el.flangeThickness, d / 4), wt = pos(el.webThickness, w);
      const a = Math.max(0, el.profile === 'T' ? fw * ft + wt * (d - ft) : el.profile === 'I' ? 2 * fw * ft + wt * (d - 2 * ft) : w * d);
      const p = el.profile === 'T' ? 2 * fw + 2 * d : el.profile === 'I' ? 4 * fw - 2 * wt + 2 * d : 2 * (w + d);
      return { name: nm('Beam'), items: [['L', 'Length', len], ['A', 'CrossSectionArea', a], ['A', 'OuterSurfaceArea', p * len], ['A', 'GrossSurfaceArea', p * len], ['V', 'GrossVolume', a * len], ['V', 'NetVolume', a * len]] };
    }
    case 'door': return { name: nm('Door'), items: [['L', 'Width', el.width], ['L', 'Height', el.height], ['A', 'Area', el.width * el.height]] };
    case 'window': return { name: nm('Window'), items: [['L', 'Width', el.width], ['L', 'Height', el.height], ['A', 'Area', el.width * el.height]] };
    case 'space': {
      const g = Math.abs(sa(el.boundary)), net = Math.max(0, g - el.holes.reduce((a, h) => a + Math.abs(sa(h)), 0)), h = pos(c.model.storeys.find(s => s.id === el.storeyId)?.height ?? 3, 3);
      return { name: nm('Space'), items: [['L', 'Height', h], ['L', 'GrossPerimeter', pm(el.boundary)], ['A', 'GrossFloorArea', g], ['A', 'NetFloorArea', net], ['V', 'GrossVolume', g * h], ['V', 'NetVolume', net * h]] };
    }
    default: return null;
  }
}

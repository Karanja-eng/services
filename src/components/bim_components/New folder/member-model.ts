import type { BIMModel, BIMElement, WallElement, BeamElement, ColumnElement, SlabElement, FinishLayer, Vec2, Command, Id, MaterialId } from './bim-contract';
import { orientedBBox, angleOf, sub2, dist2, segIntersect, polylineLength } from './geom-core';
import { pointInPolygon, ensureCW, ensureCCW, polyArea } from './geom-poly';
import { Commands, newId } from './bim-store';

export type Member = WallElement | BeamElement | ColumnElement | SlabElement;
export type MemberKind = Member['kind'];
export type Severity = 'info' | 'warning';
export interface MemberWarning { code: string; message: string; severity: Severity }
export interface Analysis { warnings: MemberWarning[]; derived: Record<string, number> }
export type Result = { ok: true; command: Command } | { ok: false; error: string };

/** Engineering sanity thresholds (advisory only, never blocking). Override per call via `rules`. */
export const RULES = {
  /** Wall slenderness h/t_core limit, non-load-bearing (EC6/BS 5628 practical limit 27). */
  wallSlenderness: 27,
  /** Wall slenderness h/t_core limit, load-bearing (EC6 effective-slenderness guidance ~20 for unreinforced). */
  wallSlendernessLB: 20,
  /** Minimum core thickness for load-bearing walls (m). */
  wallMinThkLB: 0.15,
  /** Beam span/depth upper limit; simply supported RC guidance span/d ≈ 12–20 (EC2 basic ratios). */
  beamSpanDepth: 20,
  /** Lower bound of the span/depth guidance band (reported in messages). */
  beamSpanDepthGuideMin: 12,
  /** Minimum beam (web) width (m). */
  beamMinWidth: 0.15,
  /** Max depth/width ratio before lateral-torsional stability concern. */
  beamDepthWidth: 4,
  /** Minimum column dimension (m), EC2 / BS 8110 practical minimum. */
  colMinDim: 0.2,
  /** Clear height / min dimension limit for braced short-column guidance (BS 8110 le/h ≤ 15). */
  colSlenderness: 15,
  /** Slab short span / thickness limit (deflection guidance). */
  slabSpanThk: 30,
  /** long/short span ratio above which slab is classed one-way. */
  slabTwoWayRatio: 2,
  /** Minimum slab thickness (m). */
  slabMinThk: 0.1,
};
export type Rules = typeof RULES;

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): boolean => fin(v) && v > 0 && v < 1000;
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 80;
const oneOf = (...a: string[]) => (v: unknown): boolean => typeof v === 'string' && a.includes(v);
const isPt = (p: unknown): boolean => isRec(p) && fin(p.x) && fin(p.y);
const isFinishes = (v: unknown): boolean => Array.isArray(v) && v.every(f => isRec(f) && (f.side === 'left' || f.side === 'right') && str(f.material) && pos(f.thickness));
const safe = (v: number): number => (Number.isFinite(v) ? v : 0);
const mm = (m: number): string => `${Math.round(m * 1000)} mm`;
const ok = (command: Command): Result => ({ ok: true, command });
const err = (error: string): Result => ({ ok: false, error });
const W = (code: string, message: string, severity: Severity = 'warning'): MemberWarning => ({ code, message, severity });
const rec = (o: object): Record<string, unknown> => Object.fromEntries(Object.entries(o));
const clone = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const axisAngle = (a: number): number => { if (!fin(a)) return 0; const x = a % Math.PI; const y = x < 0 ? x + Math.PI : x; return y > Math.PI - 1e-9 ? 0 : y; };

const FIELDS: Record<string, (v: unknown) => boolean> = {
  thickness: pos, height: pos, width: pos, depth: pos, flangeWidth: pos, flangeThickness: pos, webThickness: pos,
  topZ: fin, baseOffset: fin, rotation: fin, spanDirection: fin, material: str, finishes: isFinishes, props: isRec,
  function: oneOf('load_bearing', 'partition', 'external', 'retaining', 'parapet'), justification: oneOf('center', 'left', 'right'),
  profile: oneOf('rect', 'T', 'I'), shape: oneOf('rect', 'circle', 'L', 'T'), slabType: oneOf('floor', 'roof', 'foundation', 'landing'),
  holes: v => Array.isArray(v) && v.every(r => Array.isArray(r) && r.length >= 3 && r.every(isPt)),
};
export const MEMBER_KEYS: Record<MemberKind, readonly string[]> = {
  wall: ['thickness', 'height', 'baseOffset', 'function', 'justification', 'material', 'finishes'],
  beam: ['profile', 'width', 'depth', 'flangeWidth', 'flangeThickness', 'webThickness', 'topZ', 'material'],
  column: ['shape', 'width', 'depth', 'webThickness', 'flangeThickness', 'height', 'baseOffset', 'rotation', 'material'],
  slab: ['thickness', 'topZ', 'spanDirection', 'slabType', 'material', 'holes', 'props'],
};
export const TYPE_KEYS: Record<MemberKind, readonly string[]> = {
  wall: ['thickness', 'height', 'function', 'justification', 'material', 'finishes'],
  beam: ['profile', 'width', 'depth', 'flangeWidth', 'flangeThickness', 'webThickness', 'material'],
  column: ['shape', 'width', 'depth', 'webThickness', 'flangeThickness', 'height', 'material'],
  slab: ['thickness', 'slabType', 'material'],
};
const KINDS: readonly string[] = ['wall', 'beam', 'column', 'slab'];
export const isMember = (e: BIMElement | undefined): e is Member => !!e && KINDS.includes(e.kind);

function checkShape(e: Member): string | null {
  if (e.kind === 'beam' && e.profile !== 'rect') {
    if (e.webThickness > e.flangeWidth) return 'Web thicker than flange';
    if ((e.profile === 'I' ? 2 : 1) * e.flangeThickness >= e.depth) return 'Flanges exceed beam depth';
  }
  if (e.kind === 'column' && (e.shape === 'L' || e.shape === 'T') && (e.webThickness >= e.width || e.flangeThickness >= e.depth)) return 'Leg thickness exceeds section';
  return null;
}
const upd = (label: string, patches: { id: Id; patch: Partial<BIMElement> }[]): Command => Commands.composite(label, [Commands.updateElements(patches)]);

export function editMember<E extends Member>(el: E, patch: Partial<E>, label = `Edit ${el.kind}`): Result {
  if (el.locked) return err(`${el.name || el.id} is locked`);
  const p = rec(patch);
  for (const [k, v] of Object.entries(p)) {
    if (!MEMBER_KEYS[el.kind].includes(k)) return err(`Field ${k} is not editable on ${el.kind}`);
    const f = FIELDS[k]; if (f && !f(v)) return err(`Invalid ${k}`);
  }
  const bad = checkShape({ ...el, ...patch }); if (bad) return err(bad);
  return ok(upd(label, [{ id: el.id, patch: p as Partial<BIMElement> }]));
}

export const setWallThickness = (w: WallElement, t: number): Result => editMember(w, { thickness: t }, 'Wall thickness');
export const setWallHeight = (w: WallElement, h: number): Result => editMember(w, { height: h }, 'Wall height');
export const setWallFunction = (w: WallElement, f: WallElement['function']): Result => editMember(w, { function: f }, 'Wall function');
export const setWallJustification = (w: WallElement, j: WallElement['justification']): Result => editMember(w, { justification: j }, 'Wall justification');
export const setWallCoreMaterial = (w: WallElement, m: MaterialId): Result => editMember(w, { material: m }, 'Wall core material');
export const sideThickness = (w: WallElement, side: 'left' | 'right'): number => w.finishes.reduce((s, f) => s + (f.side === side && fin(f.thickness) ? f.thickness : 0), 0);
export const wallTotalThickness = (w: WallElement): number => safe(w.thickness) + sideThickness(w, 'left') + sideThickness(w, 'right');
const inR = (i: number, n: number): boolean => Number.isInteger(i) && i >= 0 && i < n;
const setFin = (w: WallElement, f: FinishLayer[], label: string): Result => editMember(w, { finishes: f }, label);
export function addFinish(w: WallElement, layer: FinishLayer, index = w.finishes.length): Result {
  const f = w.finishes.slice(); f.splice(Math.max(0, Math.min(f.length, Math.trunc(fin(index) ? index : f.length))), 0, { ...layer });
  return setFin(w, f, 'Add finish layer');
}
export const removeFinish = (w: WallElement, i: number): Result => (inR(i, w.finishes.length) ? setFin(w, w.finishes.filter((_, j) => j !== i), 'Remove finish layer') : err('No such layer'));
export function moveFinish(w: WallElement, from: number, to: number): Result {
  const n = w.finishes.length; if (!inR(from, n) || !inR(to, n)) return err('No such layer'); if (from === to) return err('Nothing to move');
  const f = w.finishes.slice(); const [x] = f.splice(from, 1); f.splice(to, 0, x);
  return setFin(w, f, 'Reorder finish layers');
}
export const updateFinish = (w: WallElement, i: number, patch: Partial<FinishLayer>): Result =>
  inR(i, w.finishes.length) ? setFin(w, w.finishes.map((f, j) => (j === i ? { ...f, ...patch } : f)), 'Edit finish layer') : err('No such layer');

export interface WallPreset { name: string; core: number; material: MaterialId; finishes: FinishLayer[]; fn?: WallElement['function'] }
const pl = (t: number): FinishLayer[] => [{ side: 'left', material: 'plaster', thickness: t }, { side: 'right', material: 'plaster', thickness: t }];
export const WALL_PRESETS: readonly WallPreset[] = [
  { name: '200 stone', core: 0.2, material: 'stone', finishes: [] },
  { name: '150 blockwork + 15 plaster both sides', core: 0.15, material: 'blockwork', finishes: pl(0.015) },
  { name: '225 brick', core: 0.225, material: 'brick', finishes: [] },
  { name: '100 partition + 12 plaster', core: 0.1, material: 'blockwork', finishes: pl(0.012), fn: 'partition' },
  { name: '300 RC + 20 finish', core: 0.3, material: 'concrete', finishes: [{ side: 'left', material: 'plaster', thickness: 0.02 }] },
];
export function applyWallPreset(w: WallElement, name: string): Result {
  const p = WALL_PRESETS.find(x => x.name === name); if (!p) return err(`Unknown preset ${name}`);
  return editMember(w, { thickness: p.core, material: p.material, finishes: p.finishes.map(f => ({ ...f })), ...(p.fn ? { function: p.fn } : {}) }, `Wall preset ${p.name}`);
}

export function analyzeWall(w: WallElement, _m: BIMModel, r: Partial<Rules> = {}): Analysis {
  const R = { ...RULES, ...r }, ws: MemberWarning[] = [], t = w.thickness, h = w.height, lb = w.function === 'load_bearing';
  const len = w.path.length > 1 ? polylineLength(w.path, w.closed) : 0, sl = t > 0 ? h / t : NaN;
  if (!(t > 0) || !(h > 0)) ws.push(W('wall.dims', 'Thickness and height must be positive'));
  else {
    const lim = lb ? R.wallSlendernessLB : R.wallSlenderness;
    if (sl > lim) ws.push(W('wall.slenderness', `Slenderness h/t = ${sl.toFixed(1)} exceeds ${lim}${lb ? ' (load-bearing)' : ''}`));
    if (lb && t < R.wallMinThkLB) ws.push(W('wall.minThickness', `Load-bearing core ${mm(t)} < ${mm(R.wallMinThkLB)}`));
  }
  const total = wallTotalThickness(w);
  return { warnings: ws, derived: { thickness: safe(t), finishLeft: sideThickness(w, 'left'), finishRight: sideThickness(w, 'right'), total, height: safe(h), length: safe(len), slenderness: safe(sl), area: safe(len * h) } };
}

export const beamSpan = (b: BeamElement): number => safe(dist2(b.start, b.end));
export const beamSpanDirection = (b: BeamElement): number => axisAngle(angleOf(sub2(b.end, b.start)));
export const editBeam = (b: BeamElement, p: Partial<BeamElement>): Result => editMember(b, p, 'Edit beam');
export function analyzeBeam(b: BeamElement, _m: BIMModel, r: Partial<Rules> = {}): Analysis {
  const R = { ...RULES, ...r }, ws: MemberWarning[] = [], L = beamSpan(b), d = b.depth;
  const bw = b.profile === 'rect' ? b.width : b.webThickness, bf = b.profile === 'rect' ? b.width : b.flangeWidth;
  const sd = d > 0 ? L / d : NaN, dw = bf > 0 ? d / bf : NaN;
  if (!(d > 0) || !(bw > 0)) ws.push(W('beam.dims', 'Width and depth must be positive'));
  else {
    if (sd > R.beamSpanDepth) ws.push(W('beam.spanDepth', `Span/depth ${sd.toFixed(1)} > ${R.beamSpanDepth} (simply supported RC guidance ${R.beamSpanDepthGuideMin}–${R.beamSpanDepth})`));
    if (bw < R.beamMinWidth) ws.push(W('beam.minWidth', `Width ${mm(bw)} < ${mm(R.beamMinWidth)}`));
    if (dw > R.beamDepthWidth) ws.push(W('beam.depthWidth', `Depth/width ${dw.toFixed(1)} > ${R.beamDepthWidth}: check lateral stability`));
  }
  if (L < 1e-6) ws.push(W('beam.zeroSpan', 'Beam has zero span'));
  return { warnings: ws, derived: { span: L, spanDirection: beamSpanDirection(b), spanDepth: safe(sd), depthWidth: safe(dw), area: safe(profileArea(beamProfile(b))) } };
}

export const editColumn = (c: ColumnElement, p: Partial<ColumnElement>): Result => editMember(c, p, 'Edit column');
export const columnMinDim = (c: ColumnElement): number => (c.shape === 'circle' ? c.width : Math.min(c.width, c.depth));
export function analyzeColumn(c: ColumnElement, _m: BIMModel, r: Partial<Rules> = {}): Analysis {
  const R = { ...RULES, ...r }, ws: MemberWarning[] = [], md = columnMinDim(c), sl = md > 0 ? c.height / md : NaN;
  if (!(md > 0) || !(c.height > 0)) ws.push(W('column.dims', 'Dimensions and height must be positive'));
  else {
    if (md < R.colMinDim) ws.push(W('column.minDim', `Min dimension ${mm(md)} < ${mm(R.colMinDim)}`));
    if (sl > R.colSlenderness) ws.push(W('column.slenderness', `Clear height/min dim ${sl.toFixed(1)} > ${R.colSlenderness} (braced guidance)`));
  }
  return { warnings: ws, derived: { minDim: safe(md), slenderness: safe(sl), height: safe(c.height), area: safe(profileArea(columnProfile(c))) } };
}

export function slabSpans(s: SlabElement): { short: number; long: number; auto: number } | null {
  if (s.boundary.length < 3 || !s.boundary.every(isPt)) return null;
  const o = orientedBBox(s.boundary), u = 2 * o.halfU, v = 2 * o.halfV, a = angleOf(o.axisU);
  if (!(Math.min(u, v) > 1e-9)) return null;
  return u <= v ? { short: u, long: v, auto: axisAngle(a) } : { short: v, long: u, auto: axisAngle(a + Math.PI / 2) };
}
export function setSlabSpanDirection(s: SlabElement, angle: number | null): Result {
  if (angle === null) { const sp = slabSpans(s); if (!sp) return err('Slab boundary is degenerate'); return editMember(s, { spanDirection: sp.auto, props: { ...s.props, spanAuto: true } }, 'Slab span auto'); }
  return fin(angle) ? editMember(s, { spanDirection: axisAngle(angle), props: { ...s.props, spanAuto: false } }, 'Slab span direction') : err('Invalid angle');
}
export const editSlab = (s: SlabElement, p: Partial<SlabElement>): Result => editMember(s, p, 'Edit slab');
export function analyzeSlab(s: SlabElement, _m: BIMModel, r: Partial<Rules> = {}): Analysis {
  const R = { ...RULES, ...r }, ws: MemberWarning[] = [], sp = slabSpans(s), t = s.thickness;
  const area = safe(Math.abs(polyArea(s.boundary)) - s.holes.reduce((a, h) => a + Math.abs(polyArea(h)), 0));
  if (!sp) { ws.push(W('slab.boundary', 'Slab boundary is degenerate')); return { warnings: ws, derived: { thickness: safe(t), area } }; }
  const ratio = sp.long / sp.short, oneWay = ratio > R.slabTwoWayRatio, st = t > 0 ? sp.short / t : NaN;
  ws.push(W('slab.class', `${oneWay ? 'One-way' : 'Two-way'} slab (long/short = ${ratio.toFixed(2)})`, 'info'));
  if (!(t > 0)) ws.push(W('slab.dims', 'Thickness must be positive'));
  else {
    if (t < R.slabMinThk) ws.push(W('slab.minThickness', `Thickness ${mm(t)} < ${mm(R.slabMinThk)}`));
    if (st > R.slabSpanThk) ws.push(W('slab.spanThickness', `Span/thickness ${st.toFixed(1)} > ${R.slabSpanThk}`));
  }
  return { warnings: ws, derived: { thickness: safe(t), shortSpan: sp.short, longSpan: sp.long, ratio, oneWay: oneWay ? 1 : 0, spanThickness: safe(st), spanDirectionAuto: sp.auto, spanDirection: safe(s.spanDirection), spanOverride: s.props.spanAuto === false ? 1 : 0, area } };
}

export interface OpeningSpec { shape: 'rect' | 'circle'; center: Vec2; width: number; height: number; rotation?: number }
export const CIRCLE_SEGS = 32;
export function openingRing(o: OpeningSpec): Vec2[] | null {
  if (!isPt(o.center) || !pos(o.width) || (o.shape !== 'circle' && !pos(o.height))) return null;
  const r = fin(o.rotation) ? o.rotation : 0, c = Math.cos(r), s = Math.sin(r), hw = o.width / 2, hh = o.shape === 'circle' ? hw : o.height / 2;
  const pts = o.shape === 'circle' ? Array.from({ length: CIRCLE_SEGS }, (_, i) => ({ x: hw * Math.cos((2 * Math.PI * i) / CIRCLE_SEGS), y: hw * Math.sin((2 * Math.PI * i) / CIRCLE_SEGS) }))
    : [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ x: x * hw, y: y * hh }));
  return ensureCW(pts.map(p => ({ x: o.center.x + p.x * c - p.y * s, y: o.center.y + p.x * s + p.y * c })));
}
export function openingSpecOf(h: Vec2[]): OpeningSpec {
  const xs = h.map(p => p.x), ys = h.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { shape: h.length >= 12 ? 'circle' : 'rect', center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, width: x1 - x0, height: y1 - y0 };
}
const inside = (p: Vec2, ring: Vec2[]): boolean => pointInPolygon(p, { outer: ensureCCW(ring), holes: [] }) !== 'out';
function edgesCross(a: Vec2[], b: Vec2[]): boolean {
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (segIntersect(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  return false;
}
export function validateOpening(s: SlabElement, ring: Vec2[], skip = -1): string | null {
  const outer = { outer: ensureCCW(s.boundary), holes: [] };
  if (!ring.every(p => pointInPolygon(p, outer) === 'in') || edgesCross(ring, s.boundary)) return 'Opening must lie inside the slab boundary';
  for (let j = 0; j < s.holes.length; j++) {
    const h = s.holes[j]; if (j === skip || h.length < 3) continue;
    if (edgesCross(ring, h) || inside(ring[0], h) || inside(h[0], ring)) return `Opening overlaps opening ${j + 1}`;
  }
  return null;
}
function withOpening(s: SlabElement, o: OpeningSpec, i: number, label: string): Result {
  const ring = openingRing(o); if (!ring) return err('Invalid opening size or centre');
  const bad = validateOpening(s, ring, i); if (bad) return err(bad);
  return editMember(s, { holes: i < 0 ? [...s.holes, ring] : s.holes.map((h, j) => (j === i ? ring : h)) }, label);
}
export const addSlabOpening = (s: SlabElement, o: OpeningSpec): Result => withOpening(s, o, -1, 'Add slab opening');
export const resizeSlabOpening = (s: SlabElement, i: number, o: OpeningSpec): Result => (inR(i, s.holes.length) ? withOpening(s, o, i, 'Edit slab opening') : err('No such opening'));
export const removeSlabOpening = (s: SlabElement, i: number): Result => (inR(i, s.holes.length) ? editMember(s, { holes: s.holes.filter((_, j) => j !== i) }, 'Remove slab opening') : err('No such opening'));

export function beamProfile(b: BeamElement): Vec2[] {
  const d = b.depth, w = b.width / 2, f = b.flangeWidth / 2, t = b.flangeThickness, h = b.webThickness / 2;
  if (b.profile === 'rect') return [{ x: -w, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: -w, y: d }];
  if (b.profile === 'T') return [[-f, 0], [f, 0], [f, t], [h, t], [h, d], [-h, d], [-h, t], [-f, t]].map(([x, y]) => ({ x, y }));
  return [[-f, 0], [f, 0], [f, t], [h, t], [h, d - t], [f, d - t], [f, d], [-f, d], [-f, d - t], [-h, d - t], [-h, t], [-f, t]].map(([x, y]) => ({ x, y }));
}
export function columnProfile(c: ColumnElement): Vec2[] {
  const w = c.width, d = c.depth, tw = c.webThickness, tf = c.flangeThickness;
  const raw: number[][] = c.shape === 'circle' ? Array.from({ length: 24 }, (_, i) => [(w / 2) * Math.cos((i * Math.PI) / 12), (w / 2) * Math.sin((i * Math.PI) / 12)])
    : c.shape === 'L' ? [[0, 0], [w, 0], [w, tf], [tw, tf], [tw, d], [0, d]].map(([x, y]) => [x - w / 2, y - d / 2])
    : c.shape === 'T' ? [[-w / 2, d / 2], [-w / 2, d / 2 - tf], [-tw / 2, d / 2 - tf], [-tw / 2, -d / 2], [tw / 2, -d / 2], [tw / 2, d / 2 - tf], [w / 2, d / 2 - tf], [w / 2, d / 2]]
    : [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  const cs = Math.cos(c.rotation || 0), sn = Math.sin(c.rotation || 0);
  return raw.map(([x, y]) => ({ x: x * cs - y * sn, y: x * sn + y * cs }));
}
export const profileArea = (p: Vec2[]): number => Math.abs(polyArea(p));

export interface MemberType { id: string; name: string; kind: MemberKind; data: Record<string, unknown> }
export function getMemberTypes(m: BIMModel): MemberType[] {
  const raw = m.meta.custom.memberTypes; if (!Array.isArray(raw)) return [];
  return raw.filter((t): t is MemberType => isRec(t) && str(t.id) && typeof t.name === 'string' && typeof t.kind === 'string' && KINDS.includes(t.kind) && isRec(t.data));
}
const metaCmd = (m: BIMModel, types: MemberType[], label: string): Command => Commands.composite(label, [Commands.updateMeta({ custom: { ...m.meta.custom, memberTypes: types } })]);
export function saveMemberType(m: BIMModel, el: Member, name: string): Result {
  const n = name.trim(); if (!n || n.length > 80) return err('Type name must be 1–80 characters');
  const src = rec(el), data: Record<string, unknown> = {};
  for (const k of TYPE_KEYS[el.kind]) data[k] = clone(src[k]);
  const ts = getMemberTypes(m), i = ts.findIndex(t => t.kind === el.kind && t.name === n);
  const next = i >= 0 ? ts.map((t, j) => (j === i ? { ...t, data } : t)) : [...ts, { id: newId('mtype'), name: n, kind: el.kind, data }];
  return ok(metaCmd(m, next, `Save type ${n}`));
}
export function renameMemberType(m: BIMModel, id: string, name: string): Result {
  const n = name.trim(), ts = getMemberTypes(m), t = ts.find(x => x.id === id);
  if (!t) return err('No such type'); if (!n || n.length > 80) return err('Type name must be 1–80 characters');
  if (ts.some(x => x.id !== id && x.kind === t.kind && x.name === n)) return err(`Type ${n} already exists`);
  return ok(metaCmd(m, ts.map(x => (x.id === id ? { ...x, name: n } : x)), `Rename type ${n}`));
}
export function deleteMemberType(m: BIMModel, id: string): Result {
  const ts = getMemberTypes(m), t = ts.find(x => x.id === id);
  return t ? ok(metaCmd(m, ts.filter(x => x.id !== id), `Delete type ${t.name}`)) : err('No such type');
}
export function applyMemberType(m: BIMModel, typeId: string, ids: Id[]): Result {
  const t = getMemberTypes(m).find(x => x.id === typeId); if (!t) return err('No such type');
  const p: Record<string, unknown> = {};
  for (const k of TYPE_KEYS[t.kind]) { const v = t.data[k]; if (v !== undefined && FIELDS[k]?.(v)) p[k] = clone(v); }
  const set = new Set(ids), patches: { id: Id; patch: Partial<BIMElement> }[] = [];
  for (const e of m.elements) {
    if (!set.has(e.id) || e.kind !== t.kind || e.locked || !isMember(e)) continue;
    if (checkShape({ ...e, ...p } as Member)) continue;
    patches.push({ id: e.id, patch: { ...p, props: { ...e.props, memberType: t.id } } as Partial<BIMElement> });
  }
  return patches.length ? ok(upd(`Apply type ${t.name}`, patches)) : err(`No unlocked ${t.kind} in selection fits type ${t.name}`);
}

export function analyzeMember(el: Member, m: BIMModel, r?: Partial<Rules>): Analysis {
  return el.kind === 'wall' ? analyzeWall(el, m, r) : el.kind === 'beam' ? analyzeBeam(el, m, r) : el.kind === 'column' ? analyzeColumn(el, m, r) : analyzeSlab(el, m, r);
}

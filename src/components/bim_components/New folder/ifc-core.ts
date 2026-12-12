import type { BIMElement, BIMModel, BeamElement, ColumnElement, ElementKind, MeshGeo, Polygon, ProjectMeta, SlabElement, Storey, Vec2, Vec3, WallElement } from './bim-contract';
import { bulgePolyline } from './geom-core';
import { offsetPolyline, strokePolyline } from './geom-poly';
import { meshExtrude, meshMerge } from './geom-mesh';
import { ifcGuid } from './ifc-guid';

export type IfcRef = { ref: number };
export type IfcEnum = { enumName: string };
export type IfcRaw = { raw: string };
export type IfcVal = IfcRef | IfcEnum | IfcRaw | string | number | boolean | null | IfcVal[];
export interface IfcWriter {
  readonly schema: 'IFC4' | 'IFC2X3'; readonly ownerHistory: IfcRef | null; readonly context3D: IfcRef; readonly contextPlan: IfcRef;
  add(type: string, ...args: IfcVal[]): IfcRef; rel(type: string, ...args: IfcVal[]): IfcRef; guid(seed: string): string;
  placement(origin: Vec3, rotZ: number, relativeTo?: IfcRef | null): IfcRef; rectProfile(w: number, d: number): IfcRef; circleProfile(r: number): IfcRef; polygonProfile(pg: Polygon): IfcRef;
  extrude(profile: IfcRef, depth: number, placement?: IfcRef | null, dir?: Vec3): IfcRef; bodyRep(items: IfcRef[]): IfcRef; axisRep(path: Vec2[]): IfcRef; productShape(reps: IfcRef[]): IfcRef; tessellated(m: MeshGeo): IfcRef; serialize(): string;
}
export interface IfcEnv { w: IfcWriter; model: BIMModel; refs: Map<string, IfcRef>; placements: Map<string, IfcRef>; storeyRefs: Map<string, IfcRef>; storeyPlacements: Map<string, IfcRef>; meshOf(el: BIMElement): MeshGeo | null }
export type IfcElementWriter = (el: BIMElement, env: IfcEnv) => IfcRef | null;
type Add = IfcWriter['add'];
type ExportOpts = { schema?: 'IFC4' | 'IFC2X3'; meshOf?: IfcEnv['meshOf']; writers?: Partial<Record<ElementKind, IfcElementWriter>>; post?: (env: IfcEnv) => void; author?: string; organization?: string };

const E = (enumName: string): IfcEnum => ({ enumName });
const I = (n: number): IfcRaw => ({ raw: String(Math.trunc(Number.isFinite(n) ? n : 0)) });
const STAR: IfcRaw = { raw: '*' };
const f = (n: number, d = 0): number => (Number.isFinite(n) ? n : d);
const rd = (n: number): number => Math.round(f(n) * 1e6) / 1e6;
const hex = (c: number, n: number): string => c.toString(16).toUpperCase().padStart(n, '0');
const nl = (n: number): null[] => Array<null>(n).fill(null);

const real = (x: number): string => {
  if (!Number.isFinite(x)) return '0.';
  let v = +x.toPrecision(12);
  if (Math.abs(v) < 1e-12) v = 0;
  const s = String(v);
  if (s.includes('e')) { const [m, e] = s.split('e'); return (m.includes('.') ? m : m + '.') + 'E' + e.replace('+', ''); }
  return s.includes('.') ? s : s + '.';
};
const quote = (s: string): string => {
  let o = '', x = '';
  const fl = (): void => { if (x) { o += '\\X2\\' + x + '\\X0\\'; x = ''; } };
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (c >= 32 && c <= 126) { fl(); o += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch; }
    else if (c > 0xffff) { fl(); o += '\\X4\\' + hex(c, 8) + '\\X0\\'; }
    else x += hex(c, 4);
  }
  fl();
  return "'" + o + "'";
};
const ser = (v: IfcVal): string => {
  if (v === null || v === undefined) return '$';
  if (typeof v === 'boolean') return v ? '.T.' : '.F.';
  if (typeof v === 'number') return real(v);
  if (typeof v === 'string') return quote(v);
  if (Array.isArray(v)) return '(' + v.map(ser).join(',') + ')';
  if ('ref' in v) return '#' + v.ref;
  if ('enumName' in v) return '.' + v.enumName + '.';
  return v.raw;
};

const sa = (r: Vec2[]): number => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a.x * b.y - b.x * a.y; } return s / 2; };
const clean = (r: Vec2[]): Vec2[] => {
  const o: Vec2[] = [];
  for (const p of r) if (Number.isFinite(p.x) && Number.isFinite(p.y)) { const l = o[o.length - 1]; if (!l || Math.hypot(p.x - l.x, p.y - l.y) > 1e-9) o.push({ x: p.x, y: p.y }); }
  while (o.length > 1 && Math.hypot(o[0].x - o[o.length - 1].x, o[0].y - o[o.length - 1].y) <= 1e-9) o.pop();
  return o;
};
const ax3 = (add: Add, p: Vec3, a?: Vec3, r?: Vec3): IfcRef =>
  add('IfcAxis2Placement3D', add('IfcCartesianPoint', [f(p.x), f(p.y), f(p.z)]), a ? add('IfcDirection', [f(a.x), f(a.y), f(a.z)]) : null, r ? add('IfcDirection', [f(r.x), f(r.y), f(r.z)]) : null);
const ax2 = (add: Add): IfcRef => add('IfcAxis2Placement2D', add('IfcCartesianPoint', [0, 0]), null);

type WO = { schema: 'IFC4' | 'IFC2X3'; project: ProjectMeta; author?: string; organization?: string; application?: string };
function mk(o: WO): { w: IfcWriter; project: IfcRef } {
  const lines: string[] = [], types: string[] = [], lp = new Map<number, IfcRef>();
  const is4 = o.schema === 'IFC4', P = o.project;
  const author = o.author ?? P.author ?? '', org = o.organization ?? '', app = o.application ?? 'Fundi BIM';
  const add: Add = (type, ...a) => { const T = type.toUpperCase(); types[lines.length + 1] = T; lines.push(`#${lines.length + 1}=${T}(${a.map(ser).join(',')});`); return { ref: lines.length }; };
  let oh: IfcRef | null = null;
  if (!is4) {
    const person = add('IfcPerson', null, author || 'Unknown', ...nl(6));
    const orgn = add('IfcOrganization', null, org || 'Unknown', null, null, null);
    const pao = add('IfcPersonAndOrganization', person, orgn, null);
    oh = add('IfcOwnerHistory', pao, add('IfcApplication', orgn, '1.0', app, app), null, E('NOCHANGE'), null, null, null, I(0));
  }
  const si = (t: string, n: string, pre: IfcEnum | null = null): IfcRef => add('IfcSIUnit', STAR, E(t), pre, E(n));
  const units = add('IfcUnitAssignment', [si('LENGTHUNIT', 'METRE'), si('AREAUNIT', 'SQUARE_METRE'), si('VOLUMEUNIT', 'CUBIC_METRE'), si('PLANEANGLEUNIT', 'RADIAN'), si('MASSUNIT', 'GRAM', E('KILO')), si('TIMEUNIT', 'SECOND')]);
  const context3D = add('IfcGeometricRepresentationContext', null, 'Model', I(3), 1e-5, ax3(add, { x: 0, y: 0, z: 0 }), null);
  const contextPlan = add('IfcGeometricRepresentationSubContext', 'Axis', 'Plan', STAR, STAR, STAR, STAR, context3D, null, E('PLAN_VIEW'), null);
  const project = add('IfcProject', ifcGuid(`project:${P.name}|${P.location}`), oh, P.name || 'Project', P.description || null, null, P.location || null, null, [context3D], units);
  let p2: IfcRef | null = null;
  const pos2 = (): IfcRef => p2 ?? (p2 = ax2(add));
  const AREA = E('AREA');
  const pt2 = (p: Vec2): IfcRef => add('IfcCartesianPoint', [f(p.x), f(p.y)]);
  const placement = (p: Vec3, rz: number, rel?: IfcRef | null): IfcRef => {
    const a = f(rz), ax = ax3(add, p, { x: 0, y: 0, z: 1 }, { x: Math.cos(a), y: Math.sin(a), z: 0 });
    const r = add('IfcLocalPlacement', rel ?? null, ax);
    lp.set(r.ref, ax);
    return r;
  };
  const rectProfile = (w: number, d: number): IfcRef => add('IfcRectangleProfileDef', AREA, null, pos2(), f(w), f(d));
  const circleProfile = (r: number): IfcRef => add('IfcCircleProfileDef', AREA, null, pos2(), f(r));
  const polygonProfile = (pg: Polygon): IfcRef => {
    let out = clean(pg.outer);
    if (out.length < 3) return rectProfile(1e-3, 1e-3);
    if (sa(out) < 0) out = out.slice().reverse();
    const holes = pg.holes.map(clean).filter(h => h.length >= 3).map(h => (sa(h) > 0 ? h.slice().reverse() : h));
    const curve = (r: Vec2[]): IfcRef => add('IfcPolyline', [...r, r[0]].map(pt2));
    return holes.length ? add('IfcArbitraryProfileDefWithVoids', AREA, null, curve(out), holes.map(curve)) : add('IfcArbitraryClosedProfileDef', AREA, null, curve(out));
  };
  const extrude: IfcWriter['extrude'] = (profile, depth, pl, dir) => {
    const pos = pl ? lp.get(pl.ref) ?? pl : ax3(add, { x: 0, y: 0, z: 0 });
    let d = dir ?? { x: 0, y: 0, z: 1 };
    const l = Math.hypot(d.x, d.y, d.z);
    d = Number.isFinite(l) && l > 1e-9 ? { x: d.x / l, y: d.y / l, z: d.z / l } : { x: 0, y: 0, z: 1 };
    let dp = f(depth);
    if (dp < 0) { dp = -dp; d = { x: -d.x, y: -d.y, z: -d.z }; }
    return add('IfcExtrudedAreaSolid', profile, pos, add('IfcDirection', [d.x, d.y, d.z]), dp);
  };
  const bodyRep = (items: IfcRef[]): IfcRef => {
    const t = items.map(i => types[i.ref]);
    const rt = t.every(x => x === 'IFCEXTRUDEDAREASOLID') ? 'SweptSolid' : t.every(x => x === 'IFCTRIANGULATEDFACESET') ? 'Tessellation' : t.every(x => x === 'IFCFACETEDBREP') ? 'Brep' : 'SolidModel';
    return add('IfcShapeRepresentation', context3D, 'Body', rt, items);
  };
  const axisRep = (path: Vec2[]): IfcRef => {
    const c = path.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (c.length < 2) c.push(c[0] ?? { x: 0, y: 0 }, { x: 0, y: 0 });
    return add('IfcShapeRepresentation', contextPlan, 'Axis', 'Curve2D', [add('IfcPolyline', c.map(pt2))]);
  };
  const tessellated = (m: MeshGeo): IfcRef => {
    const Ps = m.positions, X = m.indices, nv = Math.floor(Ps.length / 3);
    const v = (i: number): Vec3 => ({ x: rd(Ps[3 * i]), y: rd(Ps[3 * i + 1]), z: rd(Ps[3 * i + 2]) });
    const tr: [number, number, number][] = [];
    let vol = 0;
    for (let t = 0; t + 2 < X.length; t += 3) {
      const a = X[t], b = X[t + 1], c = X[t + 2];
      if (a >= nv || b >= nv || c >= nv || a === b || b === c || a === c) continue;
      tr.push([a, b, c]);
      const p = v(a), q = v(b), r = v(c);
      vol += p.x * (q.y * r.z - q.z * r.y) - p.y * (q.x * r.z - q.z * r.x) + p.z * (q.x * r.y - q.y * r.x);
    }
    if (vol < 0) for (const t of tr) [t[1], t[2]] = [t[2], t[1]];
    if (is4) return add('IfcTriangulatedFaceSet', add('IfcCartesianPointList3D', Array.from({ length: nv }, (_, i) => { const p = v(i); return [p.x, p.y, p.z]; })), null, null, tr.map(t => t.map(i => I(i + 1))), null);
    const pts: (IfcRef | undefined)[] = [];
    const gp = (i: number): IfcRef => pts[i] ?? (pts[i] = add('IfcCartesianPoint', [v(i).x, v(i).y, v(i).z]));
    const faces = tr.map(t => { const lo = add('IfcPolyLoop', [gp(t[0]), gp(t[1]), gp(t[2])]); return add('IfcFace', [add('IfcFaceOuterBound', lo, true)]); });
    return add('IfcFacetedBrep', add('IfcClosedShell', faces));
  };
  const serialize = (): string => {
    const d = /^\d{4}-\d{2}-\d{2}/.test(P.date) ? (P.date.length === 10 ? P.date + 'T00:00:00' : P.date) : '1970-01-01T00:00:00';
    const hdr = ['ISO-10303-21;', 'HEADER;', `FILE_DESCRIPTION(${ser(['ViewDefinition [CoordinationView]'])},'2;1');`,
      `FILE_NAME(${[quote((P.name || 'model') + '.ifc'), quote(d), ser([author]), ser([org]), quote(app), quote(app), quote('')].join(',')});`, `FILE_SCHEMA(('${o.schema}'));`, 'ENDSEC;', 'DATA;'];
    return [...hdr, ...lines, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n') + '\n';
  };
  const rel: IfcWriter['rel'] = (type, ...a) => add(type, ifcGuid(`${type}:${lines.length + 1}`), oh, ...a);
  const w: IfcWriter = { schema: o.schema, ownerHistory: oh, context3D, contextPlan, add, rel, guid: ifcGuid, placement, rectProfile, circleProfile, polygonProfile, extrude, bodyRep, axisRep, productShape: reps => add('IfcProductDefinitionShape', null, null, reps), tessellated, serialize };
  return { w, project };
}

export function createIfcWriter(o: WO): IfcWriter { return mk(o).w; }

const prod = (v: IfcEnv, cls: string, e: BIMElement, pl: IfcRef, shape: IfcRef | null, pre: IfcVal[]): IfcRef => {
  v.placements.set(e.id, pl);
  return v.w.add(cls, v.w.guid(e.id), v.w.ownerHistory, e.name || e.kind, null, e.ifcClass || e.kind, pl, shape, e.id, ...pre);
};
const sp = (v: IfcEnv, e: BIMElement): IfcRef | null => v.storeyPlacements.get(e.storeyId) ?? null;

const wall = (e: WallElement, v: IfcEnv): IfcRef | null => {
  const w = v.w, t = e.thickness, h = e.height, z = f(e.baseOffset);
  const pts = e.path.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!(t > 0) || !(h > 0) || pts.length < 2) return null;
  const off = e.justification === 'left' ? -t / 2 : e.justification === 'right' ? t / 2 : 0;
  const curved = (e.bulges ?? []).some(b => Math.abs(f(b)) > 1e-9);
  const pre = w.schema === 'IFC4' ? [E('STANDARD')] : [];
  const a = pts[0], b = pts[pts.length - 1], L = Math.hypot(b.x - a.x, b.y - a.y);
  if (!e.closed && pts.length === 2 && !curved && L > 1e-6) {
    const pl = w.placement({ x: a.x, y: a.y, z }, Math.atan2(b.y - a.y, b.x - a.x), sp(v, e));
    const solid = w.extrude(w.rectProfile(L, t), h, ax3(w.add, { x: L / 2, y: off, z: 0 }));
    return prod(v, w.schema === 'IFC2X3' ? 'IfcWallStandardCase' : 'IfcWall', e, pl, w.productShape([w.axisRep([{ x: 0, y: 0 }, { x: L, y: 0 }]), w.bodyRep([solid])]), pre);
  }
  const ps = curved ? bulgePolyline(pts, e.bulges, e.closed) : pts;
  const oc = off !== 0 ? offsetPolyline(ps, off, e.closed, 'miter') : ps;
  const sg = strokePolyline(oc.length >= 2 ? oc : ps, t, e.closed, 'flat', 'miter').filter(g => g.outer.length >= 3);
  let items: IfcRef[] = [];
  if (curved) { if (sg.length) items = [w.tessellated(meshMerge(sg.map(g => meshExtrude(g, 0, h))))]; }
  else if (sg.length) items = sg.map(g => w.extrude(w.polygonProfile(g), h));
  else {
    for (let i = 0; i < (e.closed ? ps.length : ps.length - 1); i++) {
      const p = ps[i], q = ps[(i + 1) % ps.length], l = Math.hypot(q.x - p.x, q.y - p.y);
      if (l < 1e-9) continue;
      const ux = (q.x - p.x) / l, uy = (q.y - p.y) / l;
      items.push(w.extrude(w.rectProfile(l, t), h, ax3(w.add, { x: (p.x + q.x) / 2 - uy * off, y: (p.y + q.y) / 2 + ux * off, z: 0 }, { x: 0, y: 0, z: 1 }, { x: ux, y: uy, z: 0 })));
    }
  }
  if (!items.length) return null;
  const pl = w.placement({ x: 0, y: 0, z }, 0, sp(v, e));
  return prod(v, 'IfcWall', e, pl, w.productShape([w.axisRep(e.closed ? [...ps, ps[0]] : ps), w.bodyRep(items)]), pre);
};

const column = (e: ColumnElement, v: IfcEnv): IfcRef | null => {
  const w = v.w, W = e.width, D = e.depth, h = e.height, A = E('AREA'), is4 = w.schema === 'IFC4';
  if (!(W > 0) || !(h > 0) || (e.shape !== 'circle' && !(D > 0))) return null;
  const th = e.webThickness > 0 ? e.webThickness : Math.min(W, D) / 4;
  const pr = e.shape === 'circle' ? w.circleProfile(W / 2)
    : e.shape === 'L' ? w.add('IfcLShapeProfileDef', A, null, ax2(w.add), D, W, th, ...nl(is4 ? 3 : 5))
    : e.shape === 'T' ? w.add('IfcTShapeProfileDef', A, null, ax2(w.add), D, W, th, e.flangeThickness > 0 ? e.flangeThickness : th, ...nl(is4 ? 5 : 6))
    : w.rectProfile(W, D);
  const pl = w.placement({ x: f(e.position.x), y: f(e.position.y), z: f(e.baseOffset) }, f(e.rotation), sp(v, e));
  return prod(v, 'IfcColumn', e, pl, w.productShape([w.bodyRep([w.extrude(pr, h)])]), is4 ? [E('COLUMN')] : []);
};

const beam = (e: BeamElement, v: IfcEnv): IfcRef | null => {
  const w = v.w, W = e.width, D = e.depth, A = E('AREA'), is4 = w.schema === 'IFC4';
  const dx = e.end.x - e.start.x, dy = e.end.y - e.start.y, L = Math.hypot(dx, dy);
  if (!Number.isFinite(L) || L < 1e-6 || !(W > 0) || !(D > 0) || !Number.isFinite(e.topZ)) return null;
  const ux = dx / L, uy = dy / L, fw = e.flangeWidth > 0 ? e.flangeWidth : W, tf = e.flangeThickness > 0 ? e.flangeThickness : D / 4, wt = e.webThickness > 0 ? e.webThickness : W / 3;
  const pr = e.profile === 'T' ? w.add('IfcTShapeProfileDef', A, null, ax2(w.add), D, fw, wt, tf, ...nl(is4 ? 5 : 6))
    : e.profile === 'I' ? w.add('IfcIShapeProfileDef', A, null, ax2(w.add), fw, D, wt, tf, ...nl(is4 ? 3 : 1))
    : w.rectProfile(W, D);
  const pl = w.placement({ x: e.start.x, y: e.start.y, z: e.topZ - D / 2 }, 0, sp(v, e));
  const solid = w.extrude(pr, L, ax3(w.add, { x: 0, y: 0, z: 0 }, { x: ux, y: uy, z: 0 }, { x: -uy, y: ux, z: 0 }));
  return prod(v, 'IfcBeam', e, pl, w.productShape([w.axisRep([{ x: 0, y: 0 }, { x: dx, y: dy }]), w.bodyRep([solid])]), is4 ? [E('BEAM')] : []);
};

const SLAB: Record<SlabElement['slabType'], string> = { floor: 'FLOOR', roof: 'ROOF', foundation: 'BASESLAB', landing: 'LANDING' };
const slab = (e: SlabElement, v: IfcEnv): IfcRef | null => {
  const w = v.w;
  if (clean(e.boundary).length < 3 || !(e.thickness > 0) || !Number.isFinite(e.topZ)) return null;
  const pl = w.placement({ x: 0, y: 0, z: e.topZ - e.thickness }, 0, sp(v, e));
  const solid = w.extrude(w.polygonProfile({ outer: e.boundary, holes: e.holes ?? [] }), e.thickness);
  return prod(v, 'IfcSlab', e, pl, w.productShape([w.bodyRep([solid])]), [E(SLAB[e.slabType] ?? 'FLOOR')]);
};

const proxy: IfcElementWriter = (e, v) => {
  const m = v.meshOf(e), w = v.w;
  if (!m || m.indices.length < 3) return null;
  const elev = v.model.storeys.find(s => s.id === e.storeyId)?.elevation ?? 0;
  const pl = w.placement({ x: 0, y: 0, z: -f(elev) }, 0, sp(v, e));
  return prod(v, 'IfcBuildingElementProxy', e, pl, w.productShape([w.bodyRep([w.tessellated(m)])]), [w.schema === 'IFC4' ? E('NOTDEFINED') : E('ELEMENT')]);
};

const BUILTIN: Partial<Record<ElementKind, IfcElementWriter>> = {
  wall: (e, v) => (e.kind === 'wall' ? wall(e, v) : null),
  column: (e, v) => (e.kind === 'column' ? column(e, v) : null),
  beam: (e, v) => (e.kind === 'beam' ? beam(e, v) : null),
  slab: (e, v) => (e.kind === 'slab' ? slab(e, v) : null),
};

export function exportIfc(model: BIMModel, o: ExportOpts = {}): string {
  const schema = o.schema ?? 'IFC4';
  const { w, project } = mk({ schema, project: model.meta, author: o.author, organization: o.organization });
  const oh = w.ownerHistory, z0 = { x: 0, y: 0, z: 0 };
  const sts: Storey[] = model.storeys.length ? [...model.storeys].sort((a, b) => a.elevation - b.elevation || a.index - b.index || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) : [{ id: '__default', name: 'Level 0', index: 0, elevation: 0, height: 3 }];
  const sitePl = w.placement(z0, 0, null);
  const site = w.add('IfcSite', ifcGuid(`${model.id}:site`), oh, 'Site', null, null, sitePl, null, null, E('ELEMENT'), null, null, null, null, null);
  const bPl = w.placement(z0, 0, sitePl);
  const bld = w.add('IfcBuilding', ifcGuid(`${model.id}:building`), oh, model.meta.name || 'Building', null, null, bPl, null, null, E('ELEMENT'), null, null, null);
  const env: IfcEnv = { w, model, refs: new Map(), placements: new Map(), storeyRefs: new Map(), storeyPlacements: new Map(), meshOf: o.meshOf ?? (() => null) };
  const members = new Map<string, IfcRef[]>();
  for (const s of sts) {
    const pl = w.placement({ x: 0, y: 0, z: f(s.elevation) }, 0, bPl);
    env.storeyPlacements.set(s.id, pl);
    env.storeyRefs.set(s.id, w.add('IfcBuildingStorey', ifcGuid('storey:' + s.id), oh, s.name, null, null, pl, null, null, E('ELEMENT'), f(s.elevation)));
    members.set(s.id, []);
  }
  w.rel('IfcRelAggregates', null, null, project, [site]);
  w.rel('IfcRelAggregates', null, null, site, [bld]);
  w.rel('IfcRelAggregates', null, null, bld, sts.map(s => env.storeyRefs.get(s.id) as IfcRef));
  for (const el of model.elements) {
    const st = members.has(el.storeyId) ? el.storeyId : sts[0].id;
    const e2: BIMElement = st === el.storeyId ? el : { ...el, storeyId: st };
    let r: IfcRef | null = null;
    for (const fn of [o.writers?.[el.kind], BUILTIN[el.kind], proxy]) {
      if (!fn || r) continue;
      try { r = fn(e2, env); } catch { r = null; }
    }
    if (r) { env.refs.set(el.id, r); (members.get(st) as IfcRef[]).push(r); }
  }
  for (const s of sts) {
    const m = members.get(s.id) as IfcRef[];
    if (m.length) w.rel('IfcRelContainedInSpatialStructure', null, null, m, env.storeyRefs.get(s.id) as IfcRef);
  }
  if (o.post) { try { o.post(env); } catch { /* post hooks must not break export */ } }
  return w.serialize();
}

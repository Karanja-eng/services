import type { BIMElement, BIMModel, DoorElement, ElementKind, Id, MaterialId, MepSystem, MeshGeo, Polygon, Vec2, Vec3, WallElement, WindowElement } from './bim-contract';
import type { IfcElementWriter, IfcEnv, IfcRef, IfcVal, IfcWriter } from './ifc-core';
import { angleOf, pointAtDistance, projectOnPolyline } from './geom-core';
import { meshExtrude, meshSweep, meshTransform } from './geom-mesh';
import { getMaterialDef } from './materials';
import { fin, makeCtx, pos, psetsFor, pvRaw, qtoFor, real, sa, stairSplit, type OpenEl } from './ifc-psets';
import { parseStep, stepArgs } from './ifc-validate';
export { validateIfc } from './ifc-validate';

const R = (n: number): IfcVal => ({ raw: real(n) });
const I = (n: number): IfcVal => ({ raw: String(Math.round(fin(n))) });
const E = (s: string): IfcVal => ({ enumName: s });
const Z: Vec3 = { x: 0, y: 0, z: 0 };
const sp = (env: IfcEnv, el: BIMElement): IfcRef | null => env.storeyPlacements.get(el.storeyId) ?? null;
const orient = (p: Vec2[], ccw: boolean): Vec2[] => ((sa(p) >= 0) === ccw ? p.slice() : p.slice().reverse());
const poly = (b: Vec2[], h: Vec2[][]): Polygon => ({ outer: orient(b, true), holes: h.filter(x => x.length > 2).map(x => orient(x, false)) });
const rect = (x0: number, x1: number, y0: number, y1: number): Polygon => ({ outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], holes: [] });
const shp = (w: IfcWriter, items: IfcRef[]): IfcRef => w.productShape([w.bodyRep(items)]);
const zpl = (w: IfcWriter, z: number): IfcRef | null => (z > 0 ? w.placement({ x: 0, y: 0, z }, 0, null) : null);
const hasMesh = (m: MeshGeo | null): m is MeshGeo => !!m && m.indices.length > 0;

const prod = (env: IfcEnv, el: BIMElement, type: string, pl: IfcRef, shape: IfcRef | null, ...tail: IfcVal[]): IfcRef => {
  const r = env.w.add(type, env.w.guid(el.id), env.w.ownerHistory, el.name || el.id, null, null, pl, shape, el.id, ...tail);
  env.refs.set(el.id, r); env.placements.set(el.id, pl);
  return r;
};

const hostOf = (el: OpenEl, m: BIMModel): WallElement | undefined => { const h = el.hostWallId ? makeCtx(m).byId.get(el.hostWallId) : undefined; return h?.kind === 'wall' ? h : undefined; };
const frameOf = (el: OpenEl, host?: WallElement): { x: number; y: number; rot: number } => {
  let x = el.position.x, y = el.position.y, r = el.rotation;
  if (host && host.path.length > 1) {
    const pr = projectOnPolyline({ x: fin(x), y: fin(y) }, host.path, host.closed);
    if (!Number.isFinite(x + y + r) || pr.dist > pos(host.thickness, 0.2)) {
      const pt = pointAtDistance(host.path, Number.isFinite(el.distance) ? el.distance : pr.along, host.closed);
      x = pt.point.x; y = pt.point.y; r = angleOf(pt.tangent);
    }
  }
  return { x: fin(x), y: fin(y), rot: fin(r) };
};

const dOp = (d: DoorElement): string => {
  const l = d.hinge === 'left';
  switch (d.operation) {
    case 'single': return l ? 'SINGLE_SWING_LEFT' : 'SINGLE_SWING_RIGHT';
    case 'double': return 'DOUBLE_DOOR_SINGLE_SWING';
    case 'sliding': return l ? 'SLIDING_TO_LEFT' : 'SLIDING_TO_RIGHT';
    case 'folding': return l ? 'FOLDING_TO_LEFT' : 'FOLDING_TO_RIGHT';
    case 'revolving': return 'REVOLVING';
    default: return 'NOTDEFINED';
  }
};
const wPart = (e: WindowElement): string => e.operation === 'opening' ? 'NOTDEFINED' : e.panes <= 1 ? 'SINGLE_PANEL' : e.panes === 2 ? (e.operation === 'double_hung' ? 'DOUBLE_PANEL_HORIZONTAL' : 'DOUBLE_PANEL_VERTICAL') : e.panes === 3 ? 'TRIPLE_PANEL_VERTICAL' : 'NOTDEFINED';

const openBody = (env: IfcEnv, el: OpenEl): IfcRef[] => {
  const { w } = env, W = pos(el.width, 0.9), H = pos(el.height, 2.1), fw = Math.min(pos(el.frameWidth, 0.05), W / 4, H / 4), fd = pos(el.frameDepth, 0.1);
  const bx = (x0: number, x1: number, hy: number, z: number, h: number): IfcRef => w.extrude(w.polygonProfile(rect(x0, x1, -hy, hy)), h, zpl(w, z));
  const it = [bx(-W / 2, -W / 2 + fw, fd / 2, 0, H), bx(W / 2 - fw, W / 2, fd / 2, 0, H), bx(-W / 2 + fw, W / 2 - fw, fd / 2, H - fw, fw)];
  if (el.operation === 'opening') return it;
  if (el.kind === 'door') it.push(bx(-W / 2 + fw, W / 2 - fw, 0.02, 0, H - fw));
  else {
    it.push(bx(-W / 2 + fw, W / 2 - fw, fd / 2, 0, fw));
    const n = Math.max(1, Math.min(6, Math.round(fin(el.panes, 1)))), pw = (W - 2 * fw) / n;
    for (let i = 0; i < n; i++) it.push(bx(-W / 2 + fw + i * pw + (i ? 0.01 : 0), -W / 2 + fw + (i + 1) * pw - (i < n - 1 ? 0.01 : 0), 0.005, fw, H - 2 * fw));
  }
  return it;
};

const openW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'door' && el.kind !== 'window') return null;
  const { w } = env, f = frameOf(el, hostOf(el, env.model)), s4 = w.schema === 'IFC4';
  const pl = w.placement({ x: f.x, y: f.y, z: fin(el.sillHeight) }, f.rot, sp(env, el)), sh = shp(w, openBody(env, el)), H = R(pos(el.height, 2.1)), Wd = R(pos(el.width, 0.9));
  return el.kind === 'door' ? prod(env, el, 'IfcDoor', pl, sh, H, Wd, ...(s4 ? [E('DOOR'), E(dOp(el)), null] : [])) : prod(env, el, 'IfcWindow', pl, sh, H, Wd, ...(s4 ? [E('WINDOW'), E(wPart(el)), null] : []));
};

const rotX = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
const flightMesh = (r: number, rh: number, td: number, wd: number, wv: number): MeshGeo => {
  const p: Vec2[] = [{ x: 0, y: 0 }];
  for (let i = 0; i < r; i++) p.push({ x: i * td, y: (i + 1) * rh }, { x: (i + 1) * td, y: (i + 1) * rh });
  p.push({ x: r * td, y: Math.max(0, r * rh - wv) });
  return meshTransform(meshExtrude({ outer: orient(p, true), holes: [] }, -wd / 2, wd / 2), rotX);
};

const stairW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'stair') return null;
  const { w } = env, s23 = w.schema === 'IFC2X3', rh = pos(el.riserHeight, 0.17), td = pos(el.treadDepth, 0.27), wd = pos(el.width, 1), lt = pos(el.waist, 0.15), wv = Math.max(lt, rh);
  const pl = w.placement({ x: fin(el.origin.x), y: fin(el.origin.y), z: fin(el.baseZ) }, fin(el.direction), sp(env, el)), fl = stairSplit(el);
  const st = prod(env, el, 'IfcStair', pl, null, E(el.shape === 'straight' ? 'STRAIGHT_RUN_STAIRCASE' : el.shape === 'L' ? 'QUARTER_TURN_STAIRCASE' : 'HALF_TURN_STAIRCASE'));
  const sg = el.turn === 'left' ? 1 : -1, x0 = fl[0] * td, z1 = fl[0] * rh, kids: IfcRef[] = [], isL = el.shape === 'L';
  fl.forEach((r, k) => {
    const o: Vec3 = k === 0 ? Z : isL ? { x: x0 + wd / 2, y: sg * wd / 2, z: z1 } : { x: x0, y: sg * wd, z: z1 };
    const fp = w.placement(o, k === 0 ? 0 : isL ? sg * Math.PI / 2 : Math.PI, pl), sh = r >= 2 ? shp(w, [w.tessellated(flightMesh(r, rh, td, wd, wv))]) : null;
    kids.push(w.add('IfcStairFlight', w.guid(`${el.id}:f${k}`), w.ownerHistory, `${el.name}-flight${k + 1}`, null, null, fp, sh, null, I(r), I(r - 1), R(rh), R(td), ...(s23 ? [] : [E('STRAIGHT')])));
  });
  if (fl.length > 1) {
    const ld = Math.max(pos(el.landingDepth, wd), wd), ya = isL || sg > 0 ? -wd / 2 : -1.5 * wd, yb = isL ? wd / 2 : sg > 0 ? 1.5 * wd : wd / 2;
    const ls = shp(w, [w.extrude(w.polygonProfile(rect(x0, x0 + ld, ya, yb)), lt, w.placement({ x: 0, y: 0, z: z1 - lt }, 0, null))]);
    kids.push(w.add('IfcSlab', w.guid(`${el.id}:land`), w.ownerHistory, `${el.name}-landing`, null, null, w.placement(Z, 0, pl), ls, null, E('LANDING')));
  }
  w.add('IfcRelAggregates', w.guid(`${el.id}:agg`), w.ownerHistory, null, null, st, kids);
  return st;
};

const roofW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'roof' || el.boundary.length < 3) return null;
  const { w } = env, pl = w.placement(Z, 0, sp(env, el)), m = env.meshOf(el);
  const it = hasMesh(m) ? w.tessellated(m) : w.extrude(w.polygonProfile(poly(el.boundary, [])), pos(el.thickness, 0.15), zpl(w, fin(el.baseZ)));
  const rf = prod(env, el, 'IfcRoof', pl, null, E({ flat: 'FLAT_ROOF', mono: 'SHED_ROOF', gable: 'GABLE_ROOF', hip: 'HIP_ROOF' }[el.roofType]));
  const sl = w.add('IfcSlab', w.guid(`${el.id}:slab`), w.ownerHistory, `${el.name}-slab`, null, null, w.placement(Z, 0, pl), shp(w, [it]), null, E('ROOF'));
  w.add('IfcRelAggregates', w.guid(`${el.id}:agg`), w.ownerHistory, null, null, rf, [sl]);
  return rf;
};

const furnW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'furniture') return null;
  const { w } = env, m = env.meshOf(el), f = el.familyId;
  const pl = hasMesh(m) ? w.placement(Z, 0, sp(env, el)) : w.placement({ x: fin(el.position.x), y: fin(el.position.y), z: fin(el.z) }, fin(el.rotation), sp(env, el));
  const it = hasMesh(m) ? w.tessellated(m) : w.extrude(w.rectProfile(pos(el.width, 0.5), pos(el.depth, 0.5)), pos(el.height, 0.5), null);
  const pt = /bed/.test(f) ? 'BED' : /desk/.test(f) ? 'DESK' : /chair/.test(f) ? 'CHAIR' : /sofa/.test(f) ? 'SOFA' : /table/.test(f) ? 'TABLE' : /wardrobe/.test(f) ? 'SHELF' : 'NOTDEFINED';
  return prod(env, el, 'IfcFurniture', pl, shp(w, [it]), ...(w.schema === 'IFC4' ? [E(pt)] : []));
};

const spaceW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'space' || el.boundary.length < 3) return null;
  const { w } = env, h = env.model.storeys.find(s => s.id === el.storeyId)?.height ?? 3, pl = w.placement(Z, 0, sp(env, el));
  const sh = shp(w, [w.extrude(w.polygonProfile(poly(el.boundary, el.holes)), pos(h, 3), null)]);
  const r = w.add('IfcSpace', w.guid(el.id), w.ownerHistory, el.number || el.name, null, null, pl, sh, el.label || el.name, E('ELEMENT'), E('INTERNAL'), null);
  env.refs.set(el.id, r); env.placements.set(el.id, pl);
  return r;
};

const SYS: Record<MepSystem, [string, string]> = {
  conduit: ['IfcCableCarrierSegment', 'CONDUITSEGMENT'], cable_tray: ['IfcCableCarrierSegment', 'CABLETRAYSEGMENT'],
  cold_water: ['IfcPipeSegment', 'RIGIDSEGMENT'], hot_water: ['IfcPipeSegment', 'RIGIDSEGMENT'], drainage: ['IfcPipeSegment', 'RIGIDSEGMENT'], storm: ['IfcPipeSegment', 'RIGIDSEGMENT'],
  vent: ['IfcPipeSegment', 'RIGIDSEGMENT'], fire_sprinkler: ['IfcPipeSegment', 'RIGIDSEGMENT'], gas: ['IfcPipeSegment', 'RIGIDSEGMENT'],
  duct_supply: ['IfcDuctSegment', 'RIGIDSEGMENT'], duct_return: ['IfcDuctSegment', 'RIGIDSEGMENT'], duct_exhaust: ['IfcDuctSegment', 'RIGIDSEGMENT'],
};
const ok3 = (v: Vec3): boolean => Number.isFinite(v.x + v.y + v.z);

const segW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'mep_segment') return null;
  const { w } = env, s4 = w.schema === 'IFC4', sc = el.section, rnd = sc.shape === 'round';
  const [ty, en]: [string, string] = el.props.cable === true ? ['IfcCableSegment', 'CABLESEGMENT'] : SYS[el.system] ?? ['IfcPipeSegment', 'RIGIDSEGMENT'];
  const dia = rnd ? pos(sc.diameter, 0.05) : 0, bw = rnd ? 0 : pos(sc.width, 0.05) / 2, bh = rnd ? 0 : pos(sc.height, 0.05) / 2;
  const prof: Vec2[] = rnd ? Array.from({ length: 12 }, (_, i) => ({ x: Math.cos(i * Math.PI / 6) * dia / 2, y: Math.sin(i * Math.PI / 6) * dia / 2 })) : [{ x: -bw, y: -bh }, { x: bw, y: -bh }, { x: bw, y: bh }, { x: -bw, y: bh }];
  const items: IfcRef[] = [];
  for (let i = 0; i + 1 < el.path.length; i++) {
    const a = el.path[i], b = el.path[i + 1];
    if (!ok3(a) || !ok3(b)) continue;
    const hl = Math.hypot(b.x - a.x, b.y - a.y), dz = b.z - a.z;
    if (Math.hypot(hl, dz) < 1e-6) continue;
    if (hl < 1e-6) items.push(w.extrude(rnd ? w.circleProfile(dia / 2) : w.rectProfile(bw * 2, bh * 2), Math.abs(dz), w.placement({ x: a.x, y: a.y, z: Math.min(a.z, b.z) }, 0, null)));
    else items.push(w.tessellated(meshSweep(prof, [a, b], true, false)));
  }
  if (!items.length) return null;
  return prod(env, el, s4 ? ty : 'IfcFlowSegment', w.placement(Z, 0, sp(env, el)), shp(w, items), ...(s4 ? [E(en)] : []));
};

const fixType = (k: string, s23: boolean): [string, string | null] => {
  const h = (...a: string[]): boolean => a.some(x => k.includes(x));
  if (h('db_board', 'distribution')) return s23 ? ['IfcElectricDistributionPoint', 'DISTRIBUTIONBOARD'] : ['IfcElectricDistributionBoard', 'DISTRIBUTIONBOARD'];
  if (s23) return ['IfcFlowTerminal', null];
  if (h('san.')) return ['IfcSanitaryTerminal', h('wc') ? 'TOILETPAN' : h('basin') ? 'WASHHANDBASIN' : h('shower') ? 'SHOWER' : h('bath') ? 'BATH' : h('sink') ? 'SINK' : h('urinal') ? 'URINAL' : 'NOTDEFINED'];
  if (h('light')) return ['IfcLightFixture', h('ceiling') ? 'POINTSOURCE' : 'DIRECTIONSOURCE'];
  if (h('switch')) return ['IfcSwitchingDevice', 'TOGGLESWITCH'];
  if (h('socket', 'data_point', 'junction')) return ['IfcOutlet', h('socket') ? 'POWEROUTLET' : h('data_point') ? 'DATAOUTLET' : 'NOTDEFINED'];
  if (h('diffuser', 'extract_fan')) return ['IfcAirTerminal', h('diffuser') ? 'DIFFUSER' : 'GRILLE'];
  if (h('sprinkler', 'extinguisher')) return ['IfcFireSuppressionTerminal', h('sprinkler') ? 'SPRINKLER' : 'NOTDEFINED'];
  return ['IfcFlowTerminal', null];
};
const fixDims = (k: string): [number, number, number] => /socket|switch|data_point|junction/.test(k) ? [0.08, 0.04, 0.08] : /light/.test(k) ? [0.3, 0.3, 0.1] : /db_board|distribution/.test(k) ? [0.4, 0.15, 0.5] : /diffuser|fan|ac/.test(k) ? [0.6, 0.6, 0.15] : /fire|sprinkler|smoke/.test(k) ? [0.1, 0.1, 0.1] : /san\./.test(k) ? [0.5, 0.5, 0.5] : [0.3, 0.3, 0.3];

const fixW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'mep_fixture') return null;
  const { w } = env, k = `${el.familyId} ${el.fixtureType}`.toLowerCase(), [ty, en] = fixType(k, w.schema === 'IFC2X3'), m = env.meshOf(el), d = fixDims(k);
  const hang = /ceiling|diffuser|sprinkler|smoke|fan/.test(k), pp = el.position;
  const pl = hasMesh(m) ? w.placement(Z, 0, sp(env, el)) : w.placement({ x: fin(pp.x), y: fin(pp.y), z: fin(pp.z) - (hang ? d[2] : 0) }, fin(el.rotation), sp(env, el));
  const it = hasMesh(m) ? w.tessellated(m) : w.extrude(w.rectProfile(d[0], d[1]), d[2], null);
  return prod(env, el, ty, pl, shp(w, [it]), ...(en ? [E(en), ...(ty === 'IfcElectricDistributionPoint' ? [null] : [])] : []));
};

const proxyW: IfcElementWriter = (el, env) => {
  if (el.kind !== 'proxy') return null;
  const { w } = env, m = env.meshOf(el);
  if (hasMesh(m)) {
    return prod(env, el, 'IfcBuildingElementProxy', w.placement(Z, 0, sp(env, el)), shp(w, [w.tessellated(m)]), ...(w.schema === 'IFC4' ? [E('NOTDEFINED')] : []));
  }
  if (el.footprint.length >= 3) {
    const prof = w.polygonProfile({ outer: el.footprint, holes: [] });
    const h = Math.max(0.01, fin(el.height, 1));
    const pl = w.placement({ x: 0, y: 0, z: fin(el.baseZ, 0) }, 0, sp(env, el));
    return prod(env, el, 'IfcBuildingElementProxy', pl, shp(w, [w.extrude(prof, h, null)]), ...(w.schema === 'IFC4' ? [E('NOTDEFINED')] : []));
  }
  return null;
};

export const ifcDetailWriters: Partial<Record<ElementKind, IfcElementWriter>> = { door: openW, window: openW, stair: stairW, roof: roofW, furniture: furnW, space: spaceW, mep_segment: segW, mep_fixture: fixW, proxy: proxyW };

const num = (s?: string): number => (s && s[0] === '#' ? Number(s.slice(1)) : 0);
const refsIn = (s: string): number[] => (s.match(/#\d+/g) ?? []).map(x => Number(x.slice(1)));
const rgb = (c: string): [number, number, number] => { const m = /^#?([0-9a-f]{6})$/i.exec(c), n = m ? parseInt(m[1], 16) : 0xcccccc; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

const wallLayers = (el: WallElement): [MaterialId, number][] => {
  const t = pos(el.thickness, 0.2), fs = el.finishes.filter(f => f.thickness > 0 && Number.isFinite(f.thickness)), sum = fs.reduce((a, f) => a + f.thickness, 0), k = sum > 0.6 * t ? 0.6 * t / sum : 1;
  const side = (s: string): [MaterialId, number][] => fs.filter(f => f.side === s).map(f => [f.material, f.thickness * k]);
  const l = side('left'), r = side('right');
  return [...l, [el.material || 'generic', t - [...l, ...r].reduce((a, x) => a + x[1], 0)], ...r];
};

export function ifcPostProcess(env: IfcEnv): void {
  const { w, model } = env, c = makeCtx(model), s23 = w.schema === 'IFC2X3', own = w.ownerHistory;
  const ent = (type: string, seed: string, name: string | null, ...rest: IfcVal[]): IfcRef => w.add(type, w.guid(seed), own, name, null, ...rest);
  const rel = (type: string, seed: string, a: IfcVal, b: IfcVal): IfcRef => ent(type, seed, null, a, b);
  for (const el of model.elements) {
    if ((el.kind !== 'door' && el.kind !== 'window') || !el.hostWallId) continue;
    const hw = c.byId.get(el.hostWallId), wr = env.refs.get(el.hostWallId), er = env.refs.get(el.id);
    if (!hw || hw.kind !== 'wall' || !wr || !er) continue;
    const f = frameOf(el, hw), pl = w.placement({ x: f.x, y: f.y, z: fin(el.sillHeight) }, f.rot, env.storeyPlacements.get(hw.storeyId) ?? null);
    const sh = shp(w, [w.extrude(w.rectProfile(pos(el.width, 0.9), pos(hw.thickness, 0.2) + 0.04), pos(el.height, 2.1), null)]);
    const op = ent('IfcOpeningElement', `${el.id}:open`, `${el.name}-opening`, null, pl, sh, null, ...(s23 ? [] : [E('OPENING')]));
    rel('IfcRelVoidsElement', `${el.id}:void`, wr, op); rel('IfcRelFillsElement', `${el.id}:fill`, op, er);
  }
  const text = w.serialize(), P = parseStep(text), kids = new Map<number, number[]>();
  for (const e of P.ents.values()) if (e.t === 'IFCRELAGGREGATES') { const a = stepArgs(text, e.s, e.e, 6); kids.set(num(a[4]), refsIn(a[5] ?? '')); }
  const bodyItems = (ref: number): number[] => {
    const e = P.ents.get(ref), pd = e ? P.ents.get(num(stepArgs(text, e.s, e.e, 7)[6])) : undefined, out: number[] = [];
    if (!pd || pd.t !== 'IFCPRODUCTDEFINITIONSHAPE') return out;
    for (const rr of refsIn(stepArgs(text, pd.s, pd.e, 3)[2] ?? '')) { const re = P.ents.get(rr); if (!re) continue; const a = stepArgs(text, re.s, re.e, 4); if (/^'body'$/i.test(a[1] ?? '')) out.push(...refsIn(a[3] ?? '')); }
    return out;
  };
  const mats = new Map<string, IfcRef>(), styles = new Map<string, IfcRef>(), lsets = new Map<string, IfcRef>(), groups = new Map<string, { rel: IfcRef; refs: IfcRef[] }>();
  const matRef = (id: MaterialId): IfcRef => { let m = mats.get(id); if (!m) { m = w.add('IfcMaterial', getMaterialDef(model, id).name || id, ...(s23 ? [] : [null, null])); mats.set(id, m); } return m; };
  const styleOf = (id: MaterialId): IfcRef => {
    let s = styles.get(id);
    if (!s) {
      const d = getMaterialDef(model, id), [r, g, b] = rgb(d.color), sh = w.add('IfcSurfaceStyleShading', w.add('IfcColourRgb', null, R(r), R(g), R(b)), ...(s23 ? [] : [R(1 - Math.min(1, Math.max(0, fin(d.opacity, 1))))]));
      s = w.add('IfcPresentationStyleAssignment', [w.add('IfcSurfaceStyle', d.name || id, E('BOTH'), [sh])]); styles.set(id, s);
    }
    return s;
  };
  const layerSet = (ls: [MaterialId, number][]): IfcRef => {
    const k = JSON.stringify(ls); let s = lsets.get(k);
    if (!s) { s = w.add('IfcMaterialLayerSet', ls.map(([m, t]) => w.add('IfcMaterialLayer', matRef(m), R(t), { raw: '.F.' }, ...(s23 ? [] : [null, null, null, null]))), null, ...(s23 ? [] : [null])); lsets.set(k, s); }
    return s;
  };
  const assoc = (key: string, mk: () => IfcRef, r: IfcRef): void => { const g = groups.get(key); if (g) g.refs.push(r); else groups.set(key, { rel: mk(), refs: [r] }); };
  const usage = (ls: [MaterialId, number][], axis: string, off: number): IfcRef => w.add('IfcMaterialLayerSetUsage', layerSet(ls), E(axis), E('NEGATIVE'), R(off), ...(s23 ? [] : [null]));
  const spaces = new Map<Id, IfcRef[]>();
  for (const el of model.elements) {
    const r = env.refs.get(el.id);
    if (!r) continue;
    const mid = el.material || 'generic';
    if (el.kind === 'space') { const l = spaces.get(el.storeyId); if (l) l.push(r); else spaces.set(el.storeyId, [r]); continue; }
    for (const p of [r.ref, ...(kids.get(r.ref) ?? [])]) for (const it of bodyItems(p)) w.add('IfcStyledItem', { ref: it }, [styleOf(mid)], null);
    if (el.kind === 'wall') { const ls = wallLayers(el), t = pos(el.thickness, 0.2), off = el.justification === 'left' ? 0 : el.justification === 'right' ? t : t / 2; assoc(`w:${JSON.stringify(ls)}:${off}`, () => usage(ls, 'AXIS2', off), r); }
    else if (el.kind === 'slab') { const ls: [MaterialId, number][] = [[mid, pos(el.thickness, 0.2)]]; assoc(`s:${JSON.stringify(ls)}`, () => usage(ls, 'AXIS3', 0), r); }
    else assoc(`m:${mid}`, () => matRef(mid), r);
  }
  let n = 0;
  for (const [, g] of groups) rel('IfcRelAssociatesMaterial', `assoc:${n++}`, g.refs, g.rel);
  for (const el of model.elements) {
    const r = env.refs.get(el.id);
    if (!r) continue;
    for (const ps of psetsFor(el, c)) rel('IfcRelDefinesByProperties', `${el.id}:${ps.name}:r`, [r], ent('IfcPropertySet', `${el.id}:${ps.name}`, ps.name, ps.props.map(([k, v]) => w.add('IfcPropertySingleValue', k, null, { raw: pvRaw(v) }, null))));
    const q = qtoFor(el, c, s23);
    if (q) rel('IfcRelDefinesByProperties', `${el.id}:qto:r`, [r], ent('IfcElementQuantity', `${el.id}:qto`, q.name, null, q.items.map(([t, k, v]) => w.add(t === 'L' ? 'IfcQuantityLength' : t === 'A' ? 'IfcQuantityArea' : 'IfcQuantityVolume', k, null, null, R(v), ...(s23 ? [] : [null])))));
  }
  for (const [sid, list] of spaces) { const sr = env.storeyRefs.get(sid); if (sr) rel('IfcRelAggregates', `spaces:${sid}`, sr, list); }
}

import type { BIMElement, BIMModel, Box2, Command, DoorElement, Id, Vec2, Vec3, WallElement, WindowElement } from './bim-contract';
import { Commands, newId } from './bim-store';
import { angleOf, boxInflate, boxUnion, bounds2, createSpatialIndex, pointAtDistance, polylineLength, projectOnPolyline, type SpatialIndex } from './geom-core';
import { makeXf, transformElement, validOp, type TransformOp } from './transforms';

export interface TransformCommand extends Command { skipped: Id[]; created: Id[]; warnings: string[] }
export interface Rehost { patches: { id: Id; patch: Partial<BIMElement> }[]; warnings: string[]; detached: Id[] }
type Opening = DoorElement | WindowElement;
type PMap = Map<Id, Partial<BIMElement>>;
const isOpening = (e: BIMElement): e is Opening => e.kind === 'door' || e.kind === 'window';
const isWall = (e: BIMElement): e is WallElement => e.kind === 'wall';
const SNAP = 0.02, MAXN = 10000, TAU = 2 * Math.PI;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const withPatches = (m: BIMModel, p: PMap): BIMModel => ({ ...m, elements: m.elements.map(e => { const q = p.get(e.id); return q ? ({ ...e, ...q } as BIMElement) : e; }) });

function wrap(label: string, cmds: Command[], skipped: Id[], created: Id[], warnings: string[]): TransformCommand {
  const c = Commands.composite(label, cmds);
  return { label, apply: m => c.apply(m), revert: m => c.revert(m), skipped, created, warnings };
}

function pick(model: BIMModel, ids: Id[]): { sel: BIMElement[]; skipped: Id[]; warnings: string[] } {
  const by = new Map(model.elements.map(e => [e.id, e] as const)), want = new Set<Id>(), sk = new Set<Id>(), warnings: string[] = [];
  for (const id of ids) { const e = by.get(id); if (!e) warnings.push(`unknown element ${id}`); else if (e.locked) sk.add(id); else want.add(id); }
  for (const e of model.elements) if (isOpening(e) && e.hostWallId !== null && want.has(e.hostWallId) && !want.has(e.id)) {
    if (e.locked) { sk.add(e.id); warnings.push(`locked opening ${e.id} left on its transformed wall`); } else want.add(e.id);
  }
  if (sk.size) warnings.push(`${sk.size} locked element(s) skipped`);
  return { sel: model.elements.filter(e => want.has(e.id)), skipped: [...sk], warnings };
}

function wallFinder(model: BIMModel): (o: Opening) => { wall: WallElement; along: number } | null {
  let idx: SpatialIndex<WallElement> | null = null;
  const build = (): SpatialIndex<WallElement> => { const ix = createSpatialIndex<WallElement>(); for (const w of model.elements) if (isWall(w) && w.path.length > 1) ix.insert(boxInflate(bounds2(w.path), w.thickness / 2 + SNAP), w); return ix; };
  return o => {
    const ix = (idx ??= build()), p = o.position;
    let best: { wall: WallElement; along: number; d: number } | null = null;
    for (const w of ix.search({ min: p, max: p })) {
      if (w.storeyId !== o.storeyId) continue;
      const r = projectOnPolyline(p, w.path, w.closed);
      if (r.dist <= w.thickness / 2 + SNAP && (!best || r.dist < best.d - 1e-12 || (Math.abs(r.dist - best.d) <= 1e-12 && w.id < best.wall.id))) best = { wall: w, along: r.along, d: r.dist };
    }
    return best;
  };
}

function snapOpenings(model: BIMModel, ids: Id[], out: Rehost): void {
  const by = new Map(model.elements.map(e => [e.id, e] as const)), find = wallFinder(model);
  for (const id of ids) {
    const o = by.get(id); if (!o || !isOpening(o) || o.locked) continue;
    const h = o.hostWallId !== null ? by.get(o.hostWallId) : undefined;
    if (h && isWall(h) && h.path.length > 1 && h.storeyId === o.storeyId) {
      const r = projectOnPolyline(o.position, h.path, h.closed);
      if (r.dist <= h.thickness / 2 + SNAP) { out.patches.push({ id, patch: { distance: r.along } }); continue; }
    }
    const b = find(o);
    if (b) out.patches.push({ id, patch: { hostWallId: b.wall.id, distance: b.along } });
    else if (o.hostWallId !== null) { out.patches.push({ id, patch: { hostWallId: null } }); out.detached.push(id); out.warnings.push(`opening ${id} detached: no wall under it`); }
  }
}

export function rehostOpenings(model: BIMModel, changedWallIds: Id[], opts: { prev?: BIMModel; moved?: Id[] } = {}): Rehost {
  const ch = new Set(changedWallIds), by = new Map(model.elements.map(e => [e.id, e] as const));
  const pv = new Map((opts.prev?.elements ?? []).filter(isWall).map(w => [w.id, w] as const));
  const find = wallFinder(model), out: Rehost = { patches: [], warnings: [], detached: [] };
  for (const o of model.elements) {
    if (!isOpening(o) || o.locked || o.hostWallId === null || !ch.has(o.hostWallId)) continue;
    const h = by.get(o.hostWallId);
    if (!h || !isWall(h) || h.path.length < 2) {
      const b = find(o);
      if (b) out.patches.push({ id: o.id, patch: { hostWallId: b.wall.id, distance: b.along } });
      else { out.patches.push({ id: o.id, patch: { hostWallId: null } }); out.detached.push(o.id); out.warnings.push(`opening ${o.id} detached: host gone`); }
      continue;
    }
    const L = polylineLength(h.path, h.closed), w = pv.get(h.id), L0 = w && w.path.length > 1 ? polylineLength(w.path, w.closed) : 0;
    const d = Math.min(L, Math.max(0, L0 > 1e-9 ? (o.distance / L0) * L : o.distance)), at = pointAtDistance(h.path, d, h.closed);
    const rot = w && L0 > 1e-9 ? angleOf(at.tangent) + o.rotation - angleOf(pointAtDistance(w.path, o.distance, w.closed).tangent) : o.rotation;
    if (!Number.isFinite(d + at.point.x + at.point.y + rot)) { out.warnings.push(`opening ${o.id}: non-finite rehost, unchanged`); continue; }
    out.patches.push({ id: o.id, patch: { distance: d, position: at.point, rotation: rot } });
  }
  if (opts.moved?.length) snapOpenings(model, opts.moved, out);
  return out;
}

function inPlace(model: BIMModel, ids: Id[], op: TransformOp, label: string): TransformCommand {
  const bad = validOp(op); if (bad) return wrap(label, [], [], [], [bad]);
  const { sel, skipped, warnings } = pick(model, ids), on = new Set(sel.map(e => e.id)), P: PMap = new Map();
  for (const e of sel) P.set(e.id, transformElement(e, op, model));
  const alone = sel.filter(e => isOpening(e) && !(e.hostWallId !== null && on.has(e.hostWallId))).map(e => e.id);
  if (alone.length) {
    const r = rehostOpenings(withPatches(model, P), [], { moved: alone });
    for (const x of r.patches) P.set(x.id, { ...P.get(x.id), ...x.patch } as Partial<BIMElement>);
    warnings.push(...r.warnings);
  }
  const list = [...P].filter(([, p]) => Object.keys(p).length > 0).map(([id, patch]) => ({ id, patch }));
  return wrap(label, list.length ? [Commands.updateElements(list)] : [], skipped, [], warnings);
}

function copies(model: BIMModel, ids: Id[], ops: TransformOp[], label: string, extra: string[]): TransformCommand {
  for (const op of ops) { const bad = validOp(op); if (bad) return wrap(label, [], [], [], [...extra, bad]); }
  const { sel, skipped, warnings } = pick(model, ids), added: BIMElement[] = [], lone: Id[] = [];
  warnings.unshift(...extra);
  for (const op of ops) {
    const map = new Map(sel.map(e => [e.id, newId(e.kind)] as const));
    for (const e of sel) {
      const c = { ...clone(e), ...transformElement(e, op, model), id: map.get(e.id) ?? newId(e.kind) } as BIMElement;
      delete c.source;
      if (isOpening(c)) { const h = c.hostWallId !== null ? map.get(c.hostWallId) : undefined; if (h !== undefined) c.hostWallId = h; else lone.push(c.id); }
      added.push(c);
    }
  }
  if (lone.length) {
    const byId = new Map(added.map(e => [e.id, e] as const));
    const r = rehostOpenings({ ...model, elements: [...model.elements, ...added] }, [], { moved: lone });
    for (const x of r.patches) { const t = byId.get(x.id); if (t) Object.assign(t, x.patch); }
    warnings.push(...r.warnings);
  }
  return wrap(label, added.length ? [Commands.addElements(added)] : [], skipped, added.map(e => e.id), warnings);
}

function cnt(n: number, w: string[]): number {
  if (!Number.isFinite(n)) { w.push('count not finite; using 1'); return 1; }
  const r = Math.min(MAXN, Math.max(1, Math.round(n))); if (r !== n) w.push(`count ${n} clamped to ${r}`); return r;
}
export function powOp(op: TransformOp, k: number): TransformOp {
  switch (op.kind) {
    case 'move': return { kind: 'move', d: { x: op.d.x * k, y: op.d.y * k, z: op.d.z * k } };
    case 'rotate': return { ...op, angle: op.angle * k };
    case 'scale': return { ...op, factor: op.factor ** k };
    case 'mirror': return k % 2 ? op : { kind: 'move', d: { x: 0, y: 0, z: 0 } };
  }
}

export const moveCommand = (model: BIMModel, ids: Id[], d: Vec3): TransformCommand => inPlace(model, ids, { kind: 'move', d }, 'Move');
export const rotateCommand = (model: BIMModel, ids: Id[], pivot: Vec2, angle: number): TransformCommand => inPlace(model, ids, { kind: 'rotate', pivot, angle }, 'Rotate');
export const scaleCommand = (model: BIMModel, ids: Id[], base: Vec2, factor: number): TransformCommand => inPlace(model, ids, { kind: 'scale', base, factor }, 'Scale');
export function copyCommand(model: BIMModel, ids: Id[], op: TransformOp, count = 1): TransformCommand {
  const w: string[] = [], n = cnt(count, w);
  return copies(model, ids, Array.from({ length: n }, (_, i) => powOp(op, i + 1)), 'Copy', w);
}
export function mirrorCommand(model: BIMModel, ids: Id[], a: Vec2, b: Vec2, keepOriginal: boolean): TransformCommand {
  const op: TransformOp = { kind: 'mirror', a, b };
  return keepOriginal ? copies(model, ids, [op], 'Mirror copy', []) : inPlace(model, ids, op, 'Mirror');
}
export function arrayLinear(model: BIMModel, ids: Id[], o: { count: number; dx: number; dy: number; dz?: number }): TransformCommand {
  const w: string[] = [], n = cnt(o.count, w), dz = o.dz ?? 0;
  return copies(model, ids, Array.from({ length: n - 1 }, (_, i): TransformOp => ({ kind: 'move', d: { x: o.dx * (i + 1), y: o.dy * (i + 1), z: dz * (i + 1) } })), 'Linear array', w);
}
export function arrayRadial(model: BIMModel, ids: Id[], o: { center: Vec2; count: number; totalAngle: number; rotateItems: boolean }): TransformCommand {
  const w: string[] = [], n = cnt(o.count, w);
  if (!Number.isFinite(o.totalAngle)) return wrap('Radial array', [], [], [], [...w, 'totalAngle not finite']);
  const step = Math.abs(o.totalAngle) >= TAU - 1e-9 ? o.totalAngle / n : n > 1 ? o.totalAngle / (n - 1) : 0, c0 = selectionCentre(model, ids) ?? o.center;
  const ops = Array.from({ length: n - 1 }, (_, i): TransformOp => {
    const r: TransformOp = { kind: 'rotate', pivot: o.center, angle: step * (i + 1) };
    if (o.rotateItems) return r;
    const p = makeXf(r).p(c0); return { kind: 'move', d: { x: p.x - c0.x, y: p.y - c0.y, z: 0 } };
  });
  return copies(model, ids, ops, 'Radial array', w);
}

function elBox(e: BIMElement): Box2 | null {
  const pb = (pts: Vec2[], r = 0): Box2 | null => { const q = pts.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)); if (!q.length) return null; const b = bounds2(q); return r > 0 && Number.isFinite(r) ? boxInflate(b, r) : b; };
  switch (e.kind) {
    case 'wall': return pb(e.path, e.thickness / 2);
    case 'column': case 'furniture': return pb([e.position], Math.hypot(e.width, e.depth) / 2);
    case 'beam': return pb([e.start, e.end], e.width / 2);
    case 'roof': return pb(e.boundary, e.overhang);
    case 'slab': case 'space': return pb(e.boundary);
    case 'door': case 'window': return pb([e.position], e.width / 2);
    case 'stair': { const L = Math.max(0, e.risers - 1) * e.treadDepth + (e.shape === 'straight' ? 0 : e.landingDepth); return pb([e.origin, { x: e.origin.x + Math.cos(e.direction) * L, y: e.origin.y + Math.sin(e.direction) * L }], e.width); }
    case 'mep_segment': return pb(e.path.map(p => ({ x: p.x, y: p.y })));
    case 'mep_fixture': return pb([e.position]);
  }
}
export function selectionBounds(model: BIMModel, ids: Id[]): Box2 | null {
  const want = new Set(ids); let b: Box2 | null = null;
  for (const e of model.elements) if (want.has(e.id)) { const eb = elBox(e); if (eb) b = b ? boxUnion(b, eb) : eb; }
  return b;
}
export function selectionCentre(model: BIMModel, ids: Id[]): Vec2 | null {
  const b = selectionBounds(model, ids); return b ? { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 } : null;
}
import type { BIMElement, BIMModel, BeamElement, Box2, ColumnElement, Discipline, DoorElement, DrawEntity, DrawLayer, DrawStyle, DrawingDoc, FamilyId, Id, MepSystem, Polygon, Symbol2DParams, Vec2, WallElement, WindowElement, StairElement, SpaceElement } from './bim-contract';
import { add2, angleOf, bulgePolyline, closestOnSeg, createSpatialIndex, cross2, dist2, len2, mul2, norm2, perp2, pointAtDistance, polylineLength, rot2, sub2 } from './geom-core';
import { clipSegmentToPolygon, pointInPolygon, polyArea, polygonBoolean, strokePolyline } from './geom-poly';
import { buildSymbol2D } from './symbols-2d';
import { getMaterialDef } from './materials';

export interface PlanViewOptions {
  scale?: number; cutHeight?: number; showUnderlay?: boolean; showFurniture?: boolean; showMEP?: boolean; showSpaces?: boolean;
  showGrids?: boolean; showHiddenBeams?: boolean; showTags?: boolean; materialHatch?: boolean; discipline?: Discipline | Discipline[]; paperColors?: boolean;
}
export type PlanDoc = DrawingDoc & { warnings: string[] };

type Opening = DoorElement | WindowElement;
type Raw = DrawEntity extends infer E ? E extends DrawEntity ? Omit<E, 'id' | 'sourceId'> : never : never;
interface Seg { id: Id; a: Vec2; b: Vec2; half: number }
interface WallGeo { w: WallElement; path: Vec2[]; centre: Vec2[] }
type Emit = (src: Id | undefined, part: string, e: Raw) => void;

const num = (v: number | undefined, d: number): number => (v !== undefined && Number.isFinite(v) && v > 0 ? v : d);
const byId = (a: { id: Id }, b: { id: Id }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const finite = (p: Vec2): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);
const key = (p: Vec2): string => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;
const fnv = (s: string, seed: number): string => {
  let h = seed;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
};
const ringsOf = (p: Polygon): Vec2[][] => [p.outer, ...p.holes];
const clean = (pts: Vec2[], closed: boolean): Vec2[] => {
  const out = pts.filter((p, i) => i === 0 || dist2(p, pts[i - 1]!) > 1e-6);
  if (closed && out.length > 2 && dist2(out[0]!, out[out.length - 1]!) <= 1e-6) out.pop();
  return out;
};
const place = (local: Vec2[], at: Vec2, ang: number): Vec2[] => local.map(p => add2(at, rot2(p, ang)));
const rect = (c: Vec2, ang: number, w: number, d: number): Vec2[] =>
  place([{ x: -w / 2, y: -d / 2 }, { x: w / 2, y: -d / 2 }, { x: w / 2, y: d / 2 }, { x: -w / 2, y: d / 2 }], c, ang);

function shift(pts: Vec2[], d: number, closed: boolean): Vec2[] {
  const n = pts.length;
  if (d === 0) return pts;
  return pts.map((p, i) => {
    const prev = i > 0 || closed ? pts[(i + n - 1) % n]! : undefined;
    const next = i < n - 1 || closed ? pts[(i + 1) % n]! : undefined;
    const n1 = prev ? perp2(norm2(sub2(p, prev))) : undefined;
    const n2 = next ? perp2(norm2(sub2(next, p))) : undefined;
    const a = n1 ?? n2!, b = n2 ?? n1!;
    const k = Math.max(0.2, 1 + a.x * b.x + a.y * b.y);
    return add2(p, mul2(add2(a, b), d / k));
  });
}

function wallGeo(w: WallElement, warn: string[]): WallGeo | null {
  const raw = w.path.every(finite) && w.path.length > 1 ? clean(bulgePolyline(w.path, w.bulges, w.closed), w.closed) : [];
  if (raw.length < 2 || !(w.thickness > 0) || !Number.isFinite(w.thickness + w.height + w.baseOffset)) {
    warn.push(`wall ${w.id}: invalid geometry, skipped`);
    return null;
  }
  const off = w.justification === 'left' ? -w.thickness / 2 : w.justification === 'right' ? w.thickness / 2 : 0;
  return { w, path: raw, centre: shift(raw, off, w.closed) };
}

function footprints(walls: WallGeo[]): Map<Id, Polygon[]> {
  const ends = new Map<string, { id: Id; dir: Vec2; half: number }[]>();
  const endsOf = (g: WallGeo): { i: number; dir: Vec2 }[] => g.w.closed ? [] : [
    { i: 0, dir: norm2(sub2(g.centre[0]!, g.centre[1]!)) },
    { i: g.centre.length - 1, dir: norm2(sub2(g.centre[g.centre.length - 1]!, g.centre[g.centre.length - 2]!)) }];
  for (const g of walls) for (const e of endsOf(g)) {
    const k = key(g.path[e.i]!);
    const list = ends.get(k) ?? [];
    list.push({ id: g.w.id, dir: e.dir, half: g.w.thickness / 2 });
    ends.set(k, list);
  }
  return new Map(walls.map(g => {
    const pts = g.centre.slice();
    for (const e of endsOf(g)) {
      let ext = 0;
      for (const o of ends.get(key(g.path[e.i]!)) ?? [])
        if (o.id !== g.w.id && Math.abs(cross2(o.dir, e.dir)) > 0.1) ext = Math.max(ext, o.half);
      pts[e.i] = add2(pts[e.i]!, mul2(e.dir, ext));
    }
    return [g.w.id, strokePolyline(pts, g.w.thickness, g.w.closed, 'flat', 'miter')];
  }));
}

function ownerFinder(walls: WallGeo[]): (p: Vec2) => Id | undefined {
  const idx = createSpatialIndex<Seg>(2);
  for (const g of walls) {
    const c = g.centre, n = g.w.closed ? c.length : c.length - 1, half = g.w.thickness / 2;
    for (let i = 0; i < n; i++) {
      const a = c[i]!, b = c[(i + 1) % c.length]!, m = half * 2 + 0.05;
      idx.insert({ min: { x: Math.min(a.x, b.x) - m, y: Math.min(a.y, b.y) - m }, max: { x: Math.max(a.x, b.x) + m, y: Math.max(a.y, b.y) + m } }, { id: g.w.id, a, b, half });
    }
  }
  return p => {
    let best: Id | undefined, score = Infinity;
    for (const s of idx.search({ min: p, max: p }).sort(byId)) {
      const d = closestOnSeg(p, s.a, s.b).dist, v = Math.abs(d - s.half) + (d > s.half + 0.02 ? 10 : 0);
      if (v < score - 1e-9) { score = v; best = s.id; }
    }
    return best;
  };
}

function edges(polys: Polygon[], owner: (p: Vec2) => Id | undefined, part: string, style: DrawStyle, emit: Emit): void {
  for (const pg of polys) for (const r of ringsOf(pg)) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!;
    emit(owner(mul2(add2(a, b), 0.5)), `${part}:${[key(a), key(b)].sort().join(':')}`, { type: 'line', style, a, b });
  });
}

function openingFrame(o: Opening, host: WallGeo | undefined): { c: Vec2; ang: number; t: number } {
  if (!host) return { c: o.position, ang: o.rotation, t: num(o.frameDepth, 0.2) };
  const closed = host.w.closed, total = polylineLength(host.path, closed);
  const d = Math.min(total, Math.max(0, Number.isFinite(o.distance) ? o.distance : 0));
  const at = pointAtDistance(host.path, d, closed);
  const off = host.w.justification === 'left' ? -0.5 : host.w.justification === 'right' ? 0.5 : 0;
  return { c: add2(at.point, mul2(perp2(norm2(at.tangent)), off * host.w.thickness)), ang: angleOf(at.tangent), t: host.w.thickness };
}

function finishLines(g: WallGeo, holes: Polygon[], style: DrawStyle, emit: Emit): void {
  const depth = { left: 0, right: 0 };
  g.w.finishes.forEach((f, fi) => {
    depth[f.side] += num(f.thickness, 0);
    if (depth[f.side] <= 0 || depth[f.side] >= g.w.thickness) return;
    const line = shift(g.centre, (f.side === 'left' ? 1 : -1) * (g.w.thickness / 2 - depth[f.side]), g.w.closed);
    const n = g.w.closed ? line.length : line.length - 1;
    for (let i = 0; i < n; i++) {
      const a = line[i]!, b = line[(i + 1) % line.length]!, d = sub2(b, a), l2 = d.x * d.x + d.y * d.y;
      if (l2 < 1e-12) continue;
      const par = (p: Vec2): number => ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2;
      const cuts = holes.flatMap(h => clipSegmentToPolygon(a, b, h)).map(([p, q]) => [par(p), par(q)].sort((x, y) => x - y)).sort((x, y) => x[0]! - y[0]!);
      let from = 0, k = 0;
      for (const [s, e] of [...cuts, [1, 1]]) {
        if (s! - from > 1e-6) emit(g.w.id, `fin${fi}:${i}:${k++}`, { type: 'line', style, a: add2(a, mul2(d, from)), b: add2(a, mul2(d, s!)) });
        from = Math.max(from, e!);
      }
    }
  });
}

function columnRing(c: ColumnElement): Vec2[] {
  const w = c.width / 2, d = c.depth / 2, tw = c.webThickness, tf = c.flangeThickness;
  const p = (x: number, y: number): Vec2 => ({ x, y });
  const local = c.shape === 'circle' ? Array.from({ length: 32 }, (_, i) => p(w * Math.cos(i * Math.PI / 16), w * Math.sin(i * Math.PI / 16)))
    : c.shape === 'L' ? [p(-w, -d), p(w, -d), p(w, -d + tf), p(-w + tw, -d + tf), p(-w + tw, d), p(-w, d)]
    : c.shape === 'T' ? [p(-tw / 2, -d), p(tw / 2, -d), p(tw / 2, d - tf), p(w, d - tf), p(w, d), p(-w, d), p(-w, d - tf), p(-tw / 2, d - tf)]
    : [p(-w, -d), p(w, -d), p(w, d), p(-w, d)];
  return place(local, c.position, c.rotation);
}

function pole(pg: Polygon): Vec2 {
  const dist = (p: Vec2): number => {
    let m = Infinity;
    for (const r of ringsOf(pg)) r.forEach((a, i) => { m = Math.min(m, closestOnSeg(p, a, r[(i + 1) % r.length]!).dist); });
    return pointInPolygon(p, pg) === 'out' ? -m : m;
  };
  const xs = pg.outer.map(p => p.x), ys = pg.outer.map(p => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const cell = (x: number, y: number, h: number) => { const d = dist({ x, y }); return { x, y, h, d, max: d + h * Math.SQRT2 }; };
  let best = cell((x0 + x1) / 2, (y0 + y1) / 2, 0);
  const size = Math.max(Math.min(x1 - x0, y1 - y0), Math.max(x1 - x0, y1 - y0) / 32);
  if (!(size > 0)) return { x: best.x, y: best.y };
  const queue: ReturnType<typeof cell>[] = [];
  for (let x = x0; x < x1; x += size) for (let y = y0; y < y1; y += size) queue.push(cell(x + size / 2, y + size / 2, size / 2));
  for (let it = 0; it < 250 && queue.length; it++) {
    let m = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i]!.max > queue[m]!.max) m = i;
    const c = queue.splice(m, 1)[0]!;
    if (c.d > best.d + 1e-9) best = c;
    if (c.max - best.d <= 0.05) break;
    const h = c.h / 2;
    for (const dx of [-h, h]) for (const dy of [-h, h]) queue.push(cell(c.x + dx, c.y + dy, h));
  }
  return { x: best.x, y: best.y };
}

const MEP: Record<MepSystem, [string, string, string]> = {
  conduit: ['E-COND', '#b8860b', 'dashed'], cable_tray: ['E-TRAY', '#a06000', 'continuous'], cold_water: ['P-CWTR', '#0066cc', 'continuous'],
  hot_water: ['P-HWTR', '#cc2200', 'continuous'], drainage: ['P-DRAN', '#6b4423', 'dashed'], storm: ['P-STRM', '#007777', 'dashdot'],
  vent: ['P-VENT', '#558855', 'dotted'], duct_supply: ['M-DUCT-SUPP', '#0088aa', 'continuous'], duct_return: ['M-DUCT-RETN', '#8844aa', 'dashed'],
  duct_exhaust: ['M-DUCT-EXHS', '#777700', 'dashed'], fire_sprinkler: ['F-SPRN', '#dd0000', 'continuous'], gas: ['P-GAS', '#cc8800', 'phantom'] };
const SIZES: Record<FamilyId, [number, number]> = {
  'san.wc': [0.4, 0.7], 'san.basin': [0.55, 0.45], 'san.shower': [0.9, 0.9], 'san.bath': [1.7, 0.75], 'san.sink': [0.8, 0.5], 'san.urinal': [0.4, 0.35] };

function layerTable(paper: boolean): Map<string, DrawLayer> {
  const ink = paper ? '#000000' : '#ffffff';
  const rows: [string, string, number, string][] = [
    ['A-UNDERLAY', paper ? '#bbbbbb' : '#555555', 0.1, 'dashed'], ['A-FLOR', ink, 0.18, 'continuous'], ['A-WALL-EXT', paper ? '#222222' : '#e8e8e8', 0.35, 'continuous'],
    ['A-WALL-INT', paper ? '#777777' : '#a0a0a0', 0.25, 'continuous'], ['A-WALL-FIN', ink, 0.09, 'continuous'], ['S-COLS', ink, 0.35, 'continuous'],
    ['S-BEAM-HID', ink, 0.18, 'dashed'], ['A-DOOR', ink, 0.18, 'continuous'], ['A-GLAZ', ink, 0.18, 'continuous'], ['A-FLOR-STRS', ink, 0.18, 'continuous'],
    ['A-ROOF', ink, 0.18, 'dashed'], ['A-FURN', ink, 0.13, 'continuous'], ['P-FIXT', ink, 0.13, 'continuous'], ['M-FIXT', ink, 0.18, 'continuous'],
    ...Object.values(MEP).map(([n, c, lt]): [string, string, number, string] => [n, c, 0.25, lt]),
    ['A-AREA-IDEN', ink, 0.18, 'continuous'], ['A-ANNO-TAG', ink, 0.18, 'continuous'], ['S-GRID', paper ? '#555555' : '#999999', 0.13, 'dashdot']];
  return new Map(rows.map(([name, color, lineweight, linetype]) => [name, { name, color, lineweight, linetype, visible: true, locked: false }]));
}

function extent(e: Raw): Vec2[] {
  switch (e.type) {
    case 'line': return [e.a, e.b];
    case 'polyline': case 'leader': return e.points;
    case 'arc': case 'circle': return [{ x: e.center.x - e.radius, y: e.center.y - e.radius }, { x: e.center.x + e.radius, y: e.center.y + e.radius }];
    case 'ellipse': { const r = len2(e.major); return [{ x: e.center.x - r, y: e.center.y - r }, { x: e.center.x + r, y: e.center.y + r }]; }
    case 'spline': return e.controlPoints;
    case 'text': case 'insert': return [e.position];
    case 'hatch': return e.polygons.flatMap(p => p.outer);
    case 'dimension': return e.defPoints;
  }
}

export function generatePlanView(model: BIMModel, storeyId: Id, opts: PlanViewOptions = {}): PlanDoc {
  const scale = num(opts.scale, 100), cut = num(opts.cutHeight, 1.2), paper = opts.paperColors ?? true;
  const layers = layerTable(paper), entities: DrawEntity[] = [], warnings: string[] = [];
  const seen = new Map<string, number>();
  let box: Box2 | null = null;
  const emit: Emit = (src, part, e) => {
    const pts = extent(e);
    if (!pts.every(finite)) { warnings.push(`${src ?? 'annotation'}: non-finite ${e.type} dropped`); return; }
    for (const p of pts) {
      box ??= { min: { ...p }, max: { ...p } };
      box.min.x = Math.min(box.min.x, p.x); box.min.y = Math.min(box.min.y, p.y);
      box.max.x = Math.max(box.max.x, p.x); box.max.y = Math.max(box.max.y, p.y);
    }
    const base = `${src ?? ''}|${part}`, n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = `pv-${fnv(`${base}|${n}`, 2166136261)}${fnv(`${n}|${base}`, 33554467)}`;
    entities.push({ ...e, id, ...(src === undefined ? {} : { sourceId: src }) } as DrawEntity);
  };
  const storey = model.storeys.find(s => s.id === storeyId);
  const doc = (): PlanDoc => ({
    id: `plan-${storeyId}`, name: `${storey?.name ?? storeyId} — Plan`, kind: 'plan', storeyId, scale, entities,
    blocks: {}, layers: [...layers.values()], bounds: box ?? { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } }, warnings });
  if (!storey) { warnings.push(`storey ${storeyId} not found`); return doc(); }

  const filter = opts.discipline === undefined ? null : new Set(([] as Discipline[]).concat(opts.discipline));
  const visible = (e: BIMElement): boolean => !e.hidden && (!filter || filter.has(e.discipline));
  const els = model.elements.filter(e => e.storeyId === storeyId && visible(e)).sort(byId);
  const of = <K extends BIMElement['kind']>(k: K) => els.filter((e): e is Extract<BIMElement, { kind: K }> => e.kind === k);
  const st = (layer: string, extra: Partial<DrawStyle> = {}): DrawStyle => ({ layer, ...extra });
  const text = (src: Id, part: string, layer: string, position: Vec2, mm: number, content: string): void =>
    emit(src, part, { type: 'text', style: st(layer), position, height: mm / 1000 * scale, rotation: 0, content, anchor: 'center' });
  const poly = (src: Id, part: string, style: DrawStyle, points: Vec2[], closed = true): void => emit(src, part, { type: 'polyline', style, points, closed });
  const solid = (src: Id, part: string, layer: string, polygons: Polygon[]): void =>
    emit(src, part, { type: 'hatch', style: st(layer), polygons, pattern: 'SOLID', scale: 1, angle: 0, solidColor: layers.get(layer)!.color });
  const symbol = (src: Id, family: FamilyId, layer: string, p: Symbol2DParams): void => {
    if (!finite(p.position) || !Number.isFinite(p.rotation + p.width + p.depth)) { warnings.push(`${src}: invalid symbol parameters`); return; }
    buildSymbol2D(family, p).forEach((e, i) => {
      const { id: _id, sourceId: _src, style, ...rest } = e;
      emit(src, `sym${i}`, { ...rest, style: { layer, linetype: style.linetype, lineweight: style.lineweight } } as Raw);
    });
  };

  const below = model.storeys.filter(s => s.index < storey.index).sort((a, b) => b.index - a.index || byId(a, b))[0];
  const cutWall = (w: WallElement): boolean => w.function !== 'parapet' && w.baseOffset < cut && w.baseOffset + w.height > cut;
  const geos = (list: BIMElement[]): WallGeo[] => list.flatMap(e => (e.kind === 'wall' ? wallGeo(e, warnings) ?? [] : []));
  if (opts.showUnderlay && below) {
    const under = geos(model.elements.filter(e => e.storeyId === below.id && visible(e)).sort(byId)).filter(g => cutWall(g.w));
    edges(polygonBoolean([...footprints(under).values()].flat(), [], 'union'), ownerFinder(under), 'under', st('A-UNDERLAY'), emit);
  }

  for (const s of of('slab')) {
    if (s.slabType === 'foundation' || s.boundary.length < 3) continue;
    const layer = s.slabType === 'roof' ? 'A-ROOF' : 'A-FLOR';
    poly(s.id, 'edge', st(layer), s.boundary);
    s.holes.forEach((h, i) => {
      if (h.length < 3 || !h.every(finite)) return;
      poly(s.id, `void${i}`, st(layer), h);
      const xs = h.map(p => p.x), ys = h.map(p => p.y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      [[{ x: x0, y: y0 }, { x: x1, y: y1 }], [{ x: x0, y: y1 }, { x: x1, y: y0 }]].forEach(([a, b], j) =>
        clipSegmentToPolygon(a!, b!, { outer: h, holes: [] }).forEach(([p, q], k) => emit(s.id, `x${i}:${j}:${k}`, { type: 'line', style: st(layer), a: p, b: q })));
    });
  }
  for (const r of of('roof')) if (r.boundary.length > 2) poly(r.id, 'roof', st('A-ROOF', { linetype: 'dashed' }), r.boundary);

  const allWalls = geos(els), walls = allWalls.filter(g => cutWall(g.w));
  const wallMap = new Map(walls.map(g => [g.w.id, g]));
  const openings = els.filter((e): e is Opening => e.kind === 'door' || e.kind === 'window');
  const placed = openings.flatMap(o => {
    const host = o.hostWallId === null ? undefined : wallMap.get(o.hostWallId);
    if (o.hostWallId !== null && !host) { warnings.push(`${o.id}: host wall not drawn`); return []; }
    if (!(o.width > 0)) { warnings.push(`${o.id}: invalid width`); return []; }
    const f = openingFrame(o, host);
    if (!finite(f.c) || !Number.isFinite(f.ang)) { warnings.push(`${o.id}: invalid position`); return []; }
    const isCut = o.sillHeight < cut && o.sillHeight + o.height > cut;
    return [{ o, f, isCut, hole: { outer: rect(f.c, f.ang, o.width, f.t + 0.002), holes: [] } as Polygon }];
  });
  const holes = placed.filter(p => p.isCut).map(p => p.hole);
  const holesByWall = new Map<Id, Polygon[]>();
  for (const p of placed) if (p.isCut && p.o.hostWallId !== null) {
    const l = holesByWall.get(p.o.hostWallId) ?? [];
    l.push(p.hole);
    holesByWall.set(p.o.hostWallId, l);
  }

  const prints = footprints(walls), owner = ownerFinder(walls);
  const ext = (w: WallElement): boolean => w.function === 'external' || w.function === 'retaining';
  const groups = new Map<string, WallGeo[]>();
  for (const g of walls) {
    const k = `${ext(g.w) ? 0 : 1}|${opts.materialHatch ? g.w.material : ''}`;
    const l = groups.get(k) ?? [];
    l.push(g);
    groups.set(k, l);
  }
  let claimed: Polygon[] = [];
  for (const k of [...groups.keys()].sort()) {
    const list = groups.get(k)!, layer = k.startsWith('0') ? 'A-WALL-EXT' : 'A-WALL-INT';
    let area = polygonBoolean(list.flatMap(g => prints.get(g.w.id) ?? []), [], 'union');
    if (holes.length) area = polygonBoolean(area, holes, 'difference');
    if (claimed.length) area = polygonBoolean(area, claimed, 'difference');
    claimed = claimed.concat(area);
    for (const pg of area) {
      const src = owner(mul2(add2(pg.outer[0]!, pg.outer[1]!), 0.5)) ?? list[0]!.w.id, at = pg.outer.map(key).sort()[0]!;
      solid(src, `poche:${at}`, layer, [pg]);
      if (!opts.materialHatch) continue;
      const m = getMaterialDef(model, list[0]!.w.material);
      emit(src, `hatch:${at}`, { type: 'hatch', style: st('A-WALL-FIN'), polygons: [pg], pattern: m.hatch, scale: m.hatchScale, angle: m.hatchAngle });
    }
    edges(area, owner, `out${layer}`, st(layer, { lineweight: layers.get(layer)!.lineweight }), emit);
  }
  for (const g of walls) finishLines(g, holesByWall.get(g.w.id) ?? [], st('A-WALL-FIN'), emit);
  for (const g of allWalls) if (g.w.function === 'parapet')
    for (const pg of footprints([g]).get(g.w.id) ?? []) ringsOf(pg).forEach((r, i) => poly(g.w.id, `parapet${i}`, st('A-WALL-EXT', { linetype: 'dashed', lineweight: 0.18 }), r));

  for (const { o, f, isCut, hole } of placed) {
    const layer = o.kind === 'door' ? 'A-DOOR' : 'A-GLAZ';
    if (!isCut) { if (o.sillHeight >= cut) poly(o.id, 'high', st(layer, { linetype: 'dashed' }), hole.outer); continue; }
    symbol(o.id, o.familyId, layer, { position: f.c, rotation: f.ang, width: o.width, depth: f.t, wallThickness: f.t, hinge: o.hinge,
      swingSide: o.swingSide, operation: o.operation, ...(o.kind === 'window' ? { panes: o.panes } : {}) });
    if (opts.showTags) text(o.id, 'tag', 'A-ANNO-TAG', add2(f.c, rot2({ x: 0, y: -(f.t / 2 + 0.003 * scale) }, f.ang)), 2, o.name);
  }

  for (const c of of('column')) {
    if (c.baseOffset >= cut) continue;
    if (!(c.width > 0 && (c.depth > 0 || c.shape === 'circle'))) { warnings.push(`${c.id}: invalid column size`); continue; }
    const ring = columnRing(c);
    if (c.baseOffset + c.height > cut) solid(c.id, 'fill', 'S-COLS', [{ outer: ring, holes: [] }]);
    if (c.shape === 'circle') emit(c.id, 'outline', { type: 'circle', style: st('S-COLS'), center: c.position, radius: c.width / 2 });
    else poly(c.id, 'outline', st('S-COLS'), ring);
  }

  if (opts.showHiddenBeams ?? true) for (const b of of('beam') as BeamElement[]) {
    if (b.topZ - b.depth < cut || !(dist2(b.start, b.end) > 1e-6)) continue;
    const n = mul2(perp2(norm2(sub2(b.end, b.start))), num(b.profile === 'rect' ? b.width : b.flangeWidth, b.width) / 2);
    [1, -1].forEach(s => emit(b.id, `edge${s}`, { type: 'line', style: st('S-BEAM-HID', { linetype: 'dashed' }), a: add2(b.start, mul2(n, s)), b: add2(b.end, mul2(n, s)) }));
  }

  for (const s of of('stair') as StairElement[]) {
    if (!(s.width > 0 && s.treadDepth > 0 && s.riserHeight > 0 && s.risers > 0)) { warnings.push(`${s.id}: invalid stair`); continue; }
    const first = s.shape === 'straight' ? s.risers : Math.max(1, Math.min(s.risers, s.flightSplit));
    const run = first * s.treadDepth, length = s.risers * s.treadDepth;
    symbol(s.id, `stair.${s.shape}`, 'A-FLOR-STRS', { position: s.origin, rotation: s.direction, width: s.width, depth: length, length, risers: s.risers,
      treadDepth: s.treadDepth, shape: s.shape, turn: s.turn, flightSplit: s.flightSplit, landingDepth: s.landingDepth });
    const at = (x: number, y: number): Vec2 => add2(s.origin, rot2({ x, y }, s.direction));
    emit(s.id, 'up', { type: 'leader', style: st('A-FLOR-STRS'), points: [at(0, 0), at(run, 0)], arrow: 'closed' });
    text(s.id, 'uptext', 'A-FLOR-STRS', at(-0.003 * scale, 0), 2, 'UP');
    const x = Math.min(run, Math.max(0, Math.ceil((cut - s.baseZ) / s.riserHeight) * s.treadDepth)), h = s.width / 2;
    poly(s.id, 'break', st('A-FLOR-STRS'), [at(x - 0.15, -h), at(x - 0.02, -0.1), at(x - 0.14, 0), at(x + 0.14, 0), at(x + 0.02, 0.1), at(x + 0.15, h)], false);
  }

  if (opts.showFurniture ?? true) for (const f of of('furniture'))
    symbol(f.id, f.familyId, 'A-FURN', { position: f.position, rotation: f.rotation, width: f.width, depth: f.depth, mirrored: f.mirrored });
  const mep = opts.showMEP ?? true;
  for (const f of of('mep_fixture')) {
    const san = f.familyId.startsWith('san.');
    if (!(san ? opts.showFurniture ?? true : mep)) continue;
    const [w, d] = SIZES[f.familyId] ?? [0.3, 0.3], pw = f.props['width'], pd = f.props['depth'];
    symbol(f.id, f.familyId, san ? 'P-FIXT' : 'M-FIXT', { position: { x: f.position.x, y: f.position.y }, rotation: f.rotation,
      width: num(typeof pw === 'number' ? pw : undefined, w), depth: num(typeof pd === 'number' ? pd : undefined, d) });
  }
  if (mep) for (const m of of('mep_segment')) {
    const pts = clean(m.path.map(p => ({ x: p.x, y: p.y })), false), layer = MEP[m.system][0];
    if (pts.length > 1) poly(m.id, 'run', st(layer), pts, false);
    else if (pts[0]) emit(m.id, 'riser', { type: 'circle', style: st(layer), center: pts[0], radius: num(m.section.shape === 'round' ? m.section.diameter : m.section.width, 0.05) / 2 });
  }

  if (opts.showSpaces ?? true) for (const s of of('space') as SpaceElement[]) {
    if (s.boundary.length < 3 || ![s.boundary, ...s.holes].every(r => r.every(finite))) { warnings.push(`${s.id}: invalid space boundary`); continue; }
    const pg: Polygon = { outer: s.boundary, holes: s.holes.filter(h => h.length > 2) };
    const area = pg.holes.reduce((a, h) => a - Math.abs(polyArea(h)), Math.abs(polyArea(pg.outer)));
    const c = pole(pg), gap = 0.004 * scale;
    [s.label || s.name, s.number, `${area.toFixed(1)} m²`].filter(t => t !== '')
      .forEach((t, i) => text(s.id, `label${i}`, 'A-AREA-IDEN', { x: c.x, y: c.y + gap * (1 - i) }, i === 0 ? 3 : 2.5, t));
  }

  for (const px of of('proxy')) {
    if (px.footprint && px.footprint.length >= 3 && px.footprint.every(finite)) {
      poly(px.id, 'outline', st('A-DETL'), px.footprint, true);
    }
  }

  if (opts.showGrids ?? true) for (const g of [...model.grids].sort(byId)) {
    if (!(dist2(g.start, g.end) > 1e-6)) continue;
    const r = 0.004 * scale, u = norm2(sub2(g.end, g.start));
    emit(g.id, 'axis', { type: 'line', style: st('S-GRID'), a: g.start, b: g.end });
    [add2(g.start, mul2(u, -r)), add2(g.end, mul2(u, r))].forEach((center, i) => {
      emit(g.id, `bubble${i}`, { type: 'circle', style: st('S-GRID', { linetype: 'continuous' }), center, radius: r });
      text(g.id, `label${i}`, 'S-GRID', center, 3, g.label);
    });
  }
  return doc();
}


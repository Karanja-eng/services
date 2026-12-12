import type { BIMElement, BIMModel, Box2, DrawEntity, DrawingDoc, DrawLayer, DrawStyle, Id, MeshData, Polygon, SectionDef, Vec2 } from './bim-contract';
import { add2, sub2, mul2, dot2, perp2, len2, norm2, bounds2, boxInflate, createSpatialIndex, segIntersect } from './geom-core';
import { ensureCCW, ensureCW, pointInPolygon, polygonBoolean } from './geom-poly';
import { getMaterialDef } from './materials';

interface P3 { x: number; y: number; d: number }
interface Frame { a: Vec2; u: Vec2; n: Vec2; len: number; depth: number; bot: number; top: number }
interface Region { pg: Polygon; mat: string; src: Id | undefined }
interface Edge { a: number; b: number; used: boolean }
type Seg = [Vec2, Vec2];
type Body = DrawEntity extends infer E ? (E extends unknown ? Omit<E, 'id'> : never) : never;

const ON = 1e-5, WELD = 1e-6, CELL = 1e-4, M = 2 ** 26, PAPER = '#ffffff';
const st = (layer: string, lineweight: number, linetype = 'continuous', color = '#000000'): DrawStyle => ({ layer, lineweight, linetype, color });
const layer = (name: string, color: string, lineweight: number, linetype = 'continuous'): DrawLayer => ({ name, color, lineweight, linetype, visible: true, locked: false });
const layers = (): DrawLayer[] => [layer('S-BEYOND', '#333333', 0.18), layer('S-CUT', '#000000', 0.5), layer('S-HATCH', '#555555', 0.13), layer('S-GRID', '#666666', 0.18, 'dashdot'), layer('S-LEVEL', '#000000', 0.25), layer('S-ANNO', '#000000', 0.25)];

function emitter(prefix: string) {
  const list: DrawEntity[] = [];
  const add = (e: Body): void => { list.push({ ...e, id: `${prefix}:${list.length}` } as DrawEntity); };
  const line = (a: Vec2, b: Vec2, style: DrawStyle): void => add({ type: 'line', a, b, style });
  const poly = (points: Vec2[], style: DrawStyle, sourceId?: Id): void => add({ type: 'polyline', points, closed: true, style, ...(sourceId ? { sourceId } : {}) });
  const text = (position: Vec2, height: number, content: string, anchor: 'left' | 'center' | 'right' = 'center', lay = 'S-ANNO'): void =>
    add({ type: 'text', position, height, rotation: 0, content, anchor, style: st(lay, 0.25) });
  const circle = (center: Vec2, radius: number, lay: string): void => add({ type: 'circle', center, radius, style: st(lay, 0.25) });
  return { list, add, line, poly, text, circle };
}

function area(r: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!; s += p.x * q.y - q.x * p.y; }
  return s / 2;
}

function welder() {
  const grid = new Map<number, number[]>(), pts: Vec2[] = [];
  const id = (p: Vec2): number => {
    const ix = Math.floor(p.x / CELL), iy = Math.floor(p.y / CELL), fx = p.x / CELL - ix, fy = p.y / CELL - iy, e = WELD / CELL;
    for (let i = fx < e ? ix - 1 : ix; i <= (fx > 1 - e ? ix + 1 : ix); i++)
      for (let j = fy < e ? iy - 1 : iy; j <= (fy > 1 - e ? iy + 1 : iy); j++)
        for (const k of grid.get(i * 1e8 + j) ?? []) if (Math.abs(pts[k]!.x - p.x) <= WELD && Math.abs(pts[k]!.y - p.y) <= WELD) return k;
    const k = pts.push(p) - 1, key = ix * 1e8 + iy, cell = grid.get(key);
    if (cell) cell.push(k); else grid.set(key, [k]);
    return k;
  };
  return { pts, id };
}

function tidy(loop: Vec2[]): Vec2[] {
  const r = loop.map(({ x, y }) => ({ x, y }));
  for (let i = 0; r.length > 2 && i < r.length;) {
    const p = r[(i + r.length - 1) % r.length]!, c = r[i]!, n = r[(i + 1) % r.length]!;
    const e = sub2(n, p), v = sub2(c, p), l = len2(e);
    const h = l < 1e-9 ? len2(v) : Math.abs(e.x * v.y - e.y * v.x) / l;
    if (h < ON) { r.splice(i, 1); if (i > 0) i--; } else i++;
  }
  return r;
}

function chain(segs: Seg[], directed: boolean): { loops: Vec2[][]; open: boolean } {
  const w = welder(), edges = new Map<number, [number, number, number]>();
  for (const [p, q] of segs) {
    const a = w.id(p), b = w.id(q);
    if (a === b) continue;
    if (directed) {
      const rev = edges.get(b * M + a);
      if (rev && rev[2] > 0) { rev[2]--; continue; }
      const e = edges.get(a * M + b);
      if (e) e[2]++; else edges.set(a * M + b, [a, b, 1]);
    } else {
      const key = Math.min(a, b) * M + Math.max(a, b), e = edges.get(key);
      if (e) e[2] ^= 1; else edges.set(key, [a, b, 1]);
    }
  }
  const adj = new Map<number, Edge[]>();
  const link = (n: number, e: Edge): void => { const l = adj.get(n); if (l) l.push(e); else adj.set(n, [e]); };
  for (const [a, b, count] of edges.values())
    for (let i = 0; i < count; i++) { const e: Edge = { a, b, used: false }; link(a, e); if (!directed) link(b, e); }
  const take = (n: number): number => {
    const l = adj.get(n);
    for (let e = l?.pop(); e; e = l?.pop()) if (!e.used) { e.used = true; return e.a === n ? e.b : e.a; }
    return -1;
  };
  const loops: Vec2[][] = [];
  let open = false;
  for (const start of adj.keys()) {
    for (let first = take(start); first >= 0; first = take(start)) {
      const path = [start], at = new Map<number, number>([[start, 0]]);
      for (let next = first; next >= 0; next = take(path[path.length - 1]!)) {
        const i = at.get(next);
        if (i === undefined) { at.set(next, path.length); path.push(next); continue; }
        const tail = path.splice(i + 1);
        for (const n of tail) at.delete(n);
        const loop = tidy([next, ...tail].map(n => w.pts[n]!));
        if (loop.length > 2 && Math.abs(area(loop)) > 1e-8) loops.push(loop);
      }
      if (path.length > 1) open = true;
    }
  }
  return { loops, open };
}

function inside(r: Vec2[], host: Vec2[]): boolean {
  const pg: Polygon = { outer: host, holes: [] };
  for (let i = 0; i < r.length; i++) {
    const where = pointInPolygon(mul2(add2(r[i]!, r[(i + 1) % r.length]!), 0.5), pg);
    if (where !== 'edge') return where === 'in';
  }
  return false;
}

const within = (a: Box2, b: Box2): boolean => a.min.x >= b.min.x - WELD && a.min.y >= b.min.y - WELD && a.max.x <= b.max.x + WELD && a.max.y <= b.max.y + WELD;
const byPos = (a: Polygon, b: Polygon): number => { const p = bounds2(a.outer).min, q = bounds2(b.outer).min; return p.x - q.x || p.y - q.y || Math.abs(area(a.outer)) - Math.abs(area(b.outer)); };

function evenOdd(loops: Vec2[][]): Polygon[] {
  const s = loops.map(r => ({ r, size: Math.abs(area(r)), box: bounds2(r), level: 0, pg: null as Polygon | null }))
    .sort((p, q) => q.size - p.size || p.box.min.x - q.box.min.x || p.box.min.y - q.box.min.y);
  const out: Polygon[] = [];
  s.forEach((c, i) => {
    for (let j = i - 1; j >= 0; j--) {
      const h = s[j]!;
      if (!within(c.box, h.box) || !inside(c.r, h.r)) continue;
      c.level = h.level + 1;
      if (c.level % 2 === 1) h.pg?.holes.push(ensureCW(c.r));
      break;
    }
    if (c.level % 2 === 0) { c.pg = { outer: ensureCCW(c.r), holes: [] }; out.push(c.pg); }
  });
  return out;
}

function oriented(loops: Vec2[][]): Polygon[] {
  const outs = loops.filter(l => area(l) > 0).sort((a, b) => area(a) - area(b)).map(r => ({ outer: r, holes: [] as Vec2[][] }));
  for (const h of loops.filter(l => area(l) < 0)) outs.find(o => area(o.outer) > -area(h) && inside(h, o.outer))?.holes.push(h);
  return outs;
}

const union = (l: Polygon[]): Polygon[] => l.length < 2 ? l : polygonBoolean(union(l.slice(0, l.length >> 1)), union(l.slice(l.length >> 1)), 'union');

function unique(l: Polygon[]): Polygon[] {
  const seen = new Map<string, Polygon>();
  for (const pg of l) {
    const key = [pg.outer, ...pg.holes].map(r => r.map(p => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).sort().join(';')).sort().join('|');
    seen.set(key, pg);
  }
  return [...seen.values()];
}

function merge(rs: Region[]): Region[] {
  const idx = createSpatialIndex<number>(2), parent = rs.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  rs.forEach((r, i) => {
    const box = boxInflate(bounds2(r.pg.outer), ON);
    for (const j of idx.search(box)) if (rs[j]!.mat === r.mat) parent[find(i)] = find(j);
    idx.insert(box, i);
  });
  const groups = new Map<number, Region[]>();
  rs.forEach((r, i) => { const k = find(i), g = groups.get(k); if (g) g.push(r); else groups.set(k, [r]); });
  return [...groups.values()].flatMap(g => {
    if (g.length < 2) return g;
    const { mat, src } = g[0]!, same = g.every(r => r.src === src);
    return union(g.map(r => r.pg)).map(pg => ({ pg, mat, src: same ? src : undefined }));
  }).sort((a, b) => byPos(a.pg, b.pg));
}

const mix = (a: P3, b: P3, t: number): P3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, d: a.d + (b.d - a.d) * t });

function clip(poly: P3[], f: (p: P3) => number): P3[] {
  const out: P3[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!, fp = f(p), fq = f(q);
    if (fp >= -1e-7) out.push(p);
    if ((fp < -1e-7) !== (fq < -1e-7)) out.push(fp < fq ? mix(p, q, fp / (fp - fq)) : mix(q, p, fq / (fq - fp)));
  });
  return out;
}

function windowed(pg: Polygon, f: Frame): Polygon[] {
  const b = bounds2(pg.outer);
  if (b.min.x >= -WELD && b.max.x <= f.len + WELD && b.min.y >= f.bot - WELD && b.max.y <= f.top + WELD) return [pg];
  const x0 = Math.max(b.min.x, 0), x1 = Math.min(b.max.x, f.len), y0 = Math.max(b.min.y, f.bot), y1 = Math.min(b.max.y, f.top);
  if (x1 - x0 <= WELD || y1 - y0 <= WELD) return [];
  return polygonBoolean([pg], [{ outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], holes: [] }], 'intersection');
}

function frameOf(def: SectionDef): Frame | null {
  if (![def.a.x, def.a.y, def.b.x, def.b.y].every(Number.isFinite)) return null;
  const ab = sub2(def.b, def.a), len = len2(ab);
  if (!(len > WELD) || !(def.depth >= 0)) return null;
  const u = norm2(ab);
  return { a: def.a, u, n: mul2(perp2(u), def.lookSide), len, depth: def.depth,
    bot: Number.isFinite(def.bottom) ? def.bottom! : -Infinity, top: Number.isFinite(def.top) ? def.top! : Infinity };
}

function collect(f: Frame, meshes: MeshData[], model: BIMModel) {
  const byId = new Map<Id, BIMElement>(model.elements.map(e => [e.id, e]));
  const cuts = new Map<string, { src: Id; mat: string; segs: Seg[] }>();
  const views = new Map<Id, { minD: number; maxD: number; pgs: Polygon[] }>();
  const warnings = new Set<string>();
  const planes: ((p: P3) => number)[] = [p => p.d, p => f.depth - p.d, p => p.x, p => f.len - p.x, p => p.y - f.bot, p => f.top - p.y];
  for (const m of meshes) {
    const el = byId.get(m.elementId);
    if (el?.hidden || el?.kind === 'space') continue;
    const v: P3[] = [];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, d0 = Infinity, d1 = -Infinity;
    for (let i = 0; i + 2 < m.positions.length; i += 3) {
      const px = m.positions[i]! - f.a.x, py = m.positions[i + 1]! - f.a.y;
      const x = px * f.u.x + py * f.u.y, y = m.positions[i + 2]!, raw = px * f.n.x + py * f.n.y, d = Math.abs(raw) < ON ? 0 : raw;
      v.push({ x, y, d });
      if (!Number.isFinite(x + y + d)) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); d0 = Math.min(d0, d); d1 = Math.max(d1, d);
    }
    if (x1 < 0 || x0 > f.len || y1 < f.bot || y0 > f.top || d1 < 0 || d0 > f.depth) continue;
    const doCut = d0 < 0, whole = d0 >= 0 && d1 <= f.depth && x0 >= 0 && x1 <= f.len && y0 >= f.bot && y1 <= f.top;
    const segs: Seg[] = [], pos: Seg[] = [], neg: Seg[] = [];
    let minD = Infinity, maxD = -Infinity;
    for (let i = 0; i + 2 < m.indices.length; i += 3) {
      const t = [v[m.indices[i]!], v[m.indices[i + 1]!], v[m.indices[i + 2]!]];
      if (!t.every((p): p is P3 => !!p && Number.isFinite(p.x + p.y + p.d))) { warnings.add(`Invalid geometry skipped on ${m.elementId}`); continue; }
      const tri = t as P3[];
      if (doCut) {
        const hit: P3[] = [];
        for (let j = 0; j < 3; j++) {
          const p = tri[j]!, q = tri[(j + 1) % 3]!;
          if ((p.d < 0) !== (q.d < 0)) hit.push(p.d < 0 ? mix(p, q, p.d / (p.d - q.d)) : mix(q, p, q.d / (q.d - p.d)));
        }
        if (hit.length === 2) segs.push([hit[0]!, hit[1]!]);
      }
      let p = tri;
      if (!whole) for (const g of planes) { p = clip(p, g); if (p.length < 3) break; }
      if (p.length < 3) continue;
      const s = area(p);
      if (Math.abs(s) < 1e-9) continue;
      const ccw = s > 0 ? p : [...p].reverse(), into = s > 0 ? pos : neg;
      ccw.forEach((q, j) => { into.push([q, ccw[(j + 1) % ccw.length]!]); minD = Math.min(minD, q.d); maxD = Math.max(maxD, q.d); });
    }
    if (segs.length) {
      const key = `${m.elementId}|${m.part ?? ''}|${m.materialId}`;
      const c = cuts.get(key) ?? { src: m.elementId, mat: m.materialId, segs: [] };
      for (const s of segs) c.segs.push(s);
      cuts.set(key, c);
    }
    const pgs = [...oriented(chain(pos, true).loops), ...(whole ? [] : oriented(chain(neg, true).loops))];
    if (pgs.length) {
      const e = views.get(m.elementId) ?? { minD: Infinity, maxD: -Infinity, pgs: [] };
      e.minD = Math.min(e.minD, minD); e.maxD = Math.max(e.maxD, maxD);
      for (const pg of pgs) e.pgs.push(pg);
      views.set(m.elementId, e);
    }
  }
  const regions: Region[] = [];
  for (const key of [...cuts.keys()].sort()) {
    const c = cuts.get(key)!, { loops, open } = chain(c.segs, false);
    if (open) warnings.add(`Open cut contour on ${c.src} (mesh not watertight)`);
    for (const raw of evenOdd(loops)) for (const pg of windowed(raw, f)) regions.push({ pg, mat: c.mat, src: c.src });
  }
  return { byId, regions: merge(regions), views, warnings };
}

const levelLabel = (z: number): string => `${Math.abs(z) < 5e-4 ? '±' : z > 0 ? '+' : '-'}${Math.abs(z).toFixed(3)} FFL`;

function docBounds(list: DrawEntity[]): Box2 {
  const p: Vec2[] = [];
  for (const e of list) {
    if (e.type === 'line') p.push(e.a, e.b);
    else if (e.type === 'polyline') for (const q of e.points) p.push(q);
    else if (e.type === 'circle') p.push({ x: e.center.x - e.radius, y: e.center.y - e.radius }, { x: e.center.x + e.radius, y: e.center.y + e.radius });
    else if (e.type === 'text') {
      const w = e.content.length * e.height * 0.6, x = e.position.x - (e.anchor === 'left' ? 0 : e.anchor === 'center' ? w / 2 : w);
      p.push({ x, y: e.position.y }, { x: x + w, y: e.position.y + e.height });
    } else if (e.type === 'hatch') for (const g of e.polygons) for (const q of g.outer) p.push(q);
  }
  return p.length ? bounds2(p) : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
}

export function generateSection(def: SectionDef, meshes: MeshData[], model: BIMModel): DrawingDoc {
  const scale = Number.isFinite(def.scale) && def.scale > 0 ? def.scale : 100, k = scale / 1000;
  const out = emitter(`${def.id}`);
  const done = (): DrawingDoc => ({ id: `section:${def.id}`, name: def.name, kind: 'section', scale, entities: out.list, blocks: {}, layers: layers(), bounds: docBounds(out.list) });
  const f = frameOf(def);
  if (!f) { out.text({ x: 0, y: 0 }, 3.5 * k, 'WARNING: invalid section definition'); return done(); }
  const { byId, regions, views, warnings } = collect(f, meshes, model);
  const all: Vec2[] = [];

  const order = [...views.entries()].sort(([i, a], [j, b]) => b.minD - a.minD || b.maxD - a.maxD || (i < j ? -1 : i > j ? 1 : 0));
  for (const [id, view] of order) {
    const pgs = union(unique(view.pgs)).sort(byPos), thin = st('S-BEYOND', 0.18);
    for (const pg of pgs) {
      out.add({ type: 'hatch', polygons: [pg], pattern: 'solid', scale: 1, angle: 0, solidColor: PAPER, style: st('S-BEYOND', 0, 'continuous', PAPER), sourceId: id });
      for (const ring of [pg.outer, ...pg.holes]) out.poly(ring, thin, id);
      for (const p of pg.outer) all.push(p);
    }
    const kind = byId.get(id)?.kind;
    if ((kind === 'door' || kind === 'window') && pgs.length) {
      const b = bounds2(pgs.flatMap(p => p.outer)), c = mul2(add2(b.min, b.max), 0.5), s = 0.15 * Math.min(b.max.x - b.min.x, b.max.y - b.min.y);
      for (const o of [-s / 2, s / 2]) out.line({ x: c.x + o - s, y: c.y - s }, { x: c.x + o + s, y: c.y + s }, thin);
    }
  }

  for (const r of regions) {
    const mat = getMaterialDef(model, r.mat), src = r.src ? { sourceId: r.src } : {};
    out.add({ type: 'hatch', polygons: [r.pg], pattern: mat.hatch, scale: mat.hatchScale, angle: mat.hatchAngle, style: st('S-HATCH', 0.13, 'continuous', '#555555'), ...(mat.hatch.toLowerCase() === 'solid' ? { solidColor: mat.color } : {}), ...src });
    for (const ring of [r.pg.outer, ...r.pg.holes]) out.poly(ring, st('S-CUT', 0.5), r.src);
    for (const p of r.pg.outer) all.push(p);
  }

  const empty = all.length === 0;
  const ext = empty ? { min: { x: 0, y: 0 }, max: { x: f.len, y: 0 } } : bounds2(all);
  const left = Math.min(ext.min.x, 0) - 28 * k, right = Math.max(ext.max.x, f.len) + 6 * k;

  if (!empty) {
    const storeys = model.storeys.filter(s => Number.isFinite(s.elevation)).sort((a, b) => a.elevation - b.elevation || a.index - b.index);
    const shown = (z: number): boolean => z >= Math.max(ext.min.y - 0.3, f.bot) && z <= Math.min(ext.max.y + 0.3, f.top);
    for (const s of storeys) {
      const z = s.elevation, tip = { x: left + 3 * k, y: z };
      if (!shown(z)) continue;
      out.line({ x: left, y: z }, { x: right, y: z }, st('S-LEVEL', 0.18, 'dashed'));
      out.poly([tip, { x: tip.x + 1.5 * k, y: z + 2.6 * k }, { x: tip.x - 1.5 * k, y: z + 2.6 * k }], st('S-LEVEL', 0.25));
      out.text({ x: left + 6 * k, y: z + k }, 2.5 * k, levelLabel(z), 'left', 'S-LEVEL');
    }
    const ground = storeys.find(s => s.index === 0)?.elevation ?? 0;
    if (shown(ground)) out.line({ x: left, y: ground }, { x: right, y: ground }, st('S-ANNO', 0.7));
    const crossed = model.grids.flatMap(g => {
      const hit = segIntersect(def.a, def.b, g.start, g.end);
      return hit ? [{ label: g.label, x: dot2(sub2(hit.point, f.a), f.u) }] : [];
    }).sort((a, b) => a.x - b.x || a.label.localeCompare(b.label));
    for (const g of crossed) {
      const y = ext.max.y + 12 * k;
      out.line({ x: g.x, y: ext.min.y - 3 * k }, { x: g.x, y: y - 4 * k }, st('S-GRID', 0.18, 'dashdot'));
      out.circle({ x: g.x, y }, 4 * k, 'S-GRID');
      out.text({ x: g.x, y: y - 1.5 * k }, 3 * k, g.label, 'center', 'S-GRID');
    }
  }

  const title = `SECTION ${def.name}  1:${scale}`, mid = (ext.min.x + ext.max.x) / 2, ty = ext.min.y - 15 * k, half = title.length * 1.5 * k;
  out.text({ x: mid, y: ty }, 5 * k, title);
  out.line({ x: mid - half, y: ty - 2 * k }, { x: mid + half, y: ty - 2 * k }, st('S-ANNO', 0.35));
  if (empty) warnings.add('No geometry intersects this section');
  [...warnings].sort().forEach((w, i) => out.text({ x: mid, y: ty - (8 + 5 * i) * k }, 2.5 * k, `WARNING: ${w}`));
  return done();
}

export function createSectionMark(def: SectionDef): DrawEntity[] {
  const f = frameOf(def);
  if (!f) return [];
  const k = Number.isFinite(def.scale) && def.scale > 0 ? def.scale / 1000 : 0.1;
  const out = emitter(`${def.id}:mark`), thick = st('S-ANNO', 0.5);
  out.line(def.a, def.b, st('S-ANNO', 0.5, 'dashdot'));
  const [top, ...rest] = def.name.split('/'), bottom = rest.join('/');
  for (const [end, dir] of [[def.a, -1], [def.b, 1]] as const) {
    const c = add2(end, mul2(f.u, dir * 5 * k)), at = (along: number, look: number): Vec2 => add2(c, add2(mul2(f.u, along * k), mul2(f.n, look * k)));
    out.circle(c, 5 * k, 'S-ANNO');
    if (bottom) {
      out.line({ x: c.x - 5 * k, y: c.y }, { x: c.x + 5 * k, y: c.y }, st('S-ANNO', 0.18));
      out.text({ x: c.x, y: c.y + k }, 2.5 * k, top ?? '');
      out.text({ x: c.x, y: c.y - 3.5 * k }, 2.5 * k, bottom);
    } else out.text({ x: c.x, y: c.y - 1.75 * k }, 3.5 * k, def.name);
    out.line(at(0, 5), at(0, 9), thick);
    const head = [at(0, 12), at(-2, 9), at(2, 9)];
    out.poly(head, thick);
    out.add({ type: 'hatch', polygons: [{ outer: ensureCCW(head), holes: [] }], pattern: 'solid', scale: 1, angle: 0, solidColor: '#000000', style: thick });
  }
  return out.list;
}

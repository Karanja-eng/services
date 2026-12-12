import type { BIMElement, BIMModel, BeamElement, ColumnElement, Id, MaterialId, MeshData, Polygon, SlabElement, Vec2, Vec3, WallElement } from './bim-contract';
import { bulgePolyline, createSpatialIndex, projectOnPolyline } from './geom-core';
import { ensureCCW, ensureCW, polyArea, polygonBoolean, triangulate } from './geom-poly';

export type Extra = (el: BIMElement, m: BIMModel) => MeshData[] | null;
export interface BuildOptions { cache?: Map<string, MeshData[]>; warnings?: string[] }

type Tri = [Vec3, Vec3, Vec3];
interface Cut { pg: Polygon; z0: number; z1: number }
interface Job { fp: Polygon; z0: number; z1: number; cuts: Cut[]; mat: MaterialId; part: string }
interface Wall { el: WallElement; pts: Vec2[]; closed: boolean; len: number; z0: number; z1: number; lo: number; ro: number; finL: number; finR: number; reach: number; nodes: [Node | null, Node | null] }
interface End { w: Wall; e: 0 | 1; u: Vec2; ang: number }
interface Node { p: Vec2; ends: End[] }
interface Ctx { walls: Map<Id, Wall>; near(w: Wall): Wall[]; openings: Map<Id, Opening[]> }
type Opening = Extract<BIMElement, { kind: 'door' | 'window' }>;

const MIN = 1e-4;
const fin = (...v: number[]): boolean => v.every(Number.isFinite);
const finPts = (p: Vec2[]): boolean => p.every(q => fin(q.x, q.y));
const pos = (...v: number[]): boolean => v.every(n => Number.isFinite(n) && n > MIN);
const V = (x: number, y: number): Vec2 => ({ x, y });
const move = (p: Vec2, d: Vec2, k: number): Vec2 => V(p.x + d.x * k, p.y + d.y * k);
const left = (d: Vec2): Vec2 => V(-d.y, d.x);
const unit = (a: Vec2, b: Vec2): Vec2 => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return V((b.x - a.x) / l, (b.y - a.y) / l); };
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

function clean(pts: Vec2[], closed: boolean): Vec2[] {
  const out = pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]!) > MIN);
  if (closed && out.length > 1 && dist(out[0]!, out[out.length - 1]!) <= MIN) out.pop();
  return out;
}
const lengthOf = (p: Vec2[], closed: boolean): number => p.reduce((s, q, i) => i ? s + dist(p[i - 1]!, q) : s, closed ? dist(p[p.length - 1]!, p[0]!) : 0);

function side(p: Vec2[], d: number, closed: boolean): Vec2[] {
  const n = p.length, out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = closed || i > 0 ? left(unit(p[(i - 1 + n) % n]!, p[i]!)) : null;
    const b = closed || i < n - 1 ? left(unit(p[i]!, p[(i + 1) % n]!)) : null;
    const n1 = a ?? b!, n2 = b ?? a!, k = 1 + n1.x * n2.x + n1.y * n2.y;
    if (k < 0.2) out.push(move(p[i]!, n1, d), move(p[i]!, n2, d));
    else out.push(move(p[i]!, V(n1.x + n2.x, n1.y + n2.y), d / k));
  }
  return out;
}

const poly = (outer: Vec2[]): Polygon => ({ outer: ensureCCW(outer), holes: [] });
function ringBand(a: Vec2[], b: Vec2[]): Polygon {
  const [o, i] = Math.abs(polyArea(a)) >= Math.abs(polyArea(b)) ? [a, b] : [b, a];
  return { outer: ensureCCW(o), holes: [ensureCW(i)] };
}

function endPoint(w: Wall, e: 0 | 1, s: 1 | -1, depth: number): Vec2 {
  const faceOut = (q: End, os: 1 | -1): number => {
    const ps = q.e === 0 ? os : -os;
    const off = (ps > 0 ? q.w.lo : q.w.ro) + ps * depth;
    return q.e === 0 ? off : -off;
  };
  const node = w.nodes[e]!, me = node.ends.findIndex(q => q.w === w && q.e === e), q = node.ends[me]!;
  const os = (e === 0 ? s : -s) as 1 | -1, n = node.ends.length;
  const own = move(node.p, left(q.u), faceOut(q, os));
  const o = node.ends[(me + (os > 0 ? 1 : n - 1)) % n]!;
  const p2 = move(node.p, left(o.u), faceOut(o, -os as 1 | -1));
  const den = q.u.x * o.u.y - q.u.y * o.u.x;
  if (Math.abs(den) < 1e-3) return own;
  const t = ((p2.x - own.x) * o.u.y - (p2.y - own.y) * o.u.x) / den;
  const x = move(own, q.u, t);
  return dist(x, node.p) > 4 * (w.reach + o.w.reach) ? own : x;
}

function wallLine(w: Wall, s: 1 | -1, depth: number): Vec2[] {
  const pts = side(w.pts, (s > 0 ? w.lo : w.ro) + s * depth, w.closed);
  if (!w.closed) {
    if (w.nodes[0]) pts[0] = endPoint(w, 0, s, depth);
    if (w.nodes[1]) pts[pts.length - 1] = endPoint(w, 1, s, depth);
  }
  return pts;
}

function band(w: Wall, s: 1 | -1, d0: number, d1: number): Polygon {
  const a = wallLine(w, s, d0), b = wallLine(w, s, d1);
  return w.closed ? ringBand(a, b) : poly([...a, ...b.reverse()]);
}

function core(w: Wall): Polygon {
  const l = wallLine(w, 1, 0), r = wallLine(w, -1, 0);
  if (w.closed) return ringBand(l, r);
  const [n0, n1] = w.nodes;
  return poly(clean([...r, ...(n1 ? [n1.p] : []), ...l.reverse(), ...(n0 ? [n0.p] : [])], true));
}

function prepare(el: WallElement, elevation: number): Wall | null {
  const t = el.thickness;
  if (!pos(t, el.height) || !fin(el.baseOffset, elevation) || el.path.length < 2 || !finPts(el.path) || !(el.bulges ?? []).every(Number.isFinite)) return null;
  const pts = clean(bulgePolyline(el.path, el.bulges, el.closed), el.closed);
  if (pts.length < (el.closed ? 3 : 2)) return null;
  const lo = el.justification === 'left' ? 0 : el.justification === 'right' ? t : t / 2;
  const sum = (s: 'left' | 'right'): number => el.finishes.reduce((a, f) => f.side === s && pos(f.thickness) ? a + f.thickness : a, 0);
  const z0 = elevation + el.baseOffset, finL = sum('left'), finR = sum('right');
  return { el, pts, closed: el.closed, len: lengthOf(pts, el.closed), z0, z1: z0 + el.height, lo, ro: lo - t, finL, finR, reach: t + finL + finR, nodes: [null, null] };
}

function context(model: BIMModel): Ctx {
  const elev = new Map(model.storeys.map(s => [s.id, s.elevation]));
  const walls = new Map<Id, Wall>(), openings = new Map<Id, Opening[]>();
  const boxes = new Map<Id, ReturnType<typeof createSpatialIndex<Wall>>>();
  const ends = new Map<Id, ReturnType<typeof createSpatialIndex<Node>>>();
  const boxOf = (w: Wall) => {
    const m = 2 * w.reach + 0.01, xs = w.pts.map(p => p.x), ys = w.pts.map(p => p.y);
    return { min: V(xs.reduce((a, b) => Math.min(a, b)) - m, ys.reduce((a, b) => Math.min(a, b)) - m), max: V(xs.reduce((a, b) => Math.max(a, b)) + m, ys.reduce((a, b) => Math.max(a, b)) + m) };
  };
  const nodes: Node[] = [];
  for (const el of [...model.elements].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    if ((el.kind === 'door' || el.kind === 'window') && el.hostWallId) openings.set(el.hostWallId, [...(openings.get(el.hostWallId) ?? []), el]);
    if (el.kind !== 'wall') continue;
    const z = elev.get(el.storeyId), w = z === undefined ? null : prepare(el, z);
    if (!w) continue;
    walls.set(el.id, w);
    let ix = boxes.get(el.storeyId), nx = ends.get(el.storeyId);
    if (!ix || !nx) { boxes.set(el.storeyId, ix = createSpatialIndex<Wall>(4)); ends.set(el.storeyId, nx = createSpatialIndex<Node>(1)); }
    ix.insert(boxOf(w), w);
    if (w.closed) continue;
    for (const e of [0, 1] as const) {
      const n = w.pts.length, p = w.pts[e ? n - 1 : 0]!, u = unit(p, w.pts[e ? n - 2 : 1]!);
      const box = { min: V(p.x - 0.002, p.y - 0.002), max: V(p.x + 0.002, p.y + 0.002) };
      let node = nx.search(box).find(c => dist(c.p, p) <= 0.002 && c.ends.every(q => q.w.z0 < w.z1 && w.z0 < q.w.z1));
      if (!node) { node = { p, ends: [] }; nx.insert(box, node); nodes.push(node); }
      node.ends.push({ w, e, u, ang: Math.atan2(u.y, u.x) });
      w.nodes[e] = node;
    }
  }
  for (const n of nodes) {
    if (n.ends.length < 2) { const q = n.ends[0]!; q.w.nodes[q.e] = null; continue; }
    n.ends.sort((a, b) => a.ang - b.ang || (a.w.el.id < b.w.el.id ? -1 : 1));
  }
  return { walls, openings, near: w => (boxes.get(w.el.storeyId)?.search(boxOf(w)) ?? []).filter(o => o !== w).sort((a, b) => a.el.id < b.el.id ? -1 : 1) };
}

const butts = (a: Wall, b: Wall): boolean => !a.closed && ([[0, 1], [a.pts.length - 1, a.pts.length - 2]] as const).some(([i, j]) => {
  const p = a.pts[i]!, u = unit(p, a.pts[j]!), h = projectOnPolyline(p, b.pts, b.closed);
  const v = unit(b.pts[h.segIndex]!, b.pts[(h.segIndex + 1) % b.pts.length]!);
  return Math.abs(u.x * v.y - u.y * v.x) > 0.01 && h.dist <= b.el.thickness / 2 + 0.002 && (b.closed || (h.along > 0.002 && h.along < b.len - 0.002));
});
const mitred = (a: Wall, b: Wall): boolean => a.nodes.some((n, i) => n !== null && n.ends.some(q => {
  const me = n.ends.find(x => x.w === a && x.e === i)!;
  return q.w === b && me.u.x * q.u.x + me.u.y * q.u.y < 0.98;
}));
function outranks(a: Wall, b: Wall): boolean {
  const ab = butts(a, b), ba = butts(b, a);
  if (ab !== ba) return ba;
  return a.el.thickness !== b.el.thickness ? a.el.thickness > b.el.thickness : a.el.id < b.el.id;
}

function subPath(w: Wall, s0: number, s1: number): Vec2[] {
  const p = w.closed ? [...w.pts, w.pts[0]!] : w.pts, out: Vec2[] = [];
  for (let i = 1, acc = 0; i < p.length; i++) {
    const a = p[i - 1]!, b = p[i]!, l = dist(a, b);
    if (acc + l > s0 && acc < s1) {
      const u = unit(a, b);
      if (!out.length) out.push(move(a, u, Math.max(0, s0 - acc)));
      out.push(move(a, u, Math.min(l, s1 - acc)));
    }
    acc += l;
  }
  return clean(out, false);
}

function cutsOf(w: Wall, list: Opening[], elevation: number): Cut[] {
  const cuts: Cut[] = [];
  for (const o of list) {
    if (!pos(o.width, o.height) || !fin(o.distance, o.sillHeight)) continue;
    const a = o.distance - o.width / 2, b = o.distance + o.width / 2, L = w.len;
    const spans: [number, number][] = [[Math.max(0, a), Math.min(L, b)]];
    if (w.closed && o.width < L) { if (a < 0) spans.push([L + a, L]); if (b > L) spans.push([0, b - L]); }
    for (const [s0, s1] of spans) {
      if (s1 - s0 <= MIN) continue;
      const p = subPath(w, s0, s1);
      if (p.length < 2) continue;
      const pg = poly([...side(p, w.ro - w.finR - 0.01, false), ...side(p, w.lo + w.finL + 0.01, false).reverse()]);
      cuts.push({ pg, z0: elevation + o.sillHeight, z1: elevation + o.sillHeight + o.height });
    }
  }
  return cuts;
}

function wallJobs(ctx: Ctx, w: Wall, elevation: number): Job[] {
  const el = w.el, own = cutsOf(w, ctx.openings.get(el.id) ?? [], elevation);
  const near = ctx.near(w).filter(o => o.z0 < w.z1 && w.z0 < o.z1 && !mitred(w, o));
  const solid = (o: Wall): Cut => ({ pg: core(o), z0: o.z0, z1: o.z1 });
  const higher = near.filter(o => outranks(o, w)).map(solid);
  const jobs: Job[] = [{ fp: core(w), z0: w.z0, z1: w.z1, cuts: [...own, ...higher], mat: el.material, part: 'core' }];
  const allCores = near.map(solid);
  const higherFin: Cut[] = near.filter(o => outranks(o, w)).flatMap(o => ([[1, o.finL], [-1, o.finR]] as const)
    .filter(([, t]) => t > 0).map(([s, t]) => ({ pg: band(o, s, 0, t), z0: o.z0, z1: o.z1 })));
  const depth = { left: 0, right: 0 };
  for (const f of el.finishes) {
    if (!pos(f.thickness)) continue;
    const d = depth[f.side];
    depth[f.side] = d + f.thickness;
    jobs.push({ fp: band(w, f.side === 'left' ? 1 : -1, d, d + f.thickness), z0: w.z0, z1: w.z1, cuts: [...own, ...allCores, ...higherFin], mat: f.material, part: `finish-${f.side}` });
  }
  return jobs;
}

const bbox = (pg: Polygon): [number, number, number, number] => pg.outer.reduce<[number, number, number, number]>(
  (b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x), Math.max(b[3], p.y)], [Infinity, Infinity, -Infinity, -Infinity]);
function subtract(base: Polygon[], cuts: Polygon[]): Polygon[] {
  return cuts.reduce((acc, c) => {
    const k = bbox(c);
    const hit = acc.some(a => { const b = bbox(a); return b[0] < k[2] && k[0] < b[2] && b[1] < k[3] && k[1] < b[3]; });
    return hit ? polygonBoolean(acc, [c], 'difference') : acc;
  }, base);
}

function stack(job: Job): Tri[] {
  const zs = [job.z0, job.z1];
  for (const c of job.cuts) for (const z of [c.z0, c.z1]) if (z > job.z0 + MIN && z < job.z1 - MIN) zs.push(z);
  zs.sort((a, b) => a - b);
  const layers: { z0: number; z1: number; key: string; sec: Polygon[] }[] = [];
  for (let i = 1; i < zs.length; i++) {
    const z0 = zs[i - 1]!, z1 = zs[i]!;
    if (z1 - z0 <= MIN) continue;
    const mid = (z0 + z1) / 2, act = job.cuts.filter(c => c.z0 < mid && c.z1 > mid), key = act.map(c => job.cuts.indexOf(c)).join();
    const last = layers[layers.length - 1];
    if (last && last.key === key) last.z1 = z1;
    else layers.push({ z0, z1, key, sec: subtract([job.fp], act.map(c => c.pg)).filter(p => Math.abs(polyArea(p.outer)) > 1e-7) });
  }
  const tris: Tri[] = [];
  const cap = (pgs: Polygon[], z: number, up: boolean): void => {
    for (const pg of pgs) {
      const { vertices: v, indices: ix } = triangulate(pg);
      for (let i = 0; i + 2 < ix.length; i += 3) {
        const a = v[ix[i]!]!, b = v[ix[i + 1]!]!, c = v[ix[i + 2]!]!;
        const ccw = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
        const [q, r] = ccw === up ? [b, c] : [c, b];
        tris.push([{ ...a, z }, { ...q, z }, { ...r, z }]);
      }
    }
  };
  layers.forEach((l, i) => {
    const below = layers[i - 1], above = layers[i + 1];
    cap(below ? subtract(l.sec, below.sec) : l.sec, l.z0, false);
    cap(above ? subtract(l.sec, above.sec) : l.sec, l.z1, true);
    for (const pg of l.sec) for (const ring of [ensureCCW(pg.outer), ...pg.holes.map(h => ensureCW(h))])
      ring.forEach((a, j) => {
        const b = ring[(j + 1) % ring.length]!;
        const a0 = { ...a, z: l.z0 }, b0 = { ...b, z: l.z0 }, b1 = { ...b, z: l.z1 }, a1 = { ...a, z: l.z1 };
        tris.push([a0, b0, b1], [a0, b1, a1]);
      });
  });
  return tris;
}

function heal(tris: Tri[]): Tri[] {
  const verts: Vec3[] = [], grid = new Map<string, number[]>();
  const id = (p: Vec3): number => {
    const c = [Math.floor(p.x * 1e4), Math.floor(p.y * 1e4), Math.floor(p.z * 1e4)] as const;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++)
      for (const n of grid.get(`${c[0] + i},${c[1] + j},${c[2] + k}`) ?? []) {
        const v = verts[n]!;
        if (Math.abs(v.x - p.x) < 3e-5 && Math.abs(v.y - p.y) < 3e-5 && Math.abs(v.z - p.z) < 3e-5) return n;
      }
    const key = c.join(), n = verts.push(p) - 1;
    grid.set(key, [...(grid.get(key) ?? []), n]);
    return n;
  };
  const todo = tris.map(t => t.map(id) as [number, number, number]);
  const xs = verts.map((_, i) => i).sort((a, b) => verts[a]!.x - verts[b]!.x || a - b);
  const onEdge = (i: number, j: number): number => {
    const a = verts[i]!, b = verts[j]!, d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const l2 = d.x * d.x + d.y * d.y + d.z * d.z, max = Math.max(a.x, b.x) + 5e-5;
    let lo = 0, hi = xs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (verts[xs[m]!]!.x < Math.min(a.x, b.x) - 5e-5) lo = m + 1; else hi = m; }
    for (; lo < xs.length && verts[xs[lo]!]!.x <= max; lo++) {
      const n = xs[lo]!, p = verts[n]!;
      if (n === i || n === j) continue;
      const t = ((p.x - a.x) * d.x + (p.y - a.y) * d.y + (p.z - a.z) * d.z) / l2;
      if (t > 0 && t < 1 && Math.hypot(a.x + d.x * t - p.x, a.y + d.y * t - p.y, a.z + d.z * t - p.z) < 5e-5) return n;
    }
    return -1;
  };
  const out: Tri[] = [];
  while (todo.length) {
    const [a, b, c] = todo.pop()!;
    if (a === b || b === c || a === c) continue;
    let split = false;
    for (const [i, j, k] of [[a, b, c], [b, c, a], [c, a, b]] as const) {
      const p = onEdge(i, j);
      if (p >= 0) { todo.push([i, p, k], [p, j, k]); split = true; break; }
    }
    if (!split) out.push([verts[a]!, verts[b]!, verts[c]!]);
  }
  return out;
}

function toMesh(tris: Tri[], elementId: Id, materialId: MaterialId, part: string): MeshData | null {
  if (!tris.length) return null;
  const n = tris.length * 3, positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2), indices = new Uint32Array(n);
  tris.forEach(([a, b, c], t) => {
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const h = Math.hypot(nx, ny);
    [a, b, c].forEach((p, k) => {
      const i = t * 3 + k;
      positions.set([p.x, p.y, p.z], i * 3);
      normals.set([nx, ny, nz], i * 3);
      uvs.set(Math.abs(nz) > 0.707 ? [p.x, p.y] : [(p.y * nx - p.x * ny) / h, p.z], i * 2);
      indices[i] = i;
    });
  });
  return { positions, normals, uvs, indices, elementId, materialId, part };
}

function columnProfile(c: ColumnElement): Vec2[] | null {
  const w = c.width / 2, d = c.depth / 2, tw = c.webThickness, tf = c.flangeThickness;
  if (c.shape === 'circle') return pos(c.width) ? Array.from({ length: 24 }, (_, i) => V(w * Math.cos(i * Math.PI / 12), w * Math.sin(i * Math.PI / 12))) : null;
  if (!pos(c.width, c.depth)) return null;
  if (c.shape === 'rect') return [V(-w, -d), V(w, -d), V(w, d), V(-w, d)];
  if (!pos(tw, tf, c.width - tw, c.depth - tf)) return null;
  return c.shape === 'L'
    ? [V(-w, -d), V(w, -d), V(w, -d + tf), V(-w + tw, -d + tf), V(-w + tw, d), V(-w, d)]
    : [V(-tw / 2, -d), V(tw / 2, -d), V(tw / 2, d - tf), V(w, d - tf), V(w, d), V(-w, d), V(-w, d - tf), V(-tw / 2, d - tf)];
}

function columnTris(c: ColumnElement, elevation: number): Tri[] {
  const pr = columnProfile(c), z = elevation + c.baseOffset;
  if (!pr || !pos(c.height) || !fin(z, c.rotation, c.position.x, c.position.y)) return [];
  const cs = Math.cos(c.rotation), sn = Math.sin(c.rotation);
  const outer = pr.map(p => V(c.position.x + p.x * cs - p.y * sn, c.position.y + p.x * sn + p.y * cs));
  return stack({ fp: poly(outer), z0: z, z1: z + c.height, cuts: [], mat: c.material, part: 'core' });
}

function beamTris(b: BeamElement, elevation: number): Tri[] {
  const D = b.depth, len = dist(b.start, b.end), top = elevation + b.topZ, tf = b.flangeThickness;
  if (!fin(top, b.start.x, b.start.y, b.end.x, b.end.y) || !pos(len, D)) return [];
  const w = (b.profile === 'rect' ? b.width : b.flangeWidth) / 2, tw = b.webThickness / 2;
  if (!pos(w) || (b.profile !== 'rect' && !pos(tw, tf, w - tw, D - (b.profile === 'I' ? 2 : 1) * tf))) return [];
  const pr = b.profile === 'rect' ? [V(-w, -D), V(w, -D), V(w, 0), V(-w, 0)]
    : b.profile === 'T' ? [V(-tw, -D), V(tw, -D), V(tw, -tf), V(w, -tf), V(w, 0), V(-w, 0), V(-w, -tf), V(-tw, -tf)]
      : [V(-w, -D), V(w, -D), V(w, tf - D), V(tw, tf - D), V(tw, -tf), V(w, -tf), V(w, 0), V(-w, 0), V(-w, -tf), V(-tw, -tf), V(-tw, tf - D), V(-w, tf - D)];
  const d = unit(b.start, b.end), n = left(d);
  const map = (p: Vec3): Vec3 => ({ x: b.start.x + d.x * p.z + n.x * p.x, y: b.start.y + d.y * p.z + n.y * p.x, z: top + p.y });
  return stack({ fp: poly(pr), z0: 0, z1: len, cuts: [], mat: b.material, part: 'core' }).map(t => t.map(map) as Tri);
}

function slabTris(s: SlabElement, elevation: number): Tri[] {
  const z = elevation + s.topZ, outer = clean(s.boundary, true);
  if (!pos(s.thickness) || !fin(z) || outer.length < 3 || !finPts(outer) || Math.abs(polyArea(outer)) <= 1e-7) return [];
  const holes = s.holes.map(h => clean(h, true)).filter(h => h.length >= 3 && finPts(h));
  return subtract([poly(outer)], holes.map(poly)).flatMap(fp => stack({ fp, z0: z - s.thickness, z1: z, cuts: [], mat: s.material, part: 'core' }));
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join()}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`).join()}}`;
  return typeof v === 'number' ? String(v) : JSON.stringify(v) ?? 'null';
}
function fnv(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
export function elementHash(el: BIMElement): string { return fnv(stable(el)); }

function build(el: BIMElement, model: BIMModel, ctx: () => Ctx, opts: BuildOptions): MeshData[] {
  if (el.kind !== 'wall' && el.kind !== 'column' && el.kind !== 'beam' && el.kind !== 'slab') return [];
  try {
    const elevation = model.storeys.find(s => s.id === el.storeyId)?.elevation;
    if (elevation === undefined || !fin(elevation)) { opts.warnings?.push(`${el.id}: missing or invalid storey`); return []; }
    let jobs: Job[] = [];
    if (el.kind === 'wall') { const c = ctx(), w = c.walls.get(el.id); if (w) jobs = wallJobs(c, w, elevation); }
    const key = `${elementHash(el)}:${elevation}:${fnv(stable(jobs))}`;
    const hit = opts.cache?.get(key);
    if (hit) return hit;
    const parts: [Tri[], MaterialId, string][] = el.kind === 'wall' ? jobs.map(j => [stack(j), j.mat, j.part])
      : [[el.kind === 'column' ? columnTris(el, elevation) : el.kind === 'beam' ? beamTris(el, elevation) : slabTris(el, elevation), el.material, 'core']];
    const out = parts.map(([t, mat, part]) => toMesh(heal(t), el.id, mat, part)).filter((m): m is MeshData => m !== null);
    if (!out.length) opts.warnings?.push(`${el.id}: no solid produced (zero-size or invalid input)`);
    opts.cache?.set(key, out);
    return out;
  } catch (e) {
    opts.warnings?.push(`${el.id}: ${e instanceof Error ? e.message : String(e)}`);
    return [];
  }
}

const lazy = (model: BIMModel): (() => Ctx) => { let c: Ctx | undefined; return () => c ??= context(model); };

export function buildElementMeshes(el: BIMElement, model: BIMModel): MeshData[] {
  return build(el, model, lazy(model), {});
}

export function buildModelMeshes(model: BIMModel, extra: Extra[] = [], opts: BuildOptions = {}): MeshData[] {
  const ctx = lazy(model), out: MeshData[] = [];
  for (const el of model.elements) {
    if (el.kind === 'wall' || el.kind === 'column' || el.kind === 'beam' || el.kind === 'slab') { for (const m of build(el, model, ctx, opts)) out.push(m); continue; }
    let handled = false;
    for (const f of extra) {
      try {
        const r = f(el, model);
        if (r?.length) { for (const m of r) out.push(m); handled = true; break; }
      } catch (e) { opts.warnings?.push(`${el.id}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    if (!handled && el.kind === 'proxy' && el.footprint.length >= 3 && finPts(el.footprint) && pos(el.height)) {
      try {
        const z0 = (model.storeys.find(s => s.id === el.storeyId)?.elevation ?? 0) + (Number.isFinite(el.baseZ) ? el.baseZ : 0);
        const tris = stack({ fp: poly(ensureCCW(el.footprint)), z0, z1: z0 + el.height, cuts: [], mat: el.material || 'generic', part: 'body' });
        const mesh = toMesh(heal(tris), el.id, el.material || 'generic', 'body');
        if (mesh) out.push(mesh);
      } catch (e) { opts.warnings?.push(`${el.id}: ${e instanceof Error ? e.message : String(e)}`); }
    }
  }
  return out;
}

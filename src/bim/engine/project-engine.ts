import type { BIMElement, BIMModel, BIMStoreAPI, Box2, Command, Discipline, DxfDocument, GridLine, Id, Polygon, SourceFile, Storey, UnresolvedItem, Vec2, Vec3, WallElement } from './bim-contract';
import { angleOf, bounds2, boxInflate, createSpatialIndex, dist2, dist3, lineIntersect, normAngle, sub2 } from './geom-core';
import type { SpatialIndex } from './geom-core';
import { clipSegmentToPolygon, ensureCCW, ensureCW, offsetPolygon, pointInPolygon, polyArea, polygonBoolean, strokePolyline } from './geom-poly';
import { Commands, emptyModel } from './bim-store';
import { classifyFile, importDxfToModel } from './import-dxf';

type Pl = SourceFile['placement'];
type Method = 'none' | 'reference' | 'same' | 'auto' | 'manual';
export interface Clash { a: Id; b: Id; kind: 'hard' | 'clearance'; volume: number }
export interface FileReport { id: Id; name: string; discipline: Discipline; override: boolean; visible: boolean; placement: Pl; elements: number; method: Method; score: number; needsManual: boolean; rms: number }
export interface ProjectReport { files: FileReport[]; alignment: { quality: number; needsManual: Id[] }; duplicates: { kept: Id; dropped: Id }[]; clashes: Clash[]; unresolved: UnresolvedItem[] }
export interface ProjectEngine {
  addFile(f: { name: string; doc: DxfDocument }): Id; removeFile(id: Id): boolean; setVisibility(id: Id, v: boolean): void; setDiscipline(id: Id, d: Discipline): void;
  setPlacement(id: Id, p: Partial<Pl>): void; autoAlign(id: Id): { accepted: boolean; score: number }; alignByPoints(id: Id, pairs: { from: Vec2; to: Vec2 }[]): { ok: boolean; rms: number };
  rebuild(): void; getReport(): ProjectReport; detectClashes(): Clash[]; dispose(): void;
}
interface Feat { pts: Vec2[]; ang: { a: number; w: number }[] }
interface Rec { id: Id; name: string; doc: DxfDocument; det: Discipline; ov: Discipline | null; pl: Pl; vis: boolean; frag: BIMModel; method: Method; score: number; fail: boolean; rms: number; feat?: Feat }
interface Sol { rot: number; off: Vec2; score: number; inl: number }
interface Part { id: Id; g: 'S' | 'A' | 'M'; pg?: Polygon; a?: Vec3; b?: Vec3; z0: number; z1: number; r: number; ar: number; box: Box2; off: Map<number, Polygon[]> }

const TIN = 0.05, ACC = 0.6, CLR = 0.025, ED = 0.01, HP = Math.PI / 2;
const F = (...n: number[]) => n.every(Number.isFinite);
const nk = (s: string) => s.trim().toLowerCase();
const nr = (p: Vec2, q: Vec2) => dist2(p, q) < ED;
const rng = (s: number) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h | 0; };
const samp = <T>(a: T[], n: number): T[] => { if (a.length <= n) return a; const k = a.length / n, o: T[] = []; for (let i = 0; i < n; i++) o.push(a[Math.floor(i * k)]); return o; };
const tf = (pl: Pl) => { const c = Math.cos(pl.rotation) * pl.scale, s = Math.sin(pl.rotation) * pl.scale; return (p: Vec2): Vec2 => ({ x: c * p.x - s * p.y + pl.offset.x, y: s * p.x + c * p.y + pl.offset.y }); };
const app = (s: { rot: number; off: Vec2 }, p: Vec2): Vec2 => { const c = Math.cos(s.rot), n = Math.sin(s.rot); return { x: c * p.x - n * p.y + s.off.x, y: n * p.x + c * p.y + s.off.y }; };
const mkIdx = (pts: Vec2[]) => { const ix = createSpatialIndex<number>(1); pts.forEach((p, i) => ix.insert({ min: { x: p.x - 1e-6, y: p.y - 1e-6 }, max: { x: p.x + 1e-6, y: p.y + 1e-6 } }, i)); return ix; };
const nn = (ix: SpatialIndex<number>, pts: Vec2[], p: Vec2, t: number) => { let b = -1, bd = t; for (const i of ix.search({ min: { x: p.x - t, y: p.y - t }, max: { x: p.x + t, y: p.y + t } })) { const d = dist2(pts[i], p); if (d <= bd) { bd = d; b = i; } } return b; };
const hits = (ix: SpatialIndex<number>, R: Vec2[], P: Vec2[], s: { rot: number; off: Vec2 }, tol: number) => { let k = 0; for (const p of P) if (nn(ix, R, app(s, p), tol) >= 0) k++; return k; };
const area = (g: Polygon) => Math.abs(polyArea(g.outer)) - g.holes.reduce((s, h) => s + Math.abs(polyArea(h)), 0);
const bArea = (b: Box2) => (b.max.x - b.min.x) * (b.max.y - b.min.y);
const bInter = (a: Box2, b: Box2) => { const w = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x), h = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y); return w < 0 || h < 0 ? 0 : w * h; };
const boxIoU = (a: Box2, b: Box2) => { const i = bInter(a, b), u = bArea(a) + bArea(b) - i; return u > 1e-12 ? i / u : 0; };
const tbox = (b: Box2, f: (p: Vec2) => Vec2): Box2 => bounds2([b.min, { x: b.max.x, y: b.min.y }, b.max, { x: b.min.x, y: b.max.y }].map(f));

function fit(pr: { from: Vec2; to: Vec2 }[], sc: boolean): { rotation: number; scale: number; offset: Vec2; rms: number } | null {
  const n = pr.length; if (n < 2) return null;
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (const p of pr) { ax += p.from.x; ay += p.from.y; bx += p.to.x; by += p.to.y; }
  ax /= n; ay /= n; bx /= n; by /= n;
  let S = 0, C = 0, A = 0;
  for (const p of pr) { const ux = p.from.x - ax, uy = p.from.y - ay, vx = p.to.x - bx, vy = p.to.y - by; S += ux * vx + uy * vy; C += ux * vy - uy * vx; A += ux * ux + uy * uy; }
  if (!(A > 1e-12)) return null;
  const rotation = Math.atan2(C, S), scale = sc ? Math.hypot(S, C) / A : 1;
  if (!(scale > 0) || !F(rotation, scale)) return null;
  const c = Math.cos(rotation) * scale, s = Math.sin(rotation) * scale, offset = { x: bx - (c * ax - s * ay), y: by - (s * ax + c * ay) };
  let e = 0; for (const p of pr) { const q = { x: c * p.from.x - s * p.from.y + offset.x, y: s * p.from.x + c * p.from.y + offset.y }; e += (q.x - p.to.x) ** 2 + (q.y - p.to.y) ** 2; }
  return { rotation, scale, offset, rms: Math.sqrt(e / n) };
}

function features(m: BIMModel): Feat {
  const seen = new Set<string>(), pts: Vec2[] = [], ang: { a: number; w: number }[] = [];
  const add = (p: Vec2) => { if (!F(p.x, p.y)) return; const k = `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`; if (!seen.has(k)) { seen.add(k); pts.push({ x: p.x, y: p.y }); } };
  const seg = (a: Vec2, b: Vec2) => { const l = dist2(a, b); if (F(l) && l > 1e-6) ang.push({ a: angleOf(sub2(b, a)), w: l }); };
  for (const e of m.elements) {
    if (e.kind === 'wall') { e.path.forEach(add); const n = e.path.length; for (let i = 0; i < (e.closed ? n : n - 1); i++) seg(e.path[i], e.path[(i + 1) % n]); }
    else if (e.kind === 'column') add(e.position);
    else if (e.kind === 'beam') seg(e.start, e.end);
  }
  const gs = m.grids.slice(0, 80);
  gs.forEach((g, i) => { seg(g.start, g.end); for (let j = i + 1; j < gs.length; j++) { const h = gs[j], x = lineIntersect(g.start, sub2(g.end, g.start), h.start, sub2(h.end, h.start)); if (x) add(x.point); } });
  return { pts, ang };
}

function domAngle(a: { a: number; w: number }[]): number | null {
  if (!a.length) return null;
  const m = (x: number) => ((x % HP) + HP) % HP, deg = Math.PI / 180, h = new Array<number>(90).fill(0);
  for (const s of a) h[Math.min(89, Math.floor(m(s.a) / deg))] += s.w;
  let b = 0; for (let i = 1; i < 90; i++) if (h[i] > h[b]) b = i;
  const c = (b + 0.5) * deg; let sx = 0, sy = 0;
  for (const s of a) { const d = ((m(s.a) - c + HP / 2) % HP + HP) % HP - HP / 2; if (Math.abs(d) < 4 * deg) { sx += s.w * Math.cos(4 * m(s.a)); sy += s.w * Math.sin(4 * m(s.a)); } }
  return sx === 0 && sy === 0 ? c : m(Math.atan2(sy, sx) / 4);
}

function solve(P: Vec2[], R: Vec2[], aP: number | null, aR: number | null, seed: number): Sol | null {
  if (!P.length || !R.length) return null;
  const ix = mkIdx(R), Ps = samp(P, 300), Rs = samp(R, 300), rg = rng(seed), base = (aR ?? 0) - (aP ?? 0);
  let best: Sol = { rot: 0, off: { x: 0, y: 0 }, score: -1, inl: -1 };
  for (let k = 0; k < 4; k++) {
    const rot = normAngle(base + k * HP), c = Math.cos(rot), n = Math.sin(rot), Pr = Ps.map(p => ({ x: c * p.x - n * p.y, y: n * p.x + c * p.y }));
    const all = Pr.length * Rs.length <= 2500, N = all ? Pr.length * Rs.length : 2500;
    for (let m = 0; m < N; m++) {
      const i = all ? Math.floor(m / Rs.length) : Math.floor(rg() * Pr.length), j = all ? m % Rs.length : Math.floor(rg() * Rs.length);
      const off = { x: Rs[j].x - Pr[i].x, y: Rs[j].y - Pr[i].y };
      let inl = 0; for (const q of Pr) if (nn(ix, R, { x: q.x + off.x, y: q.y + off.y }, TIN) >= 0) inl++;
      if (inl > best.inl || (inl === best.inl && Math.hypot(off.x, off.y) < Math.hypot(best.off.x, best.off.y))) best = { rot, off, score: inl / Pr.length, inl };
    }
  }
  const Pf = samp(P, 1000); let cur = { rot: best.rot, off: best.off }, sc = hits(ix, R, Pf, cur, TIN) / Pf.length;
  for (let it = 0; it < 3; it++) {
    const pr: { from: Vec2; to: Vec2 }[] = [];
    for (const p of Pf) { const j = nn(ix, R, app(cur, p), 0.25); if (j >= 0) pr.push({ from: p, to: R[j] }); }
    const f = fit(pr, false); if (!f) break;
    const nx = { rot: f.rotation, off: f.offset }, s2 = hits(ix, R, Pf, nx, TIN) / Pf.length;
    if (s2 < sc - 1e-9) break; cur = nx; sc = s2;
  }
  return { rot: cur.rot, off: cur.off, score: sc, inl: Math.round(sc * Pf.length) };
}

function place(el: BIMElement, pl: Pl, id: Id, st: Id, idm: Map<Id, Id>, fid: Id): BIMElement {
  const f = tf(pl), s = pl.scale, P = (v: Vec2) => f(v), Ps = (a: Vec2[]) => a.map(f), a = (x: number) => normAngle(x + pl.rotation);
  const c = { id, storeyId: st, props: { ...el.props }, source: el.source?.handle !== undefined ? { fileId: fid, handle: el.source.handle } : { fileId: fid } };
  const P3 = (v: Vec3): Vec3 => ({ ...f(v), z: v.z * s });
  switch (el.kind) {
    case 'wall': return { ...el, ...c, path: Ps(el.path), thickness: el.thickness * s, height: el.height * s, baseOffset: el.baseOffset * s, finishes: el.finishes.map(x => ({ ...x, thickness: x.thickness * s })) };
    case 'column': return { ...el, ...c, position: P(el.position), width: el.width * s, depth: el.depth * s, webThickness: el.webThickness * s, flangeThickness: el.flangeThickness * s, height: el.height * s, baseOffset: el.baseOffset * s, rotation: a(el.rotation) };
    case 'beam': return { ...el, ...c, start: P(el.start), end: P(el.end), width: el.width * s, depth: el.depth * s, flangeWidth: el.flangeWidth * s, flangeThickness: el.flangeThickness * s, webThickness: el.webThickness * s, topZ: el.topZ * s };
    case 'slab': return { ...el, ...c, boundary: Ps(el.boundary), holes: el.holes.map(Ps), thickness: el.thickness * s, topZ: el.topZ * s, spanDirection: a(el.spanDirection) };
    case 'roof': return { ...el, ...c, boundary: Ps(el.boundary), ridgeAngle: a(el.ridgeAngle), overhang: el.overhang * s, thickness: el.thickness * s, baseZ: el.baseZ * s };
    case 'door': case 'window': return { ...el, ...c, hostWallId: el.hostWallId ? idm.get(el.hostWallId) ?? null : null, position: P(el.position), rotation: a(el.rotation), distance: el.distance * s, width: el.width * s, height: el.height * s, sillHeight: el.sillHeight * s, frameWidth: el.frameWidth * s, frameDepth: el.frameDepth * s };
    case 'stair': return { ...el, ...c, origin: P(el.origin), direction: a(el.direction), width: el.width * s, riserHeight: el.riserHeight * s, treadDepth: el.treadDepth * s, landingDepth: el.landingDepth * s, waist: el.waist * s, baseZ: el.baseZ * s };
    case 'furniture': return { ...el, ...c, position: P(el.position), z: el.z * s, rotation: a(el.rotation), width: el.width * s, depth: el.depth * s, height: el.height * s };
    case 'space': return { ...el, ...c, boundary: Ps(el.boundary), holes: el.holes.map(Ps), area: el.area * s * s };
    case 'mep_segment': return { ...el, ...c, path: el.path.map(P3), section: el.section.shape === 'round' ? { shape: 'round', diameter: el.section.diameter * s } : { shape: 'rect', width: el.section.width * s, height: el.section.height * s } };
    case 'mep_fixture': return { ...el, ...c, position: P3(el.position), rotation: a(el.rotation) };
    default: return el;
  }
}

function fp(e: BIMElement): Box2 {
  const pb = (p: Vec2[], d: number) => boxInflate(bounds2(p.length ? p : [{ x: 0, y: 0 }]), d);
  switch (e.kind) {
    case 'wall': return pb(e.path, e.thickness / 2 + ED);
    case 'column': return pb([e.position], Math.hypot(e.width, e.depth) / 2 + ED);
    case 'beam': return pb([e.start, e.end], e.width / 2 + ED);
    case 'slab': case 'roof': case 'space': return pb(e.boundary, ED);
    case 'door': case 'window': return pb([e.position], Math.max(e.width, e.frameDepth) / 2 + ED);
    case 'stair': return pb([e.origin], Math.max(e.width, e.risers * e.treadDepth) + ED);
    case 'furniture': return pb([e.position], Math.hypot(e.width, e.depth) / 2 + ED);
    case 'mep_segment': return pb(e.path.map(p => ({ x: p.x, y: p.y })), (e.section.shape === 'round' ? e.section.diameter : Math.max(e.section.width, e.section.height)) / 2 + ED);
    case 'mep_fixture': return pb([{ x: e.position.x, y: e.position.y }], 0.2);
    default: return { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
  }
}

function dup(a: BIMElement, b: BIMElement): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'wall': { const q = b as WallElement, p = a.path, r = q.path; if (p.length < 2 || r.length < 2) return false; const e = p.length - 1, f = r.length - 1; return (nr(p[0], r[0]) && nr(p[e], r[f])) || (nr(p[0], r[f]) && nr(p[e], r[0])); }
    case 'beam': { const q = b as typeof a; return (nr(a.start, q.start) && nr(a.end, q.end)) || (nr(a.start, q.end) && nr(a.end, q.start)); }
    case 'column': case 'furniture': { const q = b as typeof a; return nr(a.position, q.position) && boxIoU(fp(a), fp(b)) > 0.9; }
    case 'door': case 'window': { const q = b as typeof a; return nr(a.position, q.position) && a.familyId === q.familyId; }
    case 'slab': case 'roof': case 'space': {
      if (boxIoU(fp(a), fp(b)) <= 0.9) return false;
      const q = b as typeof a, I = polygonBoolean([{ outer: ensureCCW(a.boundary), holes: [] }], [{ outer: ensureCCW(q.boundary), holes: [] }], 'intersection').reduce((s, g) => s + area(g), 0);
      const A = Math.abs(polyArea(a.boundary)), B = Math.abs(polyArea(q.boundary)), U = A + B - I; return U > 1e-9 && I / U > 0.9;
    }
    case 'stair': { const q = b as typeof a; return nr(a.origin, q.origin) && Math.abs(a.direction - q.direction) < 0.01; }
    case 'mep_segment': { const q = b as typeof a, p = a.path, r = q.path; if (p.length < 2 || r.length < 2) return false; const e = p.length - 1, f = r.length - 1, d = (u: Vec3, v: Vec3) => dist3(u, v) < ED; return (d(p[0], r[0]) && d(p[e], r[f])) || (d(p[0], r[f]) && d(p[e], r[0])); }
    case 'mep_fixture': { const q = b as typeof a; return nr(a.position, q.position) && Math.abs(a.position.z - q.position.z) < ED && a.fixtureType === q.fixtureType; }
    default: return false;
  }
}

function dedupe(els: BIMElement[]): { kept: BIMElement[]; dups: { kept: Id; dropped: Id }[] } {
  const alive: boolean[] = els.map(() => false), ixs = new Map<string, SpatialIndex<number>>(), dups: { kept: Id; dropped: Id }[] = [];
  els.forEach((e, i) => {
    const k = `${e.discipline}|${e.kind}`; let ix = ixs.get(k); if (!ix) { ix = createSpatialIndex<number>(2); ixs.set(k, ix); }
    const fb = fp(e); let hit = -1;
    for (const j of ix.search(fb)) if (alive[j] && dup(els[j], e)) { hit = j; break; }
    if (hit < 0) { ix.insert(fb, i); alive[i] = true; return; }
    if (e.confidence > els[hit].confidence) { alive[hit] = false; ix.remove(hit); ix.insert(fb, i); alive[i] = true; dups.push({ kept: e.id, dropped: els[hit].id }); }
    else dups.push({ kept: els[hit].id, dropped: e.id });
  });
  return { kept: els.filter((_, i) => alive[i]), dups };
}

const rectPg = (c: Vec2, w: number, d: number, rot: number): Polygon => {
  const co = Math.cos(rot), si = Math.sin(rot), hw = w / 2, hd = d / 2, k: [number, number][] = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  return { outer: k.map(([x, y]) => ({ x: c.x + x * co - y * si, y: c.y + x * si + y * co })), holes: [] };
};

function buildParts(m: BIMModel): Part[] {
  const ev = new Map(m.storeys.map(s => [s.id, s.elevation] as [Id, number])), ps: Part[] = [];
  const pr = (id: Id, g: Part['g'], pg: Polygon, z0: number, z1: number) => {
    if (pg.outer.length < 3 || !(z1 > z0) || !F(z0, z1) || pg.outer.some(p => !F(p.x, p.y))) return;
    ps.push({ id, g, pg: { outer: ensureCCW(pg.outer), holes: pg.holes.map(ensureCW) }, z0, z1, r: 0, ar: 0, box: boxInflate(bounds2(pg.outer), CLR + 1e-3), off: new Map() });
  };
  for (const e of m.elements) {
    if (e.hidden) continue; const z = ev.get(e.storeyId) ?? 0;
    if (e.kind === 'mep_segment') {
      const sc = e.section, r = (sc.shape === 'round' ? sc.diameter : Math.max(sc.width, sc.height)) / 2, ar = sc.shape === 'round' ? Math.PI * r * r : sc.width * sc.height;
      for (let i = 0; i + 1 < e.path.length; i++) {
        const a = { x: e.path[i].x, y: e.path[i].y, z: z + e.path[i].z }, b = { x: e.path[i + 1].x, y: e.path[i + 1].y, z: z + e.path[i + 1].z };
        if (F(a.x, a.y, a.z, b.x, b.y, b.z, r, ar)) ps.push({ id: e.id, g: 'M', a, b, z0: 0, z1: 0, r, ar, box: boxInflate(bounds2([a, b]), r + CLR + 1e-3), off: new Map() });
      }
      continue;
    }
    const g = e.discipline === 'structural' ? 'S' : e.discipline === 'architectural' ? 'A' : null; if (!g) continue;
    if (e.kind === 'wall') { if (e.path.length >= 2 && e.thickness > 0) for (const q of strokePolyline(e.path, e.thickness, e.closed, 'flat', 'miter')) pr(e.id, g, q, z + e.baseOffset, z + e.baseOffset + e.height); }
    else if (e.kind === 'column') {
      const pg = e.shape === 'circle' ? { outer: Array.from({ length: 16 }, (_, i) => ({ x: e.position.x + Math.cos(i * Math.PI / 8) * e.width / 2, y: e.position.y + Math.sin(i * Math.PI / 8) * e.width / 2 })), holes: [] } : rectPg(e.position, e.width, e.depth, e.rotation);
      pr(e.id, g, pg, z + e.baseOffset, z + e.baseOffset + e.height);
    } else if (e.kind === 'beam') { const L = dist2(e.start, e.end); if (L > 1e-6) pr(e.id, g, rectPg({ x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2 }, L, e.width, angleOf(sub2(e.end, e.start))), z + e.topZ - e.depth, z + e.topZ); }
    else if (e.kind === 'slab') pr(e.id, g, { outer: e.boundary, holes: e.holes }, z + e.topZ - e.thickness, z + e.topZ);
    else if (e.kind === 'roof') pr(e.id, g, { outer: e.boundary, holes: [] }, z + e.baseZ, z + e.baseZ + e.thickness);
  }
  return ps;
}

const grow = (p: Part, g: number): Polygon[] => { if (g <= 0 || !p.pg) return p.pg ? [p.pg] : []; let o = p.off.get(g); if (!o) { o = offsetPolygon(p.pg, g, 'miter', 2); p.off.set(g, o); } return o; };
const pp = (a: Part, b: Part, g: number): number => {
  const zo = Math.min(a.z1 + g, b.z1) - Math.max(a.z0 - g, b.z0); if (zo <= 0 || !b.pg) return 0;
  return polygonBoolean(grow(a, g), [b.pg], 'intersection').reduce((s, q) => s + area(q), 0) * zo;
};
function sp(s: Part, p: Part, g: number): number {
  const a = s.a, b = s.b; if (!a || !b) return 0;
  const zlo = p.z0 - g, zhi = p.z1 + g, dx = b.x - a.x, dy = b.y - a.y, dd = dx * dx + dy * dy; let L = 0;
  for (const q of grow(p, g)) {
    const pcs: [Vec2, Vec2][] = dd < 1e-12 ? (pointInPolygon(a, q) !== 'out' ? [[a, a]] : []) : clipSegmentToPolygon(a, b, q);
    for (const [u, v] of pcs) {
      const tu = dd < 1e-12 ? 0 : ((u.x - a.x) * dx + (u.y - a.y) * dy) / dd, tv = dd < 1e-12 ? 1 : ((v.x - a.x) * dx + (v.y - a.y) * dy) / dd;
      const zu = a.z + (b.z - a.z) * tu, zv = a.z + (b.z - a.z) * tv, dz = zv - zu; let s0 = 0, s1 = 1;
      if (Math.abs(dz) < 1e-12) { if (zu < zlo || zu > zhi) continue; }
      else { const t1 = (zlo - zu) / dz, t2 = (zhi - zu) / dz; s0 = Math.max(0, Math.min(t1, t2)); s1 = Math.min(1, Math.max(t1, t2)); if (s1 <= s0) continue; }
      L += Math.hypot(Math.hypot(v.x - u.x, v.y - u.y), dz) * (s1 - s0);
    }
  }
  return L;
}

export function createProjectEngine(store: BIMStoreAPI): ProjectEngine {
  const recs = new Map<Id, Rec>(), gone = new Set<Id>(); let seq = 0, dups: { kept: Id; dropped: Id }[] = [];
  const idPl = (): Pl => ({ offset: { x: 0, y: 0 }, rotation: 0, scale: 1, elevation: 0 });

  function elevDelta(r: Rec, refs: Rec[]): number {
    const ws = [...store.getModel().storeys.map(s => ({ n: nk(s.name), e: s.elevation })), ...refs.flatMap(o => o.frag.storeys.map(s => ({ n: nk(s.name), e: s.elevation * o.pl.scale + o.pl.elevation })))];
    for (const s of r.frag.storeys) { const w = ws.find(x => x.n !== '' && x.n === nk(s.name)); if (w) return Math.round((w.e - s.elevation) * 1000) / 1000; }
    return 0;
  }
  const feat = (r: Rec): Feat => (r.feat ??= features(r.frag));

  function align(r: Rec): { accepted: boolean; score: number } {
    const refs = [...recs.values()].filter(o => o !== r && o.vis && !o.fail && o.method !== 'none'), ft = feat(r), el = elevDelta(r, refs);
    const done = (rot: number, off: Vec2, score: number, method: Method, fail: boolean) => { r.pl = { offset: off, rotation: rot, scale: 1, elevation: el }; r.method = method; r.score = score; r.fail = fail; r.rms = 0; return { accepted: !fail, score }; };
    if (!refs.length) return done(0, { x: 0, y: 0 }, 1, 'reference', false);
    if (!ft.pts.length) return done(0, { x: 0, y: 0 }, 0, 'auto', true);
    const R: Vec2[] = [], angR: { a: number; w: number }[] = [];
    for (const o of refs) { const f = tf(o.pl), of = feat(o); for (const p of of.pts) R.push(f(p)); for (const x of of.ang) angR.push({ a: x.a + o.pl.rotation, w: x.w }); }
    if (!R.length) return done(0, { x: 0, y: 0 }, 0, 'auto', true);
    const Pf = samp(ft.pts, 1000), ix = mkIdx(R), s0 = hits(ix, R, Pf, { rot: 0, off: { x: 0, y: 0 } }, TIN) / Pf.length, need = Math.min(3, Pf.length);
    const bp = boxInflate(bounds2(ft.pts), 0.01), br = boxInflate(bounds2(R), 0.01);
    if (bInter(bp, br) / Math.min(bArea(bp), bArea(br)) > 0.5 && s0 >= ACC && Math.round(s0 * Pf.length) >= need) return done(0, { x: 0, y: 0 }, s0, 'same', false);
    const sol = solve(ft.pts, R, domAngle(ft.ang), domAngle(angR), hash(r.id));
    if (sol && sol.score >= ACC && sol.inl >= need) return done(sol.rot, sol.off, sol.score, 'auto', false);
    return done(0, { x: 0, y: 0 }, sol ? Math.max(0, sol.score) : 0, 'auto', true);
  }

  function mapSt(r: Rec, sts: Storey[], nw: Storey[]): Map<Id, Id> {
    const mp = new Map<Id, Id>(), loc = r.frag.storeys.length ? r.frag.storeys : [{ id: '__0', name: 'Ground Floor', index: 0, elevation: 0, height: 3 }];
    for (const s of loc) {
      const e = s.elevation * r.pl.scale + r.pl.elevation; let t = sts.find(x => nk(s.name) !== '' && nk(x.name) === nk(s.name)) ?? sts.find(x => Math.abs(x.elevation - e) <= 0.15);
      if (!t) { t = { id: `st:${r.id}:${s.id}`, name: s.name || 'Level', index: sts.length, elevation: e, height: s.height * r.pl.scale }; sts.push(t); nw.push(t); }
      mp.set(s.id, t.id);
    }
    return mp;
  }

  function rebuild(): void {
    const m = store.getModel(), ids = new Set<Id>([...recs.keys(), ...gone]), sts = m.storeys.map(s => ({ ...s })), nw: Storey[] = [];
    const vis: BIMElement[] = [], hid: BIMElement[] = [], sf: SourceFile[] = [], un: UnresolvedItem[] = [], gr: GridLine[] = m.grids.filter(g => !ids.has(g.id.split(':')[0]));
    const old = m.elements.filter(e => e.source && ids.has(e.source.fileId)).map(e => e.id);
    for (const r of recs.values()) {
      const pl = r.pl, f = tf(pl), mp = mapSt(r, sts, nw), first = [...mp.values()][0] ?? '', idm = new Map<Id, Id>();
      r.frag.elements.forEach((e, i) => idm.set(e.id, `${r.id}:${i + 1}`));
      r.frag.elements.forEach((e, i) => {
        const p = place(e, pl, `${r.id}:${i + 1}`, mp.get(e.storeyId) ?? first, idm, r.id), d = r.ov ?? (p.discipline !== 'unknown' ? p.discipline : r.det);
        (r.vis ? vis : hid).push({ ...p, discipline: d, ...(r.vis ? {} : { hidden: true }) } as BIMElement);
      });
      sf.push({ id: r.id, name: r.name, discipline: r.ov ?? r.det, sourceUnits: r.doc.units, placement: { ...pl, offset: { ...pl.offset } }, visible: r.vis });
      if (!r.vis) continue;
      r.frag.grids.forEach((g, i) => {
        const ng: GridLine = { ...g, id: `${r.id}:g${i + 1}`, start: f(g.start), end: f(g.end) };
        if (!gr.some(x => x.axis === ng.axis && ((nr(x.start, ng.start) && nr(x.end, ng.end)) || (nr(x.start, ng.end) && nr(x.end, ng.start))))) gr.push(ng);
      });
      r.frag.unresolved.forEach((u, i) => un.push({ ...u, id: `${r.id}:u${i + 1}`, sourceFileId: r.id, bounds: tbox(u.bounds, f) }));
    }
    const dd = dedupe(vis); dups = dd.dups;
    const cmds: Command[] = nw.map(s => Commands.addStorey(s)), all = [...dd.kept, ...hid];
    if (old.length) cmds.push(Commands.removeElements(old));
    if (all.length) cmds.push(Commands.addElements(all));
    cmds.push(Commands.setSourceFiles([...m.sourceFiles.filter(s => !ids.has(s.id)), ...sf]), Commands.setGrids(gr), Commands.setUnresolved([...m.unresolved.filter(u => !ids.has(u.sourceFileId)), ...un]));
    store.transaction('Rebuild project', tx => { for (const c of cmds) tx.execute(c); });
    gone.clear();
  }

  function detectClashes(): Clash[] {
    const parts = buildParts(store.getModel()), ix = createSpatialIndex<number>(2), res = new Map<string, Clash>();
    parts.forEach((p, i) => ix.insert(p.box, i));
    parts.forEach((p, i) => {
      for (const j of ix.search(p.box)) {
        const q = parts[j]; if (j <= i || p.g === q.g || p.id === q.id) continue;
        let kind: Clash['kind'] | null = null, vol = 0;
        if (p.pg && q.pg) {
          const v = pp(p, q, 0);
          if (v > 1e-6) { kind = 'hard'; vol = v; } else if (pp(p, q, 1e-4) <= 1e-9 && pp(p, q, CLR) > 1e-9) kind = 'clearance';
        } else {
          const s = p.pg ? q : p, pr = p.pg ? p : q, v = sp(s, pr, s.r) * s.ar;
          if (v > 1e-6) { kind = 'hard'; vol = v; } else if (sp(s, pr, s.r + CLR) > 1e-6) kind = 'clearance';
        }
        if (!kind) continue;
        const a = p.id < q.id ? p.id : q.id, b = p.id < q.id ? q.id : p.id, k = `${a}|${b}`, ex = res.get(k);
        if (!ex) res.set(k, { a, b, kind, volume: vol });
        else if (kind === 'hard') { ex.volume = ex.kind === 'hard' ? ex.volume + vol : vol; ex.kind = 'hard'; }
      }
    });
    return [...res.keys()].sort().map(k => res.get(k) as Clash);
  }

  const mut = (id: Id, fn: (r: Rec) => void): void => { const r = recs.get(id); if (!r) return; fn(r); rebuild(); };
  return {
    addFile(f) {
      const id = `f${++seq}`; let det: Discipline = 'unknown'; let frag: BIMModel;
      try { det = classifyFile(f.doc).discipline; } catch { det = 'unknown'; }
      try { frag = importDxfToModel([{ fileId: id, name: f.name, doc: f.doc }]).model; } catch { frag = emptyModel(); }
      const r: Rec = { id, name: f.name, doc: f.doc, det, ov: null, pl: idPl(), vis: true, frag, method: 'none', score: 0, fail: false, rms: 0 };
      recs.set(id, r); align(r); rebuild(); return id;
    },
    removeFile(id) { if (!recs.delete(id)) return false; gone.add(id); rebuild(); return true; },
    setVisibility(id, v) { mut(id, r => { r.vis = v; }); },
    setDiscipline(id, d) { mut(id, r => { r.ov = d; }); },
    setPlacement(id, p) {
      mut(id, r => {
        const o = p.offset && F(p.offset.x, p.offset.y) ? { ...p.offset } : r.pl.offset;
        r.pl = { offset: o, rotation: p.rotation !== undefined && F(p.rotation) ? p.rotation : r.pl.rotation, scale: p.scale !== undefined && F(p.scale) && p.scale > 0 ? p.scale : r.pl.scale, elevation: p.elevation !== undefined && F(p.elevation) ? p.elevation : r.pl.elevation };
        r.method = 'manual'; r.fail = false; r.score = 1;
      });
    },
    autoAlign(id) { const r = recs.get(id); if (!r) return { accepted: false, score: 0 }; const x = align(r); rebuild(); return x; },
    alignByPoints(id, pairs) {
      const r = recs.get(id), f = fit(pairs.filter(p => F(p.from.x, p.from.y, p.to.x, p.to.y)), true);
      if (!r || !f) return { ok: false, rms: 0 };
      r.pl = { offset: f.offset, rotation: f.rotation, scale: f.scale, elevation: r.pl.elevation }; r.method = 'manual'; r.fail = false; r.score = 1; r.rms = f.rms; rebuild();
      return { ok: true, rms: f.rms };
    },
    rebuild,
    detectClashes,
    getReport() {
      const m = store.getModel(), cnt = new Map<Id, number>();
      for (const e of m.elements) if (e.source) cnt.set(e.source.fileId, (cnt.get(e.source.fileId) ?? 0) + 1);
      const files = [...recs.values()].map(r => ({ id: r.id, name: r.name, discipline: r.ov ?? r.det, override: r.ov !== null, visible: r.vis, placement: { ...r.pl, offset: { ...r.pl.offset } }, elements: cnt.get(r.id) ?? 0, method: r.method, score: r.score, needsManual: r.fail, rms: r.rms }));
      return { files, alignment: { quality: files.length ? files.reduce((s, f) => s + f.score, 0) / files.length : 1, needsManual: files.filter(f => f.needsManual).map(f => f.id) }, duplicates: dups.map(d => ({ ...d })), clashes: detectClashes(), unresolved: m.unresolved.filter(u => recs.has(u.sourceFileId)) };
    },
    dispose() { recs.clear(); gone.clear(); dups = []; },
  };
}

import type { Vec2, Box2, DrawEntity, DrawStyle, DrawingDoc, BIMModel, BIMElement, SectionDef, ElevationDef, MaterialId, Polygon } from './bim-contract';
import { add2, sub2, mul2, len2, norm2, perp2, rot2, dist2, polylineLength, pointAtDistance, boxOverlaps, createSpatialIndex } from './geom-core';
import { polygonCentroid, pointInPolygon } from './geom-poly';

export type E = DrawEntity;
export type Anchor = 'left' | 'center' | 'right';
export type Arrow = 'closed' | 'open' | 'dot' | 'none';
export interface AnnCtx { scale?: number; style?: DrawStyle; idPrefix?: string }
export interface Bld { id: () => string; s: DrawStyle; k: number }
export interface MatLine { name: string; thicknessMm?: number }
export interface NoteOpts { heightMm?: number; width?: number; align?: Anchor; rotation?: number }

export const fin = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
export const finP = (p: Vec2 | undefined | null): p is Vec2 => !!p && fin(p.x) && fin(p.y);
export const posv = (v: number | undefined, d: number): number => (fin(v) && v > 0 ? v : d);
export const sc = (v?: number, d = 100): number => posv(v, d);
export const mm = (v: number, k: number): number => (v / 1000) * k;
export function hash(s: string): string { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
export function bld(o: AnnCtx | undefined, seed: unknown): Bld {
  let n = 0; const p = o?.idPrefix ?? 'an' + hash(JSON.stringify(seed) ?? '');
  return { id: () => `${p}-${n++}`, s: o?.style ?? { layer: 'A-ANNO' }, k: sc(o?.scale) };
}
export function signedArea(p: Vec2[]): number { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q.x * r.y - r.x * q.y; } return a / 2; }
export const ccw = (p: Vec2[]): Vec2[] => (signedArea(p) < 0 ? [...p].reverse() : p);
export const eLine = (b: Bld, a: Vec2, c: Vec2): E => ({ id: b.id(), style: b.s, type: 'line', a, b: c });
export const ePoly = (b: Bld, points: Vec2[], closed: boolean, bulges?: number[]): E =>
  bulges ? { id: b.id(), style: b.s, type: 'polyline', points, closed, bulges } : { id: b.id(), style: b.s, type: 'polyline', points, closed };
export const eCirc = (b: Bld, center: Vec2, radius: number): E => ({ id: b.id(), style: b.s, type: 'circle', center, radius });
export const eText = (b: Bld, position: Vec2, height: number, content: string, anchor: Anchor = 'left', rotation = 0, width?: number): E =>
  width !== undefined ? { id: b.id(), style: b.s, type: 'text', position, height, rotation, content, anchor, width } : { id: b.id(), style: b.s, type: 'text', position, height, rotation, content, anchor };
export const eSolid = (b: Bld, outer: Vec2[]): E => ({ id: b.id(), style: b.s, type: 'hatch', polygons: [{ outer: ccw(outer), holes: [] }], pattern: 'SOLID', scale: 1, angle: 0, solidColor: b.s.color ?? '#000000' });

export function wrapText(text: string, height: number, width?: number): string[] {
  const max = fin(width) && width > 0 && fin(height) && height > 0 ? Math.max(1, Math.floor(width / (0.6 * height) + 1e-9)) : Infinity;
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let cur = '';
    for (let w of para.split(/\s+/).filter(Boolean)) {
      while (w.length > max) { if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, max)); w = w.slice(max); }
      if (!w) continue;
      if (!cur) cur = w; else if (cur.length + 1 + w.length <= max) cur += ' ' + w; else { out.push(cur); cur = w; }
    }
    out.push(cur);
  }
  return out;
}
export const textWidth = (s: string, h: number): number => s.length * 0.6 * h;

export function textNote(p: Vec2, text: string, opts: NoteOpts = {}, o?: AnnCtx): E[] {
  if (!finP(p)) return [];
  const b = bld(o, ['tn', p, text]), h = mm(posv(opts.heightMm, 2.5), b.k);
  const w = fin(opts.width) && opts.width > 0 ? mm(opts.width, b.k) : undefined, r = fin(opts.rotation) ? opts.rotation : 0;
  return wrapText(text, h, w).map((ln, i) => eText(b, add2(p, rot2({ x: 0, y: -i * 1.6 * h }, r)), h, ln, opts.align ?? 'left', r, w));
}

export function leader(points: Vec2[], text = '', arrow: Arrow = 'closed', o?: AnnCtx): E[] {
  const pts = points.filter(finP); if (pts.length < 2) return [];
  const b = bld(o, ['ld', pts, text]); const out: E[] = [{ id: b.id(), style: b.s, type: 'leader', points: pts, arrow }];
  if (text) {
    const p = pts[pts.length - 1], q = pts[pts.length - 2], dx = p.x >= q.x ? 1 : -1, h = mm(2.5, b.k);
    out.push(...textNote({ x: p.x + dx * mm(1.5, b.k), y: p.y - h / 2 }, text, { align: dx > 0 ? 'left' : 'right' }, { scale: b.k, style: b.s, idPrefix: b.id() }));
  }
  return out;
}

export const matText = (m: MatLine): string => `${fin(m.thicknessMm) && m.thicknessMm > 0 ? `${Math.round(m.thicknessMm)}mm ` : ''}${m.name.toUpperCase()}`;
export function calloutBox(lp: Vec2, lines: string[], k: number, dx: number): Box2 {
  const h = mm(2.5, k), w = mm(4, k) + Math.max(0, ...lines.map((l) => textWidth(l, h)));
  return { min: { x: dx > 0 ? lp.x : lp.x - w, y: lp.y - h / 2 - (lines.length - 1) * 1.6 * h }, max: { x: dx > 0 ? lp.x + w : lp.x, y: lp.y + h / 2 } };
}
export function materialCallout(point: Vec2, labelPoint: Vec2, materials: MatLine[], o?: AnnCtx): E[] {
  if (!finP(point) || !finP(labelPoint) || !materials.length) return [];
  const b = bld(o, ['mc', point, labelPoint, materials]), h = mm(2.5, b.k), dx = labelPoint.x >= point.x ? 1 : -1;
  const sh = { x: labelPoint.x + dx * mm(3, b.k), y: labelPoint.y };
  const out: E[] = [{ id: b.id(), style: b.s, type: 'leader', points: [point, labelPoint, sh], arrow: 'dot' }];
  materials.forEach((m, i) => out.push(eText(b, { x: sh.x + dx * mm(1, b.k), y: labelPoint.y - h / 2 - i * 1.6 * h }, h, matText(m), dx > 0 ? 'left' : 'right')));
  return out;
}

const thickMm = (el: BIMElement | undefined): number | undefined => (el && (el.kind === 'wall' || el.kind === 'slab' || el.kind === 'roof') ? el.thickness * 1000 : undefined);
const interior = (pg: Polygon): Vec2 => { const o = pg.outer; return o.length >= 3 ? mul2(add2(add2(o[0], o[1]), o[2]), 1 / 3) : o[0]; };
export function autoMaterialCallouts(section: DrawingDoc, model: BIMModel, o?: AnnCtx): E[] {
  const k = sc(o?.scale ?? section.scale), byId = new Map(model.elements.map((e) => [e.id, e] as const)), pat = new Map<string, MaterialId>();
  for (const id of Object.keys(model.materials).sort()) { const d = model.materials[id]; if (d?.hatch && !pat.has(d.hatch.toUpperCase())) pat.set(d.hatch.toUpperCase(), id); }
  const found = new Map<MaterialId, { pt: Vec2; area: number; th?: number }>();
  for (const e of section.entities) {
    if (e.type !== 'hatch') continue;
    const el = e.sourceId ? byId.get(e.sourceId) : undefined, mat = el?.material ?? pat.get(e.pattern.toUpperCase());
    if (!mat) continue;
    for (const pg of e.polygons) {
      const pts = pg.outer.filter(finP); if (pts.length < 3) continue;
      const a = Math.abs(signedArea(pts)), cur = found.get(mat);
      if (cur && a <= cur.area) continue;
      let c = polygonCentroid(pg); if (!finP(c) || pointInPolygon(c, pg) !== 'in') c = interior(pg);
      found.set(mat, { pt: c, area: a, th: thickMm(el) ?? cur?.th });
    }
  }
  const idx = createSpatialIndex<Box2>(mm(20, k)), out: E[] = [];
  [...found.entries()].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).forEach(([mat, f], i) => {
    const lines: MatLine[] = [{ name: model.materials[mat]?.name ?? mat, thicknessMm: f.th }], txt = lines.map(matText);
    let lp = f.pt, box = calloutBox(lp, txt, k, 1);
    search: for (let r = 1; r <= 6; r++) for (let j = 0; j < 8; j++) {
      const ang = Math.PI / 4 + (j * Math.PI) / 4, dir = { x: Math.cos(ang), y: Math.sin(ang) };
      lp = add2(f.pt, mul2(dir, mm(12 * r, k))); box = calloutBox(lp, txt, k, dir.x >= 0 ? 1 : -1);
      if (!idx.search(box).some((bx) => boxOverlaps(bx, box))) break search;
    }
    idx.insert(box, box);
    out.push(...materialCallout(f.pt, lp, lines, { scale: k, style: o?.style ?? { layer: 'A-ANNO-MATL' }, idPrefix: `${o?.idPrefix ?? 'mc-' + section.id}-${i}` }));
  });
  return out;
}

export function sectionMark(def: SectionDef, o?: AnnCtx): E[] {
  const a = def.a, bp = def.b; if (!finP(a) || !finP(bp) || dist2(a, bp) < 1e-9) return [];
  const b = bld(o, ['sm', def.id]), d = norm2(sub2(bp, a)), n = mul2(perp2(d), def.lookSide === -1 ? -1 : 1), r = mm(5, b.k), h = mm(3, b.k);
  const out: E[] = [{ id: b.id(), style: { ...b.s, linetype: 'phantom' }, type: 'line', a, b: bp }];
  for (const [p, s] of [[a, -1], [bp, 1]] as const) {
    const c = add2(p, mul2(d, s * r));
    out.push(eCirc(b, c, r), eText(b, { x: c.x, y: c.y - h / 2 }, h, def.name, 'center'),
      eSolid(b, [p, add2(p, mul2(d, -s * 2 * r)), add2(add2(p, mul2(d, -s * r)), mul2(n, 1.5 * r))]));
  }
  return out;
}

function resolveElevDir(dir: ElevationDef['direction']): Vec2 | null {
  if (typeof dir === 'number') return fin(dir) ? { x: Math.cos(dir), y: Math.sin(dir) } : null;
  if (dir === 'N') return { x: 0, y: 1 };
  if (dir === 'S') return { x: 0, y: -1 };
  if (dir === 'E') return { x: 1, y: 0 };
  if (dir === 'W') return { x: -1, y: 0 };
  if (dir && typeof dir === 'object' && finP(dir) && len2(dir) > 1e-12) return norm2(dir);
  return null;
}

export function elevationMarker(def: ElevationDef, o?: AnnCtx): E[] {
  const d = resolveElevDir(def.direction);
  if (!d) return [];
  const c = finP(def.origin) ? def.origin : def.bounds && finP(def.bounds.min) && finP(def.bounds.max) ? mul2(add2(def.bounds.min, def.bounds.max), 0.5) : { x: 0, y: 0 };
  const b = bld(o, ['em', def.id]), r = mm(5, b.k), h = mm(3, b.k), n = perp2(d);
  return [eCirc(b, c, r), eSolid(b, [add2(c, mul2(n, r)), add2(c, mul2(d, 1.8 * r)), add2(c, mul2(n, -r))]), eText(b, { x: c.x, y: c.y - h / 2 }, h, def.name, 'center')];
}

export function levelMarker(z: number, label: string, x = 0, o?: AnnCtx): E[] {
  if (!fin(z) || !fin(x)) return [];
  const b = bld(o, ['lv', z, label, x]), s = mm(3, b.k), h = mm(2.5, b.k), L = mm(15, b.k);
  return [eSolid(b, [{ x, y: z }, { x: x + s * 0.6, y: z + s }, { x: x - s * 0.6, y: z + s }]), eLine(b, { x: x - s, y: z }, { x: x + L, y: z }),
    eText(b, { x: x + s, y: z + mm(1, b.k) }, h, `${label} ${z >= 0 ? '+' : ''}${z.toFixed(3)}`)];
}

export function northArrow(p: Vec2, size = 20, o?: AnnCtx): E[] {
  if (!finP(p)) return [];
  const b = bld(o, ['na', p, size]), R = mm(posv(size, 20) / 2, b.k), top = { x: p.x, y: p.y + R }, mid = { x: p.x, y: p.y - R * 0.35 };
  return [eCirc(b, p, R), eSolid(b, [top, { x: p.x - R * 0.4, y: p.y - R * 0.7 }, mid]), ePoly(b, [top, { x: p.x + R * 0.4, y: p.y - R * 0.7 }, mid], true), eText(b, { x: p.x, y: p.y + R * 1.15 }, R * 0.5, 'N', 'center')];
}

export function scaleBar(p: Vec2, scale: number, lengthM: number, o?: AnnCtx): E[] {
  if (!finP(p) || !fin(lengthM) || lengthM <= 0) return [];
  const b = bld({ ...o, scale }, ['sb', p, scale, lengthM]), n = 5, seg = lengthM / n, hh = mm(2, b.k), th = mm(2.5, b.k), out: E[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = p.x + i * seg, q = [{ x: x0, y: p.y }, { x: x0 + seg, y: p.y }, { x: x0 + seg, y: p.y + hh }, { x: x0, y: p.y + hh }];
    out.push(ePoly(b, q, true)); if (i % 2 === 0) out.push(eSolid(b, q));
  }
  for (const v of [0, lengthM / 2, lengthM]) out.push(eText(b, { x: p.x + v, y: p.y + hh + mm(1, b.k) }, th, `${+v.toFixed(2)}`, 'center'));
  out.push(eText(b, { x: p.x, y: p.y - th - mm(1.5, b.k) }, th, `SCALE 1:${b.k} (m)`));
  return out;
}

export function revisionCloud(polyline: Vec2[], arcLenMm = 10, o?: AnnCtx): E[] {
  const pts = polyline.filter(finP); if (pts.length < 3) return [];
  const b = bld(o, ['rc', pts, arcLenMm]), arc = mm(posv(arcLenMm, 10), b.k), L = polylineLength(pts, true);
  if (!(L > 0) || !fin(L)) return [];
  const n = Math.max(3, Math.min(10000, Math.round(L / arc))), bg = signedArea(pts) >= 0 ? 0.5 : -0.5;
  const sp = Array.from({ length: n }, (_, i) => pointAtDistance(pts, (i * L) / n, true).point);
  return [ePoly(b, sp, true, sp.map(() => bg))];
}

export function breakPath(points: Vec2[], closed: boolean, o?: AnnCtx, spacingMm = 40): E[] {
  const pts = points.filter(finP); if (pts.length < 2) return [];
  const b = bld(o, ['bk', pts, closed]), L = polylineLength(pts, closed), w = mm(2, b.k), amp = mm(3, b.k);
  if (!(L > 0) || !fin(L)) return [];
  const n = L < 4 * w ? 0 : Math.max(1, Math.floor(L / mm(Math.max(spacingMm, 10), b.k)));
  const at = (d: number): Vec2 => pointAtDistance(pts, d, closed).point, ev: { d: number; p: Vec2 }[] = [], zig: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const d = ((i + 0.5) * L) / n, nm = perp2(pointAtDistance(pts, d, closed).tangent);
    zig.push([d - w, d + w]);
    ev.push({ d: d - w, p: at(d - w) }, { d: d - w / 2, p: add2(at(d - w / 2), mul2(nm, amp)) }, { d: d + w / 2, p: add2(at(d + w / 2), mul2(nm, -amp)) }, { d: d + w, p: at(d + w) });
  }
  let cum = 0;
  for (let j = 0; j < pts.length; j++) {
    if (j > 0) cum += dist2(pts[j - 1], pts[j]);
    if (!zig.some(([s, e]) => cum > s && cum < e)) ev.push({ d: cum, p: pts[j] });
  }
  ev.sort((x, y) => x.d - y.d);
  return [ePoly(b, ev.map((e) => e.p), closed)];
}
export const breakLine = (a: Vec2, c: Vec2, o?: AnnCtx): E[] => breakPath([a, c], false, o, Infinity);

export function gridBubble(label: string, p: Vec2, dir: Vec2, o?: AnnCtx): E[] {
  if (!finP(p)) return [];
  const b = bld(o, ['gb', label, p]), d = finP(dir) && len2(dir) > 1e-12 ? norm2(dir) : { x: 0, y: -1 }, r = mm(4, b.k), h = mm(3.5, b.k), c = add2(p, mul2(d, r));
  return [eCirc(b, c, r), eText(b, { x: c.x, y: c.y - h / 2 }, h, label, 'center')];
}

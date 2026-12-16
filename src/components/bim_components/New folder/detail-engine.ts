import type { Vec2, Box2, Polygon, DrawingDoc, DetailDef, TabState, DrawLayer, DrawStyle } from './bim-contract';
import { bounds2, boxUnion, boxOverlaps, eq2, len2, add2, mul2, tessellateArc, bulgePolyline, tessellateEllipse, tessellateSpline } from './geom-core';
import { clipSegmentToPolygon, polygonBoolean, pointInPolygon } from './geom-poly';
import { type E, sc, mm, fin, finP, bld, eLine, eCirc, eText, breakPath, textWidth } from './annotations';

export function regionRing(def: DetailDef, tolPaperMm = 0.2): Vec2[] {
  const c = def.center; if (!finP(c)) return [];
  if (def.shape === 'rect') {
    const rad = def.radius ?? 0;
    const s = finP(def.size) ? def.size : { x: 2 * rad, y: 2 * rad }, hx = Math.abs(s.x) / 2, hy = Math.abs(s.y) / 2;
    if (!(hx > 0 && hy > 0) || !fin(hx) || !fin(hy)) return [];
    return [{ x: c.x - hx, y: c.y - hy }, { x: c.x + hx, y: c.y - hy }, { x: c.x + hx, y: c.y + hy }, { x: c.x - hx, y: c.y + hy }];
  }
  const r = def.radius; if (r === undefined || !fin(r) || r <= 0) return [];
  const tol = Math.min(r * 0.25, mm(tolPaperMm, sc(def.scale))), m = Math.min(512, Math.max(24, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - tol / r))))), n = m + (m % 2);
  return Array.from({ length: n }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / n), y: c.y + r * Math.sin((2 * Math.PI * i) / n) }));
}

const bx = (p: Vec2[]): Box2 | null => { const q = p.filter(finP); return q.length ? bounds2(q) : null; };
const sq = (c: Vec2, r: number): Box2 | null => (finP(c) && fin(r) ? { min: { x: c.x - r, y: c.y - r }, max: { x: c.x + r, y: c.y + r } } : null);
export function entityBounds(e: E): Box2 | null {
  switch (e.type) {
    case 'line': return bx([e.a, e.b]);
    case 'polyline': {
      const b = bx(e.points), mb = Math.max(0, ...(e.bulges ?? []).filter(fin).map(Math.abs));
      if (!b || mb === 0) return b;
      const g = Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y) * mb;
      return { min: { x: b.min.x - g, y: b.min.y - g }, max: { x: b.max.x + g, y: b.max.y + g } };
    }
    case 'arc': case 'circle': return sq(e.center, e.radius);
    case 'ellipse': return sq(e.center, len2(e.major));
    case 'spline': return bx(e.controlPoints);
    case 'text': return sq(e.position, Math.max(e.width ?? 0, textWidth(e.content, e.height)) + e.height);
    case 'hatch': return bx(e.polygons.flatMap((p) => p.outer));
    case 'dimension': return bx([...e.defPoints, ...(e.textPosition ? [e.textPosition] : [])]);
    case 'insert': return bx([e.position]);
    case 'leader': return bx(e.points);
    default: return null;
  }
}

const ringOf = (p: Vec2[]): Vec2[] => (p.length > 2 && eq2(p[0], p[p.length - 1], 1e-12) ? p.slice(0, -1) : p);
export function clipPath(pts: Vec2[], closed: boolean, pg: Polygon): { pts: Vec2[]; closed: boolean }[] {
  const q = pts.filter(finP); if (q.length < 2) return [];
  if (q.every((p) => pointInPolygon(p, pg) !== 'out')) return [{ pts: q, closed }];
  const n = closed ? q.length : q.length - 1, ch: Vec2[][] = [];
  for (let i = 0; i < n; i++) for (const [a, b] of clipSegmentToPolygon(q[i], q[(i + 1) % q.length], pg)) {
    if (eq2(a, b, 1e-12)) continue;
    const last = ch[ch.length - 1];
    if (last && eq2(last[last.length - 1], a, 1e-9)) last.push(b); else ch.push([a, b]);
  }
  if (closed && ch.length > 1) { const f = ch[0], l = ch[ch.length - 1]; if (eq2(l[l.length - 1], f[0], 1e-9)) { ch[0] = [...l, ...f.slice(1)]; ch.pop(); } }
  return ch.map((p) => ({ pts: p, closed: false }));
}

const LW = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2];
export function adjustLineweight(lw: number | undefined, srcScale: number, k: number): number | undefined {
  if (!fin(lw) || lw <= 0) return lw;
  const st = Math.max(-2, Math.min(2, Math.round(Math.log2(srcScale / k) / 2)));
  let i = 0; for (let j = 1; j < LW.length; j++) if (Math.abs(LW[j] - lw) < Math.abs(LW[i] - lw)) i = j;
  return LW[Math.max(0, Math.min(LW.length - 1, i + st))];
}

export function generateDetail(source: DrawingDoc, def: DetailDef): DrawingDoc {
  const s0 = sc(source.scale), k = sc(def.scale, s0), ratio = k / s0, ring = regionRing(def), pre = def.id || 'detail', out: E[] = [];
  const sty = (st: DrawStyle): DrawStyle => { const lw = adjustLineweight(st.lineweight, s0, k); return lw === undefined ? { ...st } : { ...st, lineweight: lw }; };
  if (ring.length >= 3) {
    const pg: Polygon = { outer: ring, holes: [] }, rb = bounds2(ring), tol = mm(0.1, k);
    let seq = 0;
    const base = (e: E) => ({ id: `${pre}:${e.id}:${seq++}`, style: sty(e.style), sourceId: e.sourceId ?? e.id });
    const inside = (p: Vec2): boolean => finP(p) && pointInPolygon(p, pg) !== 'out';
    const paths = (e: E, pts: Vec2[], closed: boolean): void => {
      for (const c of clipPath(pts, closed, pg)) out.push(c.pts.length === 2 && !c.closed ? { ...base(e), type: 'line', a: c.pts[0], b: c.pts[1] } : { ...base(e), type: 'polyline', points: c.pts, closed: c.closed });
    };
    for (const e of source.entities) {
      const b = entityBounds(e); if (!b || !boxOverlaps(b, rb)) continue;
      switch (e.type) {
        case 'line': if (finP(e.a) && finP(e.b)) for (const [a, c] of clipSegmentToPolygon(e.a, e.b, pg)) if (!eq2(a, c, 1e-12)) out.push({ ...base(e), type: 'line', a, b: c }); break;
        case 'polyline':
          if (e.points.every(inside) && !(e.bulges ?? []).some((v) => v !== 0)) out.push({ ...e, ...base(e) });
          else paths(e, bulgePolyline(e.points, e.bulges, e.closed, tol), e.closed); break;
        case 'arc': { if (!fin(e.radius) || e.radius <= 0) break; const p = tessellateArc(e.center, e.radius, e.start, e.end, tol); if (p.every(inside)) out.push({ ...e, ...base(e) }); else paths(e, p, false); break; }
        case 'circle': { if (!fin(e.radius) || e.radius <= 0) break; const p = ringOf(tessellateArc(e.center, e.radius, 0, 2 * Math.PI, tol)); if (p.every(inside)) out.push({ ...e, ...base(e) }); else paths(e, p, true); break; }
        case 'ellipse': {
          const full = Math.abs(e.end - e.start) >= 2 * Math.PI - 1e-9 || Math.abs(e.end - e.start) < 1e-12, p = tessellateEllipse(e.center, e.major, e.ratio, e.start, e.end, tol);
          if (p.every(inside)) out.push({ ...e, ...base(e) }); else paths(e, full ? ringOf(p) : p, full); break;
        }
        case 'spline': { const p = tessellateSpline(e.degree, e.controlPoints, e.knots, e.weights, e.closed, tol); if (p.every(inside)) out.push({ ...e, ...base(e) }); else paths(e, e.closed ? ringOf(p) : p, e.closed); break; }
        case 'hatch': {
          const all = e.polygons.every((q) => q.outer.every(inside) && q.holes.every((h) => h.every(inside)));
          const polys = all ? e.polygons : polygonBoolean(e.polygons, [pg], 'intersection');
          if (polys.length) out.push({ ...e, ...base(e), polygons: polys, scale: fin(e.scale) ? e.scale * ratio : ratio }); break;
        }
        case 'text': if (inside(e.position)) out.push({ ...e, ...base(e), height: e.height * ratio, ...(e.width !== undefined ? { width: e.width * ratio } : {}) }); break;
        case 'insert': if (inside(e.position)) out.push({ ...e, ...base(e) }); break;
        case 'leader': if (e.points.every(inside)) out.push({ ...e, ...base(e) }); break;
        case 'dimension': if ([...e.defPoints, e.textPosition].every(inside)) {
          const v = (e.dimKind === 'linear' || e.dimKind === 'aligned') && e.defPoints.length >= 2 ? Math.hypot(e.defPoints[1].x - e.defPoints[0].x, e.defPoints[1].y - e.defPoints[0].y) : e.value;
          const graphics = e.graphics.map((g): E => (g.type === 'text' ? { ...g, id: `${pre}:${g.id}:${seq++}`, height: g.height * ratio } : { ...g, id: `${pre}:${g.id}:${seq++}`, style: sty(g.style) }));
          out.push({ ...e, ...base(e), value: v, graphics });
        } break;
      }
    }
    out.push(...breakPath(ring, true, { scale: k, style: { layer: 'A-DETL-BRK', lineweight: 0.25 }, idPrefix: `${pre}:brk` }));
    const tb = bld({ scale: k, style: { layer: 'A-DETL-TITL', lineweight: 0.35 }, idPrefix: `${pre}:title` }, 0), cx = (rb.min.x + rb.max.x) / 2, th = mm(5, k), ty = rb.min.y - mm(12, k);
    const title = `DETAIL ${def.number}  1:${k}`, tw = textWidth(title, th);
    out.push(eText(tb, { x: cx, y: ty }, th, title, 'center'), eLine(tb, { x: cx - tw / 2, y: ty - mm(1.5, k) }, { x: cx + tw / 2, y: ty - mm(1.5, k) }));
    if (def.name) out.push(eText(tb, { x: cx, y: ty - mm(6, k) }, mm(3, k), def.name.toUpperCase(), 'center'));
  }
  const layers: DrawLayer[] = source.layers.map((l) => ({ ...l, lineweight: adjustLineweight(l.lineweight, s0, k) ?? l.lineweight }));
  for (const [name, lineweight] of [['A-DETL-BRK', 0.25], ['A-DETL-TITL', 0.35]] as const) if (!layers.some((l) => l.name === name)) layers.push({ name, color: '#000000', lineweight, linetype: 'continuous', visible: true, locked: false });
  const c0 = finP(def.center) ? def.center : { x: 0, y: 0 };
  const bounds = out.reduce<Box2 | null>((acc, e) => { const b = entityBounds(e); return b ? (acc ? boxUnion(acc, b) : b) : acc; }, null) ?? { min: { ...c0 }, max: { ...c0 } };
  return { id: pre, name: def.name || `Detail ${def.number}`, kind: 'detail', ...(source.storeyId ? { storeyId: source.storeyId } : {}), scale: k, entities: out, blocks: { ...source.blocks }, layers, bounds };
}

export function createDetailCallout(def: DetailDef, sourceScale = 100, style: DrawStyle = { layer: 'A-DETL-CALL' }): E[] {
  const ring = regionRing(def); if (ring.length < 3) return [];
  const k = sc(sourceScale), b = bld({ scale: k, style, idPrefix: `${def.id}:callout` }, 0), rb = bounds2(ring), c = def.center, R = mm(6, k), h = mm(3, k), ds = { ...style, linetype: 'dashed' };
  const out: E[] = [def.shape === 'circle' ? { id: b.id(), style: ds, type: 'circle', center: c, radius: def.radius } : { id: b.id(), style: ds, type: 'polyline', points: ring, closed: true }];
  const p0 = def.shape === 'circle' ? add2(c, mul2({ x: Math.SQRT1_2, y: Math.SQRT1_2 }, def.radius)) : rb.max, bc = add2(p0, { x: mm(12, k) + R, y: mm(12, k) });
  out.push({ id: b.id(), style, type: 'leader', points: [p0, { x: bc.x - R, y: bc.y }], arrow: 'none' }, eCirc(b, bc, R), eLine(b, { x: bc.x - R, y: bc.y }, { x: bc.x + R, y: bc.y }),
    eText(b, { x: bc.x, y: bc.y + R * 0.25 }, h, def.number, 'center'), eText(b, { x: bc.x, y: bc.y - R * 0.25 - h }, h, def.sheetRef ?? '-', 'center'));
  return out;
}

export const makeDetailTab = (def: DetailDef): TabState => ({ id: `tab-${def.id}`, kind: 'detail', refId: def.id, title: `Detail ${def.number}${def.name ? ' - ' + def.name : ''}` });

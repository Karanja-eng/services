import type { BIMElement, BIMModel, Id, Vec2, WallElement } from './bim-contract';
import { add2, dist2, len2, norm2, perp2, rot2, segIntersect, sub2 } from './geom-core';

export type CadEntityKind =
  | 'line'
  | 'polyline'
  | 'rect'
  | 'circle'
  | 'arc'
  | 'ellipse'
  | 'spline'
  | 'point'
  | 'hatch'
  | 'text'
  | 'leader'
  | 'revcloud'
  | 'dimension'
  | 'block_ref'
  | 'underlay';

export type LineType = 'continuous' | 'dashed' | 'centre' | 'hidden' | 'phantom';

export interface CadLayer {
  name: string;
  color: string;
  linetype: LineType;
  lineweight: number;
  on: boolean;
  frozen: boolean;
  locked: boolean;
}

export interface CadEntity {
  id: Id;
  kind: CadEntityKind;
  layer: string;
  color?: string;
  linetype?: LineType;
  lineweight?: number;
  // line / leader / dimension
  a?: Vec2;
  b?: Vec2;
  // polyline / polygon / hatch / revcloud / spline
  points?: Vec2[];
  bulges?: number[];
  closed?: boolean;
  width?: number;
  // circle / arc / ellipse
  center?: Vec2;
  radius?: number;
  radiusY?: number;
  rotation?: number;
  startAngle?: number;
  endAngle?: number;
  // text / leader / dimension
  position?: Vec2;
  text?: string;
  height?: number;
  dimKind?: 'linear' | 'aligned' | 'angular' | 'radial' | 'diameter' | 'arc';
  dimOffset?: number;
  // hatch
  pattern?: 'solid' | 'ansi31' | 'brick' | 'concrete' | 'cross';
  // block_ref
  blockName?: string;
  scale?: Vec2;
  // underlay
  underlayUrl?: string;
  underlayScale?: number;
  underlaySize?: Vec2;
  // link to BIMElement if derived
  bimElementId?: Id;
}

export interface CadDocumentState {
  layers: CadLayer[];
  activeLayer: string;
  entities: CadEntity[];
  blocks: Record<string, CadEntity[]>;
  units: 'mm' | 'm';
  scaleDenom: number;
}

export const DEFAULT_CAD_LAYERS: CadLayer[] = [
  { name: '0', color: '#e2e8f0', linetype: 'continuous', lineweight: 0.25, on: true, frozen: false, locked: false },
  { name: 'A-WALL', color: '#f8fafc', linetype: 'continuous', lineweight: 0.5, on: true, frozen: false, locked: false },
  { name: 'A-DOOR', color: '#f59e0b', linetype: 'continuous', lineweight: 0.25, on: true, frozen: false, locked: false },
  { name: 'A-WIND', color: '#38bdf8', linetype: 'continuous', lineweight: 0.25, on: true, frozen: false, locked: false },
  { name: 'S-COLS', color: '#ef4444', linetype: 'continuous', lineweight: 0.35, on: true, frozen: false, locked: false },
  { name: 'S-BEAM', color: '#fb923c', linetype: 'dashed', lineweight: 0.3, on: true, frozen: false, locked: false },
  { name: 'S-SLAB', color: '#a855f7', linetype: 'continuous', lineweight: 0.25, on: true, frozen: false, locked: false },
  { name: 'S-GRID', color: '#64748b', linetype: 'centre', lineweight: 0.18, on: true, frozen: false, locked: false },
  { name: 'A-DIMS', color: '#22c55e', linetype: 'continuous', lineweight: 0.18, on: true, frozen: false, locked: false },
  { name: 'A-ANNO', color: '#94a3b8', linetype: 'continuous', lineweight: 0.18, on: true, frozen: false, locked: false },
];

export function getCadState(model: BIMModel): CadDocumentState {
  const raw = model.meta?.custom?.cad2d as unknown as CadDocumentState | undefined;
  if (raw && Array.isArray(raw.layers) && Array.isArray(raw.entities)) {
    return raw;
  }
  return {
    layers: DEFAULT_CAD_LAYERS.map((l) => ({ ...l })),
    activeLayer: '0',
    entities: [],
    blocks: {},
    units: 'm',
    scaleDenom: 100,
  };
}

export type SnapKind = 'endpoint' | 'midpoint' | 'center' | 'intersection' | 'perpendicular' | 'nearest' | 'grid';

export interface SnapResult {
  point: Vec2;
  kind: SnapKind;
  dist: number;
}

export interface SnapOptions {
  enabled: boolean;
  endpoint?: boolean;
  midpoint?: boolean;
  center?: boolean;
  intersection?: boolean;
  perpendicular?: boolean;
  nearest?: boolean;
  grid?: boolean;
  gridSize?: number;
  toleranceWorld: number;
  fromPoint?: Vec2 | null;
}

function collectSegments(entities: CadEntity[], model: BIMModel, storeyId: Id): Array<[Vec2, Vec2]> {
  const segs: Array<[Vec2, Vec2]> = [];
  for (const e of entities) {
    if (e.kind === 'line' && e.a && e.b) segs.push([e.a, e.b]);
    else if ((e.kind === 'polyline' || e.kind === 'rect' || e.kind === 'hatch') && e.points && e.points.length >= 2) {
      for (let i = 0; i < e.points.length - 1; i++) segs.push([e.points[i]!, e.points[i + 1]!]);
      if (e.closed && e.points.length >= 3) segs.push([e.points[e.points.length - 1]!, e.points[0]!]);
    }
  }
  for (const g of model.grids) {
    segs.push([g.start, g.end]);
  }
  for (const el of model.elements) {
    if (el.storeyId !== storeyId || el.hidden) continue;
    if (el.kind === 'wall') {
      for (let i = 0; i < el.path.length - 1; i++) segs.push([el.path[i]!, el.path[i + 1]!]);
      if (el.closed && el.path.length >= 3) segs.push([el.path[el.path.length - 1]!, el.path[0]!]);
    } else if (el.kind === 'beam') {
      segs.push([el.start, el.end]);
    } else if (el.kind === 'slab') {
      for (let i = 0; i < el.boundary.length; i++) {
        segs.push([el.boundary[i]!, el.boundary[(i + 1) % el.boundary.length]!]);
      }
    }
  }
  return segs;
}

export function findObjectSnap(
  cursor: Vec2,
  entities: CadEntity[],
  model: BIMModel,
  storeyId: Id,
  opts: SnapOptions,
): SnapResult | null {
  if (!opts.enabled) return null;
  const tol = opts.toleranceWorld;
  let best: SnapResult | null = null;
  const consider = (pt: Vec2, kind: SnapKind) => {
    const d = dist2(cursor, pt);
    if (d <= tol && (!best || d < best.dist)) {
      best = { point: pt, kind, dist: d };
    }
  };

  const segs = collectSegments(entities, model, storeyId);
  for (const [a, b] of segs) {
    if (opts.endpoint !== false) {
      consider(a, 'endpoint');
      consider(b, 'endpoint');
    }
    if (opts.midpoint !== false) {
      consider({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 'midpoint');
    }
    if (opts.perpendicular && opts.fromPoint) {
      const ab = sub2(b, a);
      const lenSq = ab.x * ab.x + ab.y * ab.y;
      if (lenSq > 1e-9) {
        const t = ((opts.fromPoint.x - a.x) * ab.x + (opts.fromPoint.y - a.y) * ab.y) / lenSq;
        if (t >= 0 && t <= 1) {
          consider({ x: a.x + ab.x * t, y: a.y + ab.y * t }, 'perpendicular');
        }
      }
    }
  }

  for (const e of entities) {
    if ((e.kind === 'circle' || e.kind === 'arc' || e.kind === 'ellipse') && e.center) {
      if (opts.center !== false) consider(e.center, 'center');
      if (e.kind === 'circle' && e.radius && opts.endpoint !== false) {
        consider({ x: e.center.x + e.radius, y: e.center.y }, 'endpoint');
        consider({ x: e.center.x - e.radius, y: e.center.y }, 'endpoint');
        consider({ x: e.center.x, y: e.center.y + e.radius }, 'endpoint');
        consider({ x: e.center.x, y: e.center.y - e.radius }, 'endpoint');
      }
    }
    if (e.kind === 'point' && e.position && opts.endpoint !== false) {
      consider(e.position, 'endpoint');
    }
  }

  for (const el of model.elements) {
    if (el.storeyId !== storeyId || el.hidden) continue;
    if (el.kind === 'column' && opts.center !== false) consider(el.position, 'center');
    if ((el.kind === 'door' || el.kind === 'window') && opts.center !== false) consider(el.position, 'center');
  }

  if (opts.intersection !== false && segs.length <= 250) {
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const hit = segIntersect(segs[i]![0], segs[i]![1], segs[j]![0], segs[j]![1]);
        if (hit && hit.t >= -1e-4 && hit.t <= 1 + 1e-4 && hit.u >= -1e-4 && hit.u <= 1 + 1e-4) {
          consider(hit.point, 'intersection');
        }
      }
    }
  }

  if (!best && opts.nearest) {
    for (const [a, b] of segs) {
      const ab = sub2(b, a);
      const lenSq = ab.x * ab.x + ab.y * ab.y;
      if (lenSq > 1e-9) {
        const t = Math.max(0, Math.min(1, ((cursor.x - a.x) * ab.x + (cursor.y - a.y) * ab.y) / lenSq));
        consider({ x: a.x + ab.x * t, y: a.y + ab.y * t }, 'nearest');
      }
    }
  }

  if (!best && opts.grid) {
    const g = opts.gridSize || 0.5;
    const gx = Math.round(cursor.x / g) * g;
    const gy = Math.round(cursor.y / g) * g;
    consider({ x: gx, y: gy }, 'grid');
  }

  return best;
}

/** Parse AutoCAD-style typed coordinate input: "x,y", "@dx,dy", "dist<deg", or "@dist<deg". */
export function parseCoordinateInput(raw: string, basePoint?: Vec2 | null): Vec2 | null {
  const s = raw.trim();
  if (!s) return null;
  const isRel = s.startsWith('@');
  const body = isRel ? s.slice(1).trim() : s;

  if (body.includes('<')) {
    const [dStr, aStr] = body.split('<');
    const dist = Number(dStr);
    const deg = Number(aStr);
    if (!Number.isFinite(dist) || !Number.isFinite(deg)) return null;
    const rad = (deg * Math.PI) / 180;
    const dx = Math.cos(rad) * dist;
    const dy = Math.sin(rad) * dist;
    if (isRel && basePoint) return { x: basePoint.x + dx, y: basePoint.y + dy };
    if (basePoint && !isRel) return { x: basePoint.x + dx, y: basePoint.y + dy };
    return { x: dx, y: dy };
  }

  if (body.includes(',')) {
    const [xStr, yStr] = body.split(',');
    const x = Number(xStr);
    const y = Number(yStr);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (isRel && basePoint) return { x: basePoint.x + x, y: basePoint.y + y };
    return { x, y };
  }

  return null;
}

/** Apply ortho or polar angle constraint relative to basePoint. */
export function constrainPoint(
  cursor: Vec2,
  basePoint: Vec2 | null,
  ortho: boolean,
  polar: boolean,
  polarStepDeg = 45,
): Vec2 {
  if (!basePoint) return cursor;
  const dx = cursor.x - basePoint.x;
  const dy = cursor.y - basePoint.y;
  const r = Math.hypot(dx, dy);
  if (r < 1e-9) return cursor;

  if (ortho) {
    return Math.abs(dx) >= Math.abs(dy)
      ? { x: cursor.x, y: basePoint.y }
      : { x: basePoint.x, y: cursor.y };
  }

  if (polar) {
    const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    const snapped = Math.round(ang / polarStepDeg) * polarStepDeg;
    if (Math.abs(ang - snapped) <= 6) {
      const rad = (snapped * Math.PI) / 180;
      return { x: basePoint.x + Math.cos(rad) * r, y: basePoint.y + Math.sin(rad) * r };
    }
  }
  return cursor;
}

export function mapCadPoints(entity: CadEntity, fn: (p: Vec2) => Vec2): CadEntity {
  const next: CadEntity = { ...entity };
  if (next.a) next.a = fn(next.a);
  if (next.b) next.b = fn(next.b);
  if (next.center) next.center = fn(next.center);
  if (next.position) next.position = fn(next.position);
  if (next.points) next.points = next.points.map(fn);
  return next;
}

export function translateEntity(entity: CadEntity, delta: Vec2): CadEntity {
  return mapCadPoints(entity, (p) => add2(p, delta));
}

export function rotateEntity(entity: CadEntity, origin: Vec2, angleRad: number): CadEntity {
  const next = mapCadPoints(entity, (p) => add2(origin, rot2(sub2(p, origin), angleRad)));
  if (typeof next.rotation === 'number') next.rotation += angleRad;
  if (typeof next.startAngle === 'number') next.startAngle += angleRad;
  if (typeof next.endAngle === 'number') next.endAngle += angleRad;
  return next;
}

export function scaleEntity(entity: CadEntity, origin: Vec2, factor: number): CadEntity {
  const next = mapCadPoints(entity, (p) => ({
    x: origin.x + (p.x - origin.x) * factor,
    y: origin.y + (p.y - origin.y) * factor,
  }));
  if (typeof next.radius === 'number') next.radius *= Math.abs(factor);
  if (typeof next.radiusY === 'number') next.radiusY *= Math.abs(factor);
  return next;
}

export function mirrorEntity(entity: CadEntity, lineA: Vec2, lineB: Vec2): CadEntity {
  const dir = norm2(sub2(lineB, lineA));
  const mirrorPt = (p: Vec2): Vec2 => {
    const ap = sub2(p, lineA);
    const proj = ap.x * dir.x + ap.y * dir.y;
    const foot = { x: lineA.x + dir.x * proj, y: lineA.y + dir.y * proj };
    return { x: 2 * foot.x - p.x, y: 2 * foot.y - p.y };
  };
  return mapCadPoints(entity, mirrorPt);
}

export function offsetEntity(entity: CadEntity, dist: number, sidePoint: Vec2): CadEntity | null {
  if (entity.kind === 'line' && entity.a && entity.b) {
    const n = perp2(norm2(sub2(entity.b, entity.a)));
    const sign = (sidePoint.x - entity.a.x) * n.x + (sidePoint.y - entity.a.y) * n.y >= 0 ? 1 : -1;
    const d = dist * sign;
    return {
      ...entity,
      a: { x: entity.a.x + n.x * d, y: entity.a.y + n.y * d },
      b: { x: entity.b.x + n.x * d, y: entity.b.y + n.y * d },
    };
  }
  if (entity.kind === 'circle' && entity.center && entity.radius) {
    const rCursor = dist2(entity.center, sidePoint);
    const nextR = Math.max(0.05, rCursor >= entity.radius ? entity.radius + dist : entity.radius - dist);
    return { ...entity, radius: nextR };
  }
  if ((entity.kind === 'polyline' || entity.kind === 'rect') && entity.points && entity.points.length >= 2) {
    const pts = entity.points;
    const n0 = perp2(norm2(sub2(pts[1]!, pts[0]!)));
    const sign = (sidePoint.x - pts[0]!.x) * n0.x + (sidePoint.y - pts[0]!.y) * n0.y >= 0 ? 1 : -1;
    const d = dist * sign;
    const nextPts = pts.map((p, i) => {
      const prev = i > 0 ? pts[i - 1]! : entity.closed ? pts[pts.length - 1]! : null;
      const next = i < pts.length - 1 ? pts[i + 1]! : entity.closed ? pts[0]! : null;
      const na = prev ? perp2(norm2(sub2(p, prev))) : null;
      const nb = next ? perp2(norm2(sub2(next, p))) : null;
      const n = na && nb ? norm2(add2(na, nb)) : (na ?? nb)!;
      return { x: p.x + n.x * d, y: p.y + n.y * d };
    });
    return { ...entity, points: nextPts };
  }
  return null;
}

export function trimLineAgainstCutters(
  target: CadEntity,
  cutters: CadEntity[],
  pickPoint: Vec2,
): CadEntity[] {
  if (target.kind !== 'line' || !target.a || !target.b) return [target];
  const ts: number[] = [0, 1];
  for (const c of cutters) {
    if (c.id === target.id) continue;
    if (c.kind === 'line' && c.a && c.b) {
      const hit = segIntersect(target.a, target.b, c.a, c.b);
      if (hit && hit.t > 1e-4 && hit.t < 1 - 1e-4 && hit.u >= -1e-4 && hit.u <= 1 + 1e-4) {
        ts.push(hit.t);
      }
    }
  }
  if (ts.length <= 2) return [target];
  ts.sort((x, y) => x - y);
  const ab = sub2(target.b, target.a);
  const lenSq = ab.x * ab.x + ab.y * ab.y || 1;
  const tPick = Math.max(0, Math.min(1, ((pickPoint.x - target.a.x) * ab.x + (pickPoint.y - target.a.y) * ab.y) / lenSq));
  const out: CadEntity[] = [];
  for (let i = 0; i < ts.length - 1; i++) {
    const t0 = ts[i]!;
    const t1 = ts[i + 1]!;
    if (t1 - t0 < 1e-4) continue;
    if (tPick >= t0 && tPick <= t1) continue; // trimmed segment
    out.push({
      ...target,
      id: out.length === 0 ? target.id : `${target.id}_tr_${i}`,
      a: { x: target.a.x + ab.x * t0, y: target.a.y + ab.y * t0 },
      b: { x: target.a.x + ab.x * t1, y: target.a.y + ab.y * t1 },
    });
  }
  return out;
}

export function filletTwoLines(
  e1: CadEntity,
  e2: CadEntity,
  radius: number,
): { e1: CadEntity; e2: CadEntity; arc?: CadEntity } | null {
  if (e1.kind !== 'line' || e2.kind !== 'line' || !e1.a || !e1.b || !e2.a || !e2.b) return null;
  const hit = segIntersect(e1.a, e1.b, e2.a, e2.b);
  if (!hit) return null;
  const ix = hit.point;
  const keep1 = dist2(e1.a, ix) >= dist2(e1.b, ix) ? e1.a : e1.b;
  const keep2 = dist2(e2.a, ix) >= dist2(e2.b, ix) ? e2.a : e2.b;
  if (radius <= 1e-4) {
    return {
      e1: { ...e1, a: keep1, b: ix },
      e2: { ...e2, a: keep2, b: ix },
    };
  }
  const u1 = norm2(sub2(keep1, ix));
  const u2 = norm2(sub2(keep2, ix));
  const dot = Math.max(-0.999, Math.min(0.999, u1.x * u2.x + u1.y * u2.y));
  const halfAngle = Math.acos(dot) / 2;
  const tanDist = radius / Math.max(1e-4, Math.tan(halfAngle));
  const p1 = add2(ix, { x: u1.x * tanDist, y: u1.y * tanDist });
  const p2 = add2(ix, { x: u2.x * tanDist, y: u2.y * tanDist });
  const bis = norm2(add2(u1, u2));
  const centerDist = radius / Math.max(1e-4, Math.sin(halfAngle));
  const center = add2(ix, { x: bis.x * centerDist, y: bis.y * centerDist });
  const a1 = Math.atan2(p1.y - center.y, p1.x - center.x);
  const a2 = Math.atan2(p2.y - center.y, p2.x - center.x);
  return {
    e1: { ...e1, a: keep1, b: p1 },
    e2: { ...e2, a: keep2, b: p2 },
    arc: {
      id: `${e1.id}_fillet`,
      kind: 'arc',
      layer: e1.layer,
      center,
      radius,
      startAngle: a1,
      endAngle: a2,
    },
  };
}

export function entityBounds(e: CadEntity): { min: Vec2; max: Vec2 } | null {
  const pts: Vec2[] = [];
  if (e.a) pts.push(e.a);
  if (e.b) pts.push(e.b);
  if (e.position) pts.push(e.position);
  if (e.points) pts.push(...e.points);
  if (e.center && e.radius) {
    const ry = e.radiusY ?? e.radius;
    pts.push({ x: e.center.x - e.radius, y: e.center.y - ry }, { x: e.center.x + e.radius, y: e.center.y + ry });
  }
  if (!pts.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

export function hitTestCadEntity(e: CadEntity, pt: Vec2, tol: number): boolean {
  if (e.kind === 'line' || e.kind === 'leader' || e.kind === 'dimension') {
    if (!e.a || !e.b) return false;
    return distToSegment(pt, e.a, e.b) <= tol;
  }
  if ((e.kind === 'polyline' || e.kind === 'rect' || e.kind === 'hatch' || e.kind === 'revcloud' || e.kind === 'spline') && e.points && e.points.length >= 2) {
    for (let i = 0; i < e.points.length - 1; i++) {
      if (distToSegment(pt, e.points[i]!, e.points[i + 1]!) <= tol) return true;
    }
    if (e.closed && e.points.length >= 3) {
      if (distToSegment(pt, e.points[e.points.length - 1]!, e.points[0]!) <= tol) return true;
    }
    return false;
  }
  if ((e.kind === 'circle' || e.kind === 'arc') && e.center && e.radius) {
    return Math.abs(dist2(pt, e.center) - e.radius) <= tol;
  }
  if (e.kind === 'text' && e.position) {
    return dist2(pt, e.position) <= Math.max(tol, (e.height ?? 0.3) * 2);
  }
  if (e.kind === 'point' && e.position) {
    return dist2(pt, e.position) <= tol;
  }
  return false;
}

export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub2(b, a);
  const lenSq = ab.x * ab.x + ab.y * ab.y;
  if (lenSq < 1e-12) return dist2(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / lenSq));
  return dist2(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
}

/** Find nearest wall & distance along wall for hosting a door or window. */
export function findHostWall(
  pt: Vec2,
  model: BIMModel,
  storeyId: Id,
  maxDist = 0.6,
): { wall: WallElement; distance: number; position: Vec2; rotation: number } | null {
  let best: { wall: WallElement; distance: number; position: Vec2; rotation: number; d: number } | null = null;
  for (const el of model.elements) {
    if (el.kind !== 'wall' || el.storeyId !== storeyId || el.path.length < 2) continue;
    let cum = 0;
    for (let i = 0; i < el.path.length - 1; i++) {
      const a = el.path[i]!;
      const b = el.path[i + 1]!;
      const segLen = len2(sub2(b, a));
      if (segLen > 1e-6) {
        const ab = sub2(b, a);
        const t = Math.max(0, Math.min(1, ((pt.x - a.x) * ab.x + (pt.y - a.y) * ab.y) / (segLen * segLen)));
        const proj = { x: a.x + ab.x * t, y: a.y + ab.y * t };
        const d = dist2(pt, proj);
        if (d <= maxDist && (!best || d < best.d)) {
          best = {
            wall: el,
            distance: cum + t * segLen,
            position: proj,
            rotation: Math.atan2(ab.y, ab.x),
            d,
          };
        }
      }
      cum += segLen;
    }
  }
  return best ? { wall: best.wall, distance: best.distance, position: best.position, rotation: best.rotation } : null;
}

/** Translate a BIMElement by delta in XY (used by both 2D move and 3D move gizmo). */
export function translateBIMElement(el: BIMElement, delta: Vec2): Partial<BIMElement> {
  switch (el.kind) {
    case 'wall':
      return { path: el.path.map((p) => add2(p, delta)) };
    case 'beam':
      return { start: add2(el.start, delta), end: add2(el.end, delta) };
    case 'slab':
      return {
        boundary: el.boundary.map((p) => add2(p, delta)),
        holes: el.holes.map((h) => h.map((p) => add2(p, delta))),
      };
    case 'roof':
      return { boundary: el.boundary.map((p) => add2(p, delta)) };
    case 'column':
    case 'door':
    case 'window':
    case 'furniture':
    case 'mep_fixture':
      return { position: add2(el.position, delta) };
    case 'stair':
      return { position: add2(el.position, delta), origin: add2(el.origin, delta) };
    case 'space':
      return { boundary: el.boundary.map((p) => add2(p, delta)) };
    case 'mep_segment':
      return { path: el.path.map((p) => ({ x: p.x + delta.x, y: p.y + delta.y, z: p.z })) };
    case 'proxy':
      return { footprint: el.footprint.map((p) => add2(p, delta)) };
    default:
      return {};
  }
}

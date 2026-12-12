import type { BoundingBox, Point, ViewEntity } from './types';

export const normaliseBox = (a: Point, b: Point): BoundingBox => ({
  minX: Math.min(a[0], b[0]), minY: Math.min(a[1], b[1]),
  maxX: Math.max(a[0], b[0]), maxY: Math.max(a[1], b[1]),
});

const inside = (p: Point, r: BoundingBox) =>
  p[0] >= r.minX && p[0] <= r.maxX && p[1] >= r.minY && p[1] <= r.maxY;

/** Liang-Barsky: does segment ab touch the box? */
function segmentHits(a: Point, b: Point, r: BoundingBox): boolean {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let t0 = 0, t1 = 1;
  const edges: [number, number][] = [
    [-dx, a[0] - r.minX], [dx, r.maxX - a[0]], [-dy, a[1] - r.minY], [dy, r.maxY - a[1]],
  ];
  for (const [p, q] of edges) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

function pointInPolygon(p: Point, poly: Point[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export function intersects(e: ViewEntity, r: BoundingBox): boolean {
  if (e.kind === 'circle') {
    const [cx, cy] = e.points[0];
    const dx = cx - Math.max(r.minX, Math.min(cx, r.maxX));
    const dy = cy - Math.max(r.minY, Math.min(cy, r.maxY));
    return Math.hypot(dx, dy) <= (e.radius ?? 0);
  }
  if (e.points.some((p) => inside(p, r))) return true;
  const pts = e.closed ? [...e.points, e.points[0]] : e.points;
  if (pts.slice(1).some((p, i) => segmentHits(pts[i], p, r))) return true;
  return !!e.closed && pointInPolygon([r.minX, r.minY], e.points);
}

/** Local preview only: filter, then scale. SVG clipPath does the visual crop. */
export function toPaper(entities: ViewEntity[], r: BoundingBox, scale: number): ViewEntity[] {
  return entities.filter((e) => intersects(e, r)).map((e) => ({
    ...e,
    points: e.points.map(([x, y]): Point => [(x - r.minX) / scale, (y - r.minY) / scale]),
    radius: e.radius === undefined ? undefined : e.radius / scale,
  }));
}

export const trueLength = (a: Point, b: Point, scale: number) =>
  Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) * scale);

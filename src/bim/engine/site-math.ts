import type { Polygon, SiteFootprint, SiteModel, SitePlot, SitePlotVertex, SiteProvenance, SiteStation, Vec2 } from './bim-contract';
import { dist2, polylineLength } from './geom-core';
import { ensureCCW, offsetPolygon, pointInPolygon, polyArea, polygonBoolean, polygonCentroid } from './geom-poly';
import { footprintSitePolygon } from './site-transform';

export interface SitePointLike {
  e: number;
  n: number;
}

export interface SiteEdgeMetric {
  index: number;
  fromId?: string;
  toId?: string;
  length: number;
  bearingDeg: number;
}

export interface CoordinateScheduleRow {
  id: string;
  e: number;
  n: number;
  rl: number | null;
  provenance: SiteProvenance;
}

const toVec2 = (pts: ReadonlyArray<SitePointLike | Vec2>): Vec2[] =>
  pts.map(p => ('e' in p ? { x: p.e, y: p.n } : { x: p.x, y: p.y }));

/** Unsigned area of a closed site polygon in m². */
export function sitePolygonArea(pts: ReadonlyArray<SitePointLike | Vec2>): number {
  const ring = toVec2(pts);
  return ring.length >= 3 ? Math.abs(polyArea(ring)) : 0;
}

/** Closed perimeter length of a site polygon in m. */
export function sitePolygonPerimeter(pts: ReadonlyArray<SitePointLike | Vec2>): number {
  const ring = toVec2(pts);
  return ring.length >= 2 ? polylineLength(ring, true) : 0;
}

/** Centroid { e, n } of a closed site polygon. */
export function sitePolygonCentroid(pts: ReadonlyArray<SitePointLike | Vec2>): SitePointLike {
  const ring = toVec2(pts);
  if (ring.length === 0) return { e: 0, n: 0 };
  const c = polygonCentroid({ outer: ring, holes: [] });
  return { e: c.x, n: c.y };
}

/** Whole-circle bearings (deg clockwise from North/+N) and edge lengths (m). */
export function edgeBearingsAndLengths(pts: ReadonlyArray<SitePlotVertex | SitePointLike | Vec2>): SiteEdgeMetric[] {
  const n = pts.length;
  if (n < 2) return [];
  const ring = toVec2(pts);
  const out: SiteEdgeMetric[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const dE = b.x - a.x;
    const dN = b.y - a.y;
    const length = dist2(a, b);
    const bearingDeg = ((Math.atan2(dE, dN) * 180) / Math.PI + 360) % 360;
    const va = pts[i] as Partial<SitePlotVertex>;
    const vb = pts[(i + 1) % n] as Partial<SitePlotVertex>;
    out.push({
      index: i,
      ...(va.id ? { fromId: va.id } : {}),
      ...(vb.id ? { toId: vb.id } : {}),
      length,
      bearingDeg,
    });
  }
  return out;
}

/** Point-in-polygon test ('in' | 'out' | 'edge') reusing geom-poly. */
export function pointInSitePolygon(
  pt: SitePointLike | Vec2,
  polygon: ReadonlyArray<SitePointLike | Vec2>,
): 'in' | 'out' | 'edge' {
  const p = 'e' in pt ? { x: pt.e, y: pt.n } : pt;
  return pointInPolygon(p, { outer: toVec2(polygon), holes: [] });
}

/**
 * Compute an inward setback polygon by offsetting inward by `setbackMeters` (>= 0).
 * Returns the largest resulting ring in { e, n } coordinates, or [] if collapsed.
 */
export function setbackOffset(
  polygon: ReadonlyArray<SitePointLike | Vec2>,
  setbackMeters: number,
): SitePointLike[] {
  const ring = toVec2(polygon);
  if (ring.length < 3) return [];
  if (setbackMeters <= 0) return ring.map(p => ({ e: p.x, n: p.y }));
  const pg: Polygon = { outer: ensureCCW(ring), holes: [] };
  const inset = offsetPolygon(pg, -setbackMeters, 'miter', 4);
  if (!inset.length) return [];
  let best = inset[0]!;
  let bestArea = Math.abs(polyArea(best.outer));
  for (let i = 1; i < inset.length; i++) {
    const a = Math.abs(polyArea(inset[i]!.outer));
    if (a > bestArea) {
      best = inset[i]!;
      bestArea = a;
    }
  }
  return best.outer.map(p => ({ e: p.x, n: p.y }));
}

/**
 * Site coverage percentage = (unioned building footprint area / plot area) * 100.
 * Uses geom-poly's polygonBoolean('union') so overlapping footprints are not double-counted.
 */
export function siteCoveragePercent(
  plot: SitePlot | ReadonlyArray<SitePointLike | Vec2>,
  footprints: ReadonlyArray<SiteFootprint | ReadonlyArray<Vec2>>,
): number {
  const plotPts = Array.isArray(plot) ? plot : (plot as SitePlot).vertices;
  const plotArea = sitePolygonArea(plotPts);
  if (plotArea <= 0 || footprints.length === 0) return 0;
  const polys: Polygon[] = footprints
    .map(fp => (Array.isArray(fp) ? fp : footprintSitePolygon(fp as SiteFootprint)))
    .filter(ring => ring.length >= 3)
    .map(ring => ({ outer: ensureCCW(ring), holes: [] }));
  if (polys.length === 0) return 0;
  const unioned = polygonBoolean(polys, [], 'union');
  const footprintArea = unioned.reduce((sum, pg) => {
    const outerA = Math.abs(polyArea(pg.outer));
    const holesA = pg.holes.reduce((hs, h) => hs + Math.abs(polyArea(h)), 0);
    return sum + Math.max(0, outerA - holesA);
  }, 0);
  return (footprintArea / plotArea) * 100;
}

/** Plot ratio (Floor Area Ratio) = total gross floor area / plot area. */
export function plotRatio(
  plot: SitePlot | ReadonlyArray<SitePointLike | Vec2>,
  grossFloorAreaM2: number,
): number {
  const plotPts = Array.isArray(plot) ? plot : (plot as SitePlot).vertices;
  const plotArea = sitePolygonArea(plotPts);
  if (plotArea <= 0 || grossFloorAreaM2 <= 0) return 0;
  return grossFloorAreaM2 / plotArea;
}

/** Build coordinate schedule rows from a SitePlot, SiteStation[], or SiteModel. */
export function coordinateSchedule(
  source: SitePlot | ReadonlyArray<SiteStation> | SiteModel,
): CoordinateScheduleRow[] {
  if (Array.isArray(source)) {
    return (source as ReadonlyArray<SiteStation>).map(st => ({
      id: st.name || st.id,
      e: st.e,
      n: st.n,
      rl: typeof st.rl === 'number' ? st.rl : null,
      provenance: st.provenance,
    }));
  }
  if ('vertices' in source) {
    return source.vertices.map(v => ({
      id: v.id,
      e: v.e,
      n: v.n,
      rl: null,
      provenance: v.provenance,
    }));
  }
  const model = source as SiteModel;
  const rows: CoordinateScheduleRow[] = [];
  if (model.plot) {
    for (const v of model.plot.vertices) {
      rows.push({ id: v.id, e: v.e, n: v.n, rl: null, provenance: v.provenance });
    }
  }
  for (const st of model.stations) {
    rows.push({
      id: st.name || st.id,
      e: st.e,
      n: st.n,
      rl: typeof st.rl === 'number' ? st.rl : null,
      provenance: st.provenance,
    });
  }
  return rows;
}

/** Export coordinate schedule rows to RFC-4180 CSV. */
export function coordinateScheduleCsv(rows: ReadonlyArray<CoordinateScheduleRow>): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const header = 'id,e,n,rl,provenance';
  const lines = rows.map(r =>
    [esc(r.id), r.e.toFixed(4), r.n.toFixed(4), r.rl === null ? '' : r.rl.toFixed(3), r.provenance].join(','),
  );
  return [header, ...lines].join('\n');
}

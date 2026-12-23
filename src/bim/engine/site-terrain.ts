import Delaunator from 'delaunator';
import type { Id, SitePlot, SiteProvenance, SiteStation, SiteSurface, Vec2 } from './bim-contract';
import { pointInSitePolygon } from './site-math';

export interface SlopeClassDef {
  label: string;
  minPct: number;
  maxPct: number;
}

export const DEFAULT_SLOPE_CLASSES: ReadonlyArray<SlopeClassDef> = [
  { label: '0-2% Flat', minPct: 0, maxPct: 2 },
  { label: '2-5% Gentle', minPct: 2, maxPct: 5 },
  { label: '5-10% Moderate', minPct: 5, maxPct: 10 },
  { label: '10-20% Steep', minPct: 10, maxPct: 20 },
  { label: '>20% Very Steep', minPct: 20, maxPct: Infinity },
];

export interface TerrainVertex {
  id: Id;
  e: number;
  n: number;
  localE: number;
  localN: number;
  rl: number;
  provenance: SiteProvenance;
}

export interface DuplicatePointReport {
  droppedId: Id;
  keptId: Id;
  e: number;
  n: number;
}

export interface TriangleMetric {
  area2D: number;
  area3D: number;
  slopeDeg: number;
  slopePct: number;
  aspectDeg: number;
  slopeClass: string;
}

export interface SlopeClassSummary {
  label: string;
  minPct: number;
  maxPct: number;
  area2D: number;
  pctOfSurface: number;
}

export interface TerrainContourLine {
  rl: number;
  isIndex: boolean;
  closed: boolean;
  points: Array<{ e: number; n: number }>;
  labelPoint?: { e: number; n: number };
  labelAngleDeg?: number;
}

export interface TerrainProfileSample {
  chainage: number;
  e: number;
  n: number;
  rl: number | null;
}

export interface TerrainProfileResult {
  samples: TerrainProfileSample[];
  totalLength: number;
  minRl: number | null;
  maxRl: number | null;
}

export interface TerrainOptions {
  maxEdgeLengthM?: number;
  duplicateToleranceM?: number;
  slopeClasses?: ReadonlyArray<SlopeClassDef>;
  generateContours?: boolean;
  computeMetrics?: boolean;
}

export interface TerrainSurfaceResult {
  surfaceId: Id;
  name: string;
  kind: 'EG' | 'FG';
  origin: { e: number; n: number };
  vertices: TerrainVertex[];
  triangles: Uint32Array;
  triangleCount: number;
  duplicates: DuplicatePointReport[];
  rejectedStationIds: Id[];
  breaklinesApplied: number;
  triangleMetrics: TriangleMetric[];
  slopeSummary: SlopeClassSummary[];
  contours: TerrainContourLine[];
  stats: {
    minE: number;
    maxE: number;
    minN: number;
    maxN: number;
    minRl: number;
    maxRl: number;
    area2D: number;
    area3D: number;
    vertexCount: number;
    triangleCount: number;
  };
  assumptions: string[];
  provenance: SiteProvenance;
  interpolateRL: (e: number, n: number) => { rl: number; triangleIndex: number; slopePct: number; aspectDeg: number } | null;
  sampleProfile: (polyline: ReadonlyArray<Vec2 | { e: number; n: number }>, stepM?: number) => TerrainProfileResult;
}

const PROVENANCE_RANK: Record<SiteProvenance, number> = {
  'map-derived': 0,
  imported: 1,
  cadastral: 2,
  'field-verified': 3,
};

export function worstProvenance(list: ReadonlyArray<SiteProvenance>, fallback: SiteProvenance = 'imported'): SiteProvenance {
  if (!list.length) return fallback;
  let worst = list[0]!;
  for (let i = 1; i < list.length; i++) {
    if (PROVENANCE_RANK[list[i]!] < PROVENANCE_RANK[worst]) worst = list[i]!;
  }
  return worst;
}

function classifySlope(pct: number, classes: ReadonlyArray<SlopeClassDef>): string {
  for (const c of classes) {
    if (pct >= c.minPct && pct < c.maxPct) return c.label;
  }
  return classes[classes.length - 1]?.label ?? '>20% Very Steep';
}

function segIntersect2D(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy);
}

/**
 * Enforce constrained breakline edges via diagonal flips in adjacent triangle pairs.
 */
function enforceBreaklines(
  tris: number[],
  verts: TerrainVertex[],
  breaklines: ReadonlyArray<{ id: string; stationIds: string[] }>,
  idToIndex: Map<string, number>,
): number {
  let applied = 0;
  const edgeKey = (u: number, v: number) => (u < v ? `${u}:${v}` : `${v}:${u}`);

  const buildAdj = () => {
    const edgeTris = new Map<string, number[]>();
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t]!, b = tris[t + 1]!, c = tris[t + 2]!;
      for (const [u, v] of [[a, b], [b, c], [c, a]] as [number, number][]) {
        const k = edgeKey(u, v);
        const arr = edgeTris.get(k);
        if (arr) arr.push(t);
        else edgeTris.set(k, [t]);
      }
    }
    return edgeTris;
  };

  for (const bl of breaklines) {
    for (let s = 0; s + 1 < bl.stationIds.length; s++) {
      const u = idToIndex.get(bl.stationIds[s]!);
      const v = idToIndex.get(bl.stationIds[s + 1]!);
      if (u === undefined || v === undefined || u === v) continue;
      let edgeTris = buildAdj();
      if (edgeTris.has(edgeKey(u, v))) {
        applied += 1;
        continue;
      }
      const pu = verts[u]!, pv = verts[v]!;
      let flippedAny = false;
      for (let pass = 0; pass < 8 && !edgeTris.has(edgeKey(u, v)); pass++) {
        let didFlip = false;
        for (const [k, pair] of edgeTris.entries()) {
          if (pair.length !== 2) continue;
          const [t1, t2] = pair as [number, number];
          const [pStr, qStr] = k.split(':');
          const p = Number(pStr), q = Number(qStr);
          if (p === u || p === v || q === u || q === v) continue;
          const pp = verts[p]!, pq = verts[q]!;
          if (!segIntersect2D(pu.localE, pu.localN, pv.localE, pv.localN, pp.localE, pp.localN, pq.localE, pq.localN)) {
            continue;
          }
          // Find opposite vertices r1 in t1, r2 in t2
          const r1 = [tris[t1]!, tris[t1 + 1]!, tris[t1 + 2]!].find(x => x !== p && x !== q);
          const r2 = [tris[t2]!, tris[t2 + 1]!, tris[t2 + 2]!].find(x => x !== p && x !== q);
          if (r1 === undefined || r2 === undefined || r1 === r2) continue;
          // Flip (p,q) -> (r1,r2)
          tris[t1] = r1; tris[t1 + 1] = r2; tris[t1 + 2] = p;
          tris[t2] = r2; tris[t2 + 1] = r1; tris[t2 + 2] = q;
          didFlip = true;
          flippedAny = true;
          break;
        }
        if (!didFlip) break;
        edgeTris = buildAdj();
      }
      if (flippedAny || edgeTris.has(edgeKey(u, v))) applied += 1;
    }
  }
  return applied;
}

function generateContoursFromTin(
  verts: TerrainVertex[],
  tris: Uint32Array,
  intervalM: number,
  minRl: number,
  maxRl: number,
): TerrainContourLine[] {
  if (!(intervalM > 0) || maxRl <= minRl || tris.length === 0) return [];
  const startLevel = Math.ceil(minRl / intervalM) * intervalM;
  const endLevel = Math.floor(maxRl / intervalM) * intervalM;
  const levels: number[] = [];
  for (let z = startLevel; z <= endLevel + 1e-9; z += intervalM) {
    levels.push(Math.round(z * 1e6) / 1e6);
  }
  const results: TerrainContourLine[] = [];
  const triCount = tris.length / 3;

  for (const level of levels) {
    const segs: Array<[{ e: number; n: number }, { e: number; n: number }]> = [];
    for (let t = 0; t < triCount; t++) {
      const a = verts[tris[t * 3]!]!;
      const b = verts[tris[t * 3 + 1]!]!;
      const c = verts[tris[t * 3 + 2]!]!;
      const tMin = Math.min(a.rl, b.rl, c.rl);
      const tMax = Math.max(a.rl, b.rl, c.rl);
      if (level < tMin || level > tMax || tMin === tMax) continue;

      const pts: Array<{ e: number; n: number }> = [];
      const edges: Array<[TerrainVertex, TerrainVertex]> = [[a, b], [b, c], [c, a]];
      for (const [p1, p2] of edges) {
        const d1 = p1.rl - level;
        const d2 = p2.rl - level;
        if ((d1 >= 0 && d2 < 0) || (d1 < 0 && d2 >= 0)) {
          const frac = (level - p1.rl) / (p2.rl - p1.rl);
          pts.push({
            e: p1.e + frac * (p2.e - p1.e),
            n: p1.n + frac * (p2.n - p1.n),
          });
        }
      }
      if (pts.length === 2) {
        segs.push([pts[0]!, pts[1]!]);
      }
    }
    if (!segs.length) continue;

    // Chain segments into polylines
    const keyOf = (p: { e: number; n: number }) => `${Math.round(p.e * 1e4)}:${Math.round(p.n * 1e4)}`;
    const adj = new Map<string, number[]>();
    segs.forEach(([p, q], idx) => {
      for (const k of [keyOf(p), keyOf(q)]) {
        const arr = adj.get(k);
        if (arr) arr.push(idx);
        else adj.set(k, [idx]);
      }
    });
    const used = new Uint8Array(segs.length);
    const isIndex = Math.abs(Math.round(level / intervalM)) % 5 === 0;

    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const chain: Array<{ e: number; n: number }> = [segs[i]![0], segs[i]![1]];
      // Extend forward
      let extended = true;
      while (extended) {
        extended = false;
        const tail = chain[chain.length - 1]!;
        for (const nb of adj.get(keyOf(tail)) ?? []) {
          if (used[nb]) continue;
          used[nb] = 1;
          const [s0, s1] = segs[nb]!;
          chain.push(keyOf(s0) === keyOf(tail) ? s1 : s0);
          extended = true;
          break;
        }
      }
      // Extend backward
      extended = true;
      while (extended) {
        extended = false;
        const head = chain[0]!;
        for (const nb of adj.get(keyOf(head)) ?? []) {
          if (used[nb]) continue;
          used[nb] = 1;
          const [s0, s1] = segs[nb]!;
          chain.unshift(keyOf(s0) === keyOf(head) ? s1 : s0);
          extended = true;
          break;
        }
      }
      const closed = chain.length >= 3 && keyOf(chain[0]!) === keyOf(chain[chain.length - 1]!);
      const mid = Math.floor(chain.length / 2);
      const pA = chain[Math.max(0, mid - 1)]!;
      const pB = chain[Math.min(chain.length - 1, mid)]!;
      const labelAngleDeg = (Math.atan2(pB.n - pA.n, pB.e - pA.e) * 180) / Math.PI;
      results.push({
        rl: level,
        isIndex,
        closed,
        points: chain,
        labelPoint: chain[mid],
        labelAngleDeg,
      });
    }
  }
  return results;
}

export function buildSiteTerrain(
  stations: ReadonlyArray<SiteStation>,
  surface: SiteSurface,
  plot?: SitePlot,
  options: TerrainOptions = {},
): TerrainSurfaceResult {
  const dupTol = options.duplicateToleranceM ?? 0.001;
  const slopeClasses = options.slopeClasses ?? DEFAULT_SLOPE_CLASSES;
  const generateContours = options.generateContours ?? true;
  const computeMetrics = options.computeMetrics ?? true;

  const allowedIds = surface.stationIds.length ? new Set(surface.stationIds) : null;
  const rejectedStationIds: Id[] = [];
  const candidates: SiteStation[] = [];
  for (const st of stations) {
    if (allowedIds && !allowedIds.has(st.id)) continue;
    if (typeof st.rl !== 'number' || !Number.isFinite(st.rl) || !Number.isFinite(st.e) || !Number.isFinite(st.n)) {
      rejectedStationIds.push(st.id);
      continue;
    }
    candidates.push(st);
  }

  // Deduplicate within dupTol using spatial hash
  const duplicates: DuplicatePointReport[] = [];
  const unique: SiteStation[] = [];
  const buckets = new Map<string, number>();
  const invTol = dupTol > 0 ? 1 / dupTol : 1e6;
  for (const st of candidates) {
    const bx = Math.round(st.e * invTol);
    const by = Math.round(st.n * invTol);
    let dupOf: number | undefined;
    for (let dx = -1; dx <= 1 && dupOf === undefined; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const hit = buckets.get(`${bx + dx}:${by + dy}`);
        if (hit !== undefined) {
          const kept = unique[hit]!;
          if (Math.hypot(st.e - kept.e, st.n - kept.n) <= dupTol) {
            dupOf = hit;
            break;
          }
        }
      }
    }
    if (dupOf !== undefined) {
      duplicates.push({ droppedId: st.id, keptId: unique[dupOf]!.id, e: st.e, n: st.n });
    } else {
      buckets.set(`${bx}:${by}`, unique.length);
      unique.push(st);
    }
  }

  if (unique.length < 3) {
    const emptyOrigin = unique.length ? { e: unique[0]!.e, n: unique[0]!.n } : { e: 0, n: 0 };
    return {
      surfaceId: surface.id,
      name: surface.name,
      kind: surface.kind,
      origin: emptyOrigin,
      vertices: [],
      triangles: new Uint32Array(0),
      triangleCount: 0,
      duplicates,
      rejectedStationIds,
      breaklinesApplied: 0,
      triangleMetrics: [],
      slopeSummary: slopeClasses.map(c => ({ ...c, area2D: 0, pctOfSurface: 0 })),
      contours: [],
      stats: { minE: 0, maxE: 0, minN: 0, maxN: 0, minRl: 0, maxRl: 0, area2D: 0, area3D: 0, vertexCount: 0, triangleCount: 0 },
      assumptions: ['Insufficient RL stations (< 3) for TIN generation'],
      provenance: worstProvenance(unique.map(u => u.provenance), surface.provenance),
      interpolateRL: () => null,
      sampleProfile: (poly, stepM = 1) => ({ samples: [], totalLength: 0, minRl: null, maxRl: null }),
    };
  }

  // Local origin offset for IEEE-754 precision on large UTM coordinates
  let sumE = 0, sumN = 0;
  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity, minRl = Infinity, maxRl = -Infinity;
  for (const u of unique) {
    sumE += u.e; sumN += u.n;
    if (u.e < minE) minE = u.e;
    if (u.e > maxE) maxE = u.e;
    if (u.n < minN) minN = u.n;
    if (u.n > maxN) maxN = u.n;
    if (u.rl! < minRl) minRl = u.rl!;
    if (u.rl! > maxRl) maxRl = u.rl!;
  }
  const origin = { e: sumE / unique.length, n: sumN / unique.length };
  const vertices: TerrainVertex[] = new Array(unique.length);
  const coords = new Float64Array(unique.length * 2);
  const idToIndex = new Map<string, number>();

  for (let i = 0; i < unique.length; i++) {
    const u = unique[i]!;
    const localE = u.e - origin.e;
    const localN = u.n - origin.n;
    coords[i * 2] = localE;
    coords[i * 2 + 1] = localN;
    vertices[i] = { id: u.id, e: u.e, n: u.n, localE, localN, rl: u.rl!, provenance: u.provenance };
    idToIndex.set(u.id, i);
  }

  const del = new Delaunator(coords);
  const rawTris: number[] = Array.from(del.triangles);
  const breaklinesApplied = surface.breaklines?.length
    ? enforceBreaklines(rawTris, vertices, surface.breaklines, idToIndex)
    : 0;

  // Filter triangles by maxEdgeLengthM and boundary plot
  const usePlot = plot && plot.vertices.length >= 3 && (!surface.boundaryPlotId || surface.boundaryPlotId === plot.id);
  const maxEdge2 = options.maxEdgeLengthM ? options.maxEdgeLengthM ** 2 : Infinity;
  const keptTris: number[] = [];

  for (let t = 0; t < rawTris.length; t += 3) {
    const ia = rawTris[t]!, ib = rawTris[t + 1]!, ic = rawTris[t + 2]!;
    const a = vertices[ia]!, b = vertices[ib]!, c = vertices[ic]!;
    if (maxEdge2 < Infinity) {
      const dab = (a.localE - b.localE) ** 2 + (a.localN - b.localN) ** 2;
      const dbc = (b.localE - c.localE) ** 2 + (b.localN - c.localN) ** 2;
      const dca = (c.localE - a.localE) ** 2 + (c.localN - a.localN) ** 2;
      if (dab > maxEdge2 || dbc > maxEdge2 || dca > maxEdge2) continue;
    }
    if (usePlot) {
      const ce = (a.e + b.e + c.e) / 3;
      const cn = (a.n + b.n + c.n) / 3;
      if (pointInSitePolygon({ e: ce, n: cn }, plot!.vertices) === 'out') continue;
    }
    keptTris.push(ia, ib, ic);
  }

  const triangles = new Uint32Array(keptTris);
  const triangleCount = keptTris.length / 3;

  // Triangle metrics + slope classes
  const triangleMetrics: TriangleMetric[] = computeMetrics ? new Array(triangleCount) : [];
  const classAreas = new Float64Array(slopeClasses.length);
  let area2D = 0;
  let area3D = 0;

  if (computeMetrics) {
    for (let t = 0; t < triangleCount; t++) {
      const a = vertices[triangles[t * 3]!]!;
      const b = vertices[triangles[t * 3 + 1]!]!;
      const c = vertices[triangles[t * 3 + 2]!]!;
      const ux = b.localE - a.localE, uy = b.localN - a.localN, uz = b.rl - a.rl;
      const vx = c.localE - a.localE, vy = c.localN - a.localN, vz = c.rl - a.rl;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const a2d = 0.5 * Math.abs(nz);
      const nLen = Math.hypot(nx, ny, nz);
      const a3d = 0.5 * nLen;
      const slopeRad = nLen > 0 ? Math.acos(Math.min(1, Math.abs(nz) / nLen)) : 0;
      const slopeDeg = (slopeRad * 180) / Math.PI;
      const slopePct = Math.tan(slopeRad) * 100;
      // Steepest descent vector in XY: sign(nz) * (-nx, -ny)
      const sgn = nz >= 0 ? 1 : -1;
      const gx = -sgn * nx, gy = -sgn * ny;
      const aspectDeg = Math.hypot(gx, gy) > 1e-12 ? ((Math.atan2(gx, gy) * 180) / Math.PI + 360) % 360 : 0;
      const slopeClass = classifySlope(slopePct, slopeClasses);
      const ci = slopeClasses.findIndex(sc => sc.label === slopeClass);
      if (ci >= 0) classAreas[ci] += a2d;
      area2D += a2d;
      area3D += a3d;
      triangleMetrics[t] = { area2D: a2d, area3D: a3d, slopeDeg, slopePct, aspectDeg, slopeClass };
    }
  }

  const slopeSummary: SlopeClassSummary[] = slopeClasses.map((c, idx) => ({
    ...c,
    area2D: classAreas[idx]!,
    pctOfSurface: area2D > 0 ? (classAreas[idx]! / area2D) * 100 : 0,
  }));

  const contours = generateContours
    ? generateContoursFromTin(vertices, triangles, surface.contourIntervalM, minRl, maxRl)
    : [];

  // Lazy spatial grid for O(1) interpolateRL lookups
  let gridIndex: Map<string, number[]> | null = null;
  let cellSize = 1;
  const ensureGrid = () => {
    if (gridIndex) return;
    const span = Math.max(1, maxE - minE, maxN - minN);
    cellSize = Math.max(0.5, span / Math.max(8, Math.ceil(Math.sqrt(triangleCount))));
    gridIndex = new Map();
    for (let t = 0; t < triangleCount; t++) {
      const a = vertices[triangles[t * 3]!]!;
      const b = vertices[triangles[t * 3 + 1]!]!;
      const c = vertices[triangles[t * 3 + 2]!]!;
      const x0 = Math.floor(Math.min(a.localE, b.localE, c.localE) / cellSize);
      const x1 = Math.floor(Math.max(a.localE, b.localE, c.localE) / cellSize);
      const y0 = Math.floor(Math.min(a.localN, b.localN, c.localN) / cellSize);
      const y1 = Math.floor(Math.max(a.localN, b.localN, c.localN) / cellSize);
      for (let gx = x0; gx <= x1; gx++) {
        for (let gy = y0; gy <= y1; gy++) {
          const k = `${gx}:${gy}`;
          const arr = gridIndex.get(k);
          if (arr) arr.push(t);
          else gridIndex.set(k, [t]);
        }
      }
    }
  };

  const interpolateRL = (e: number, n: number) => {
    if (triangleCount === 0) return null;
    ensureGrid();
    const le = e - origin.e;
    const ln = n - origin.n;
    const list = gridIndex!.get(`${Math.floor(le / cellSize)}:${Math.floor(ln / cellSize)}`);
    if (!list) return null;
    for (const t of list) {
      const a = vertices[triangles[t * 3]!]!;
      const b = vertices[triangles[t * 3 + 1]!]!;
      const c = vertices[triangles[t * 3 + 2]!]!;
      const denom = (b.localN - c.localN) * (a.localE - c.localE) + (c.localE - b.localE) * (a.localN - c.localN);
      if (Math.abs(denom) < 1e-14) continue;
      const w1 = ((b.localN - c.localN) * (le - c.localE) + (c.localE - b.localE) * (ln - c.localN)) / denom;
      const w2 = ((c.localN - a.localN) * (le - c.localE) + (a.localE - c.localE) * (ln - c.localN)) / denom;
      const w3 = 1 - w1 - w2;
      if (w1 >= -1e-7 && w2 >= -1e-7 && w3 >= -1e-7) {
        const rl = w1 * a.rl + w2 * b.rl + w3 * c.rl;
        const m = triangleMetrics[t];
        return { rl, triangleIndex: t, slopePct: m?.slopePct ?? 0, aspectDeg: m?.aspectDeg ?? 0 };
      }
    }
    return null;
  };

  const sampleProfile = (
    polyline: ReadonlyArray<Vec2 | { e: number; n: number }>,
    stepM = 1.0,
  ): TerrainProfileResult => {
    const pts = polyline.map(p => ('e' in p ? p : { e: p.x, n: p.y }));
    if (pts.length < 2) return { samples: [], totalLength: 0, minRl: null, maxRl: null };
    const samples: TerrainProfileSample[] = [];
    let chainage = 0;
    let pMin: number | null = null;
    let pMax: number | null = null;
    const pushPt = (ch: number, e: number, n: number) => {
      const hit = interpolateRL(e, n);
      const rl = hit ? hit.rl : null;
      if (rl !== null) {
        pMin = pMin === null ? rl : Math.min(pMin, rl);
        pMax = pMax === null ? rl : Math.max(pMax, rl);
      }
      samples.push({ chainage: ch, e, n, rl });
    };
    pushPt(0, pts[0]!.e, pts[0]!.n);
    const step = Math.max(0.05, stepM);
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      const len = Math.hypot(b.e - a.e, b.n - a.n);
      if (len < 1e-9) continue;
      const nSteps = Math.max(1, Math.ceil(len / step));
      for (let k = 1; k <= nSteps; k++) {
        const frac = k / nSteps;
        pushPt(chainage + len * frac, a.e + (b.e - a.e) * frac, a.n + (b.n - a.n) * frac);
      }
      chainage += len;
    }
    return { samples, totalLength: chainage, minRl: pMin, maxRl: pMax };
  };

  const provenance = worstProvenance(unique.map(u => u.provenance), surface.provenance);
  const assumptions = [
    'Delaunay TIN with local centroid origin offset',
    `Duplicate tolerance: ${dupTol} m (${duplicates.length} dropped)`,
    ...(options.maxEdgeLengthM ? [`Max triangle edge length: ${options.maxEdgeLengthM} m`] : []),
    ...(usePlot ? [`Clipped to plot boundary ${plot!.id}`] : []),
    ...(breaklinesApplied ? [`Breakline segments enforced: ${breaklinesApplied}`] : []),
  ];

  return {
    surfaceId: surface.id,
    name: surface.name,
    kind: surface.kind,
    origin,
    vertices,
    triangles,
    triangleCount,
    duplicates,
    rejectedStationIds,
    breaklinesApplied,
    triangleMetrics,
    slopeSummary,
    contours,
    stats: {
      minE, maxE, minN, maxN, minRl, maxRl,
      area2D, area3D,
      vertexCount: vertices.length,
      triangleCount,
    },
    assumptions,
    provenance,
    interpolateRL,
    sampleProfile,
  };
}

export interface TinSurfaceInput {
  id: Id;
  name: string;
  kind: 'EG' | 'FG';
  stations: ReadonlyArray<SiteStation>;
  contourIntervalM: number;
}

export function buildTinSurface(input: TinSurfaceInput): TerrainSurfaceResult {
  const surface: SiteSurface = {
    id: input.id,
    name: input.name,
    kind: input.kind,
    stationIds: input.stations.map((station) => station.id),
    provenance: worstProvenance(input.stations.map((station) => station.provenance), 'imported'),
    contourIntervalM: input.contourIntervalM,
  };

  return buildSiteTerrain(input.stations, surface);
}

// Pure MEP Engine (E4–E6, P1–P3) — deterministic, editable tables, flagged "verify by engineer"
import type {
  BIMModel,
  Box2,
  FurnitureElement,
  Id,
  MepSegmentElement,
  MepSystem,
  Vec2,
  Vec3,
  WallElement,
} from './bim-contract';
import { dist2, dist3, segmentsIntersect } from './geom-core';

export const VERIFY_NOTE = 'Verify by registered engineer before construction';

/** Editable electrical circuit breaker & cable table (BS 7671 / KS). */
export interface CableRule {
  maxLoadA: number;
  breakerA: number;
  cableCsaMm2: number;
  mvPerAmpPerM: number; // voltage drop mV/A/m
}

export const DEFAULT_CABLE_TABLE: CableRule[] = [
  { maxLoadA: 6, breakerA: 6, cableCsaMm2: 1.5, mvPerAmpPerM: 29 },
  { maxLoadA: 10, breakerA: 10, cableCsaMm2: 1.5, mvPerAmpPerM: 29 },
  { maxLoadA: 16, breakerA: 16, cableCsaMm2: 2.5, mvPerAmpPerM: 18 },
  { maxLoadA: 20, breakerA: 20, cableCsaMm2: 2.5, mvPerAmpPerM: 18 },
  { maxLoadA: 32, breakerA: 32, cableCsaMm2: 4.0, mvPerAmpPerM: 11 },
  { maxLoadA: 40, breakerA: 40, cableCsaMm2: 6.0, mvPerAmpPerM: 7.3 },
  { maxLoadA: 63, breakerA: 63, cableCsaMm2: 10.0, mvPerAmpPerM: 4.4 },
];

export const DEFAULT_FIXTURE_VA: Record<string, { va: number; diversity: number }> = {
  'elec.light_ceiling': { va: 100, diversity: 0.66 },
  'elec.light_wall': { va: 60, diversity: 0.66 },
  'elec.socket': { va: 300, diversity: 0.4 },
  'elec.socket_double': { va: 500, diversity: 0.4 },
  'elec.fan': { va: 75, diversity: 0.8 },
  'elec.data_point': { va: 50, diversity: 1.0 },
  'elec.switch': { va: 0, diversity: 1.0 },
  'elec.switch_2gang': { va: 0, diversity: 1.0 },
  'elec.db_board': { va: 0, diversity: 1.0 },
};

export interface CircuitSummary {
  circuitId: string;
  fixtureIds: Id[];
  connectedVA: number;
  diversifiedVA: number;
  designCurrentA: number;
  breakerA: number;
  cableCsaMm2: number;
  routeLengthM: number;
  voltageDropV: number;
  voltageDropPct: number;
  voltageDropOk: boolean;
  note: string;
}

export interface DbSchedule {
  dbId: Id;
  circuits: CircuitSummary[];
  totalConnectedVA: number;
  totalDiversifiedVA: number;
  note: string;
}

/** E4 + E6: Group electrical fixtures by circuitId and size breaker, cable CSA, and voltage drop. */
export function buildCircuitSchedules(
  model: BIMModel,
  opts: { voltageV?: number; maxDropPct?: number; cableTable?: CableRule[] } = {},
): DbSchedule[] {
  const voltageV = opts.voltageV ?? 230;
  const maxDropPct = opts.maxDropPct ?? 4.0;
  const table = opts.cableTable ?? DEFAULT_CABLE_TABLE;

  const fixtures = model.elements.filter(
    (e): e is FurnitureElement => e.kind === 'mep_fixture' && e.familyId.startsWith('elec.'),
  );
  const segments = model.elements.filter(
    (e): e is MepSegmentElement => e.kind === 'mep_segment' && (e.system === 'conduit' || e.system === 'cable_tray'),
  );

  const dbs = fixtures.filter((f) => f.familyId === 'elec.db_board');
  const dbId = dbs[0]?.id ?? 'DB-1';

  const byCircuit = new Map<string, FurnitureElement[]>();
  for (const f of fixtures) {
    if (f.familyId === 'elec.db_board') continue;
    const cid = f.circuitId || (f.familyId.includes('light') ? 'L1' : 'P1');
    const arr = byCircuit.get(cid) ?? [];
    arr.push(f);
    byCircuit.set(cid, arr);
  }

  const circuits: CircuitSummary[] = [];
  for (const [circuitId, list] of [...byCircuit.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    let connectedVA = 0;
    let diversifiedVA = 0;
    for (const f of list) {
      const spec = DEFAULT_FIXTURE_VA[f.familyId] ?? { va: 150, diversity: 0.7 };
      connectedVA += spec.va;
      diversifiedVA += spec.va * spec.diversity;
    }
    const designCurrentA = diversifiedVA / voltageV;
    const rule = table.find((r) => r.maxLoadA >= designCurrentA) ?? table[table.length - 1]!;

    let routeLengthM = 0;
    for (const s of segments) {
      if (s.circuitId === circuitId) {
        for (let i = 1; i < s.path.length; i++) routeLengthM += dist3(s.path[i - 1]!, s.path[i]!);
      }
    }
    if (routeLengthM === 0 && list.length > 0) {
      const origin = dbs[0]?.position ?? { x: 0, y: 0 };
      routeLengthM = list.reduce((acc, f) => acc + dist2(origin, f.position), 0);
    }

    const voltageDropV = (rule.mvPerAmpPerM * designCurrentA * routeLengthM) / 1000;
    const voltageDropPct = (voltageDropV / voltageV) * 100;

    circuits.push({
      circuitId,
      fixtureIds: list.map((f) => f.id),
      connectedVA: Math.round(connectedVA),
      diversifiedVA: Math.round(diversifiedVA),
      designCurrentA: Number(designCurrentA.toFixed(2)),
      breakerA: rule.breakerA,
      cableCsaMm2: rule.cableCsaMm2,
      routeLengthM: Number(routeLengthM.toFixed(2)),
      voltageDropV: Number(voltageDropV.toFixed(2)),
      voltageDropPct: Number(voltageDropPct.toFixed(2)),
      voltageDropOk: voltageDropPct <= maxDropPct,
      note: VERIFY_NOTE,
    });
  }

  return [
    {
      dbId,
      circuits,
      totalConnectedVA: circuits.reduce((s, c) => s + c.connectedVA, 0),
      totalDiversifiedVA: circuits.reduce((s, c) => s + c.diversifiedVA, 0),
      note: VERIFY_NOTE,
    },
  ];
}

/** E5: Orthogonal conduit routing avoiding wall segments (unless opening gap). */
export function routeOrthogonalConduit(
  from: Vec3,
  to: Vec3,
  walls: WallElement[] = [],
  clearance = 0.15,
): { path: Vec3[]; length: number } {
  const segHitsWall = (a: Vec2, b: Vec2): boolean => {
    for (const w of walls) {
      for (let i = 1; i < w.path.length; i++) {
        if (segmentsIntersect(a, b, w.path[i - 1]!, w.path[i]!)) return true;
      }
    }
    return false;
  };

  // Try L-route (X then Y) vs (Y then X); if both cross a wall, step above wall top (clearance)
  const mid1: Vec2 = { x: to.x, y: from.y };
  const mid2: Vec2 = { x: from.x, y: to.y };
  let pts: Vec3[];

  if (!segHitsWall(from, mid1) && !segHitsWall(mid1, to)) {
    pts = [from, { x: mid1.x, y: mid1.y, z: from.z }, to];
  } else if (!segHitsWall(from, mid2) && !segHitsWall(mid2, to)) {
    pts = [from, { x: mid2.x, y: mid2.y, z: from.z }, to];
  } else {
    const ceilingZ = Math.max(from.z, to.z) + clearance;
    pts = [
      from,
      { x: from.x, y: from.y, z: ceilingZ },
      { x: mid1.x, y: mid1.y, z: ceilingZ },
      { x: to.x, y: to.y, z: ceilingZ },
      to,
    ];
  }

  let length = 0;
  for (let i = 1; i < pts.length; i++) length += dist3(pts[i - 1]!, pts[i]!);
  return { path: pts, length: Number(length.toFixed(3)) };
}

/** P1: Parse plumbing/HVAC system and diameter from layer/tag strings. */
export function parseMepLayerTag(layer: string, tag = ''): { system: MepSystem; diameterMm: number } {
  const u = `${layer} ${tag}`.toUpperCase();
  const diaMatch = /(\d{2,4})\s*MM|Ø\s*(\d{2,4})|DN\s*(\d{2,4})/i.exec(u);
  const parsedDia = diaMatch ? Number(diaMatch[1] ?? diaMatch[2] ?? diaMatch[3]) : 0;

  if (/DRAIN|SEWER|SOIL|FOUL/.test(u)) return { system: 'drainage', diameterMm: parsedDia || 110 };
  if (/STORM|RAIN/.test(u)) return { system: 'storm', diameterMm: parsedDia || 110 };
  if (/VENT/.test(u)) return { system: 'vent', diameterMm: parsedDia || 50 };
  if (/HOT|HW/.test(u)) return { system: 'hot_water', diameterMm: parsedDia || 20 };
  if (/WATER|CW|PPR|SUPPLY/.test(u)) return { system: 'cold_water', diameterMm: parsedDia || 25 };
  if (/DUCT|HVAC|AC/.test(u)) return { system: 'duct_supply', diameterMm: parsedDia || 250 };
  if (/FIRE|SPRINK/.test(u)) return { system: 'fire_sprinkler', diameterMm: parsedDia || 50 };
  if (/CONDUIT|ELEC|POWER|LIGHT/.test(u)) return { system: 'conduit', diameterMm: parsedDia || 20 };
  return { system: 'drainage', diameterMm: parsedDia || 110 };
}

/** P2: Apply drainage fall gradient (default 1:40 for <=110mm, 1:60 for >=150mm) and compute invert levels. */
export function applyDrainageGradient(
  pathXY: Vec2[],
  startInvertZ: number,
  diameterMm = 110,
  customSlope?: number,
): { path: Vec3[]; slope: number; endInvertZ: number; lengthM: number } {
  const slope = customSlope ?? (diameterMm >= 150 ? 1 / 60 : 1 / 40);
  let cumDist = 0;
  const path: Vec3[] = [];
  for (let i = 0; i < pathXY.length; i++) {
    const p = pathXY[i]!;
    if (i > 0) cumDist += dist2(pathXY[i - 1]!, p);
    path.push({ x: p.x, y: p.y, z: Number((startInvertZ - cumDist * slope).toFixed(4)) });
  }
  const endInvertZ = path[path.length - 1]?.z ?? startInvertZ;
  return { path, slope, endInvertZ, lengthM: Number(cumDist.toFixed(3)) };
}

/** P3: Discharge-unit drainage sizing & loading-unit water sizing (editable, flagged verify). */
export function sizeDrainagePipeMm(dischargeUnits: number): { diameterMm: number; minSlope: number; note: string } {
  if (dischargeUnits <= 10) return { diameterMm: 50, minSlope: 1 / 40, note: VERIFY_NOTE };
  if (dischargeUnits <= 60) return { diameterMm: 110, minSlope: 1 / 40, note: VERIFY_NOTE };
  return { diameterMm: 150, minSlope: 1 / 60, note: VERIFY_NOTE };
}

export function sizeWaterPipeMm(loadingUnits: number): { diameterMm: number; note: string } {
  if (loadingUnits <= 6) return { diameterMm: 20, note: VERIFY_NOTE };
  if (loadingUnits <= 20) return { diameterMm: 25, note: VERIFY_NOTE };
  if (loadingUnits <= 60) return { diameterMm: 32, note: VERIFY_NOTE };
  return { diameterMm: 50, note: VERIFY_NOTE };
}

export function sizeDuctDiameterMm(airflowLs: number, maxVelocityMs = 5.0): { diameterMm: number; note: string } {
  const areaM2 = Math.max(0.005, airflowLs / 1000 / maxVelocityMs);
  const rawMm = Math.sqrt((4 * areaM2) / Math.PI) * 1000;
  const standard = [100, 125, 150, 200, 250, 315, 400, 500, 630];
  const diameterMm = standard.find((d) => d >= rawMm) ?? Math.ceil(rawMm / 50) * 50;
  return { diameterMm, note: VERIFY_NOTE };
}

export interface MepClash {
  mepId: Id;
  structuralId: Id;
  clearanceM: number;
}

/** P5: Detect clashes between MEP segments and structural beams/columns/slabs/walls. */
export function detectMepClashes(model: BIMModel, clearanceM = 0.025): MepClash[] {
  const clashes: MepClash[] = [];
  const mepSegs = model.elements.filter((e): e is MepSegmentElement => e.kind === 'mep_segment');
  const struct = model.elements.filter(
    (e) => e.kind === 'beam' || e.kind === 'column' || e.kind === 'slab' || e.kind === 'wall',
  );
  const storeyElev = new Map(model.storeys.map((s) => [s.id, s.elevation]));

  const boxOf = (e: typeof struct[number]): { b: Box2; z0: number; z1: number } | null => {
    const zBase = storeyElev.get(e.storeyId) ?? 0;
    if (e.kind === 'beam') {
      const z1 = zBase + (e.topZ ?? e.elevation ?? 3);
      return {
        b: {
          min: { x: Math.min(e.start.x, e.end.x) - e.width / 2, y: Math.min(e.start.y, e.end.y) - e.width / 2 },
          max: { x: Math.max(e.start.x, e.end.x) + e.width / 2, y: Math.max(e.start.y, e.end.y) + e.width / 2 },
        },
        z0: z1 - e.depth,
        z1,
      };
    }
    if (e.kind === 'column') {
      return {
        b: {
          min: { x: e.position.x - e.width / 2, y: e.position.y - e.depth / 2 },
          max: { x: e.position.x + e.width / 2, y: e.position.y + e.depth / 2 },
        },
        z0: zBase + e.baseOffset,
        z1: zBase + e.baseOffset + e.height,
      };
    }
    if (e.kind === 'slab' && e.boundary.length >= 3) {
      const xs = e.boundary.map((p) => p.x), ys = e.boundary.map((p) => p.y);
      const z1 = zBase + (e.topZ ?? e.elevation ?? 0);
      return {
        b: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } },
        z0: z1 - e.thickness,
        z1,
      };
    }
    return null;
  };

  for (const seg of mepSegs) {
    if (seg.path.length < 2) continue;
    const r = (seg.diameter || 0.05) / 2 + clearanceM;
    const xs = seg.path.map((p) => p.x), ys = seg.path.map((p) => p.y), zs = seg.path.map((p) => p.z);
    const sx0 = Math.min(...xs) - r, sx1 = Math.max(...xs) + r;
    const sy0 = Math.min(...ys) - r, sy1 = Math.max(...ys) + r;
    const sz0 = Math.min(...zs) - r, sz1 = Math.max(...zs) + r;

    for (const st of struct) {
      const bx = boxOf(st);
      if (!bx) continue;
      if (sx0 <= bx.b.max.x && sx1 >= bx.b.min.x && sy0 <= bx.b.max.y && sy1 >= bx.b.min.y && sz0 <= bx.z1 && sz1 >= bx.z0) {
        clashes.push({ mepId: seg.id, structuralId: st.id, clearanceM });
      }
    }
  }
  return clashes;
}

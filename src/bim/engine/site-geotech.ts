import type {
  BoreholeLabTest,
  BoreholeLayer,
  BoreholeLog,
  BoreholeSample,
  GroundwaterObs,
  Id,
  SiteBorehole,
  SiteModel,
  SptReading,
} from './bim-contract';

export interface BoreholeProfileResult {
  borehole: SiteBorehole;
  log?: BoreholeLog;
  layers: BoreholeLayer[];
  spt: SptReading[];
  samples: BoreholeSample[];
  labTests: BoreholeLabTest[];
  gwObs: GroundwaterObs[];
}

export interface DesignSoilParamsResult {
  gamma: number;
  gammaSat: number;
  cPrime: number;
  phiPrime: number;
  cu: number;
  E: number;
  gwtDepthM: number | null;
  method: 'borehole' | 'nearest' | 'idw';
  boreholeIds: Id[];
  layerIds: Id[];
  assumptions: string[];
}

export interface CharacteristicValueResult {
  value: number;
  n: number;
  mean: number;
  min: number;
  max: number;
  stdDev: number;
  spread: number;
  mode: 'mean' | 'lower-bound' | 'user-selected';
  note: string;
}

export function getBoreholeProfile(site: SiteModel | undefined, boreholeId: Id): BoreholeProfileResult | null {
  if (!site) return null;
  const bh = site.boreholes.find(b => b.id === boreholeId);
  if (!bh) return null;
  const log = site.geotech?.logs.find(l => l.boreholeId === boreholeId);
  return {
    borehole: bh,
    log,
    layers: log?.layers ?? [],
    spt: log?.spt ?? [],
    samples: log?.samples ?? [],
    labTests: log?.labTests ?? [],
    gwObs: log?.gwObs ?? [],
  };
}

function layerAtDepth(layers: ReadonlyArray<BoreholeLayer>, depthM: number): BoreholeLayer | undefined {
  return layers.find(l => depthM >= l.fromM && depthM <= l.toM) ?? layers[layers.length - 1];
}

function latestGwtForBorehole(bh: SiteBorehole, log?: BoreholeLog): number | null {
  if (log && log.gwObs.length > 0) {
    const sorted = [...log.gwObs].sort((a, b) => b.date.localeCompare(a.date));
    if (Number.isFinite(sorted[0]!.depthM)) return sorted[0]!.depthM;
  }
  return typeof bh.gwtDepth === 'number' && Number.isFinite(bh.gwtDepth) ? bh.gwtDepth : null;
}

export function getGwtDepth(
  site: SiteModel | undefined,
  e: number,
  n: number,
  method: 'nearest' | 'idw' = 'idw',
): { gwtDepthM: number | null; method: 'nearest' | 'idw'; boreholeIds: Id[]; assumptions: string[] } {
  if (!site || !site.boreholes.length) {
    return { gwtDepthM: null, method, boreholeIds: [], assumptions: ['No boreholes available'] };
  }
  const items: Array<{ id: Id; dist: number; depth: number }> = [];
  for (const bh of site.boreholes) {
    const log = site.geotech?.logs.find(l => l.boreholeId === bh.id);
    const d = latestGwtForBorehole(bh, log);
    if (d !== null) {
      items.push({ id: bh.id, dist: Math.hypot(bh.e - e, bh.n - n), depth: d });
    }
  }
  if (!items.length) {
    return { gwtDepthM: null, method, boreholeIds: [], assumptions: ['No groundwater observations recorded'] };
  }
  items.sort((a, b) => a.dist - b.dist);
  if (method === 'nearest' || items[0]!.dist < 1e-6) {
    return {
      gwtDepthM: items[0]!.depth,
      method: 'nearest',
      boreholeIds: [items[0]!.id],
      assumptions: [`GWT taken from nearest borehole ${items[0]!.id} (dist=${items[0]!.dist.toFixed(2)} m)`],
    };
  }
  let wSum = 0, valSum = 0;
  for (const it of items) {
    const w = 1 / (it.dist * it.dist);
    wSum += w;
    valSum += w * it.depth;
  }
  return {
    gwtDepthM: valSum / wSum,
    method: 'idw',
    boreholeIds: items.map(i => i.id),
    assumptions: [`IDW (p=2) across ${items.length} borehole(s)`],
  };
}

const TOPSOIL_RE = /topsoil|made[- ]?ground|vegetable|fill|organic/i;

export function getTopsoilThickness(
  site: SiteModel | undefined,
  e: number,
  n: number,
  method: 'nearest' | 'idw' = 'idw',
): { thicknessM: number; method: 'nearest' | 'idw'; boreholeIds: Id[]; assumptions: string[] } {
  if (!site || !site.boreholes.length || !site.geotech?.logs.length) {
    return { thicknessM: 0, method, boreholeIds: [], assumptions: ['No borehole logs available for topsoil'] };
  }
  const items: Array<{ id: Id; dist: number; thickness: number }> = [];
  for (const bh of site.boreholes) {
    const log = site.geotech.logs.find(l => l.boreholeId === bh.id);
    if (!log || !log.layers.length) continue;
    const first = [...log.layers].sort((a, b) => a.fromM - b.fromM)[0]!;
    const thickness = TOPSOIL_RE.test(first.description) ? Math.max(0, first.toM - first.fromM) : 0;
    items.push({ id: bh.id, dist: Math.hypot(bh.e - e, bh.n - n), thickness });
  }
  if (!items.length) {
    return { thicknessM: 0, method, boreholeIds: [], assumptions: ['No topsoil/made-ground layers in logs'] };
  }
  items.sort((a, b) => a.dist - b.dist);
  if (method === 'nearest' || items[0]!.dist < 1e-6) {
    return {
      thicknessM: items[0]!.thickness,
      method: 'nearest',
      boreholeIds: [items[0]!.id],
      assumptions: [`Topsoil thickness from first matching layer in ${items[0]!.id}`],
    };
  }
  let wSum = 0, valSum = 0;
  for (const it of items) {
    const w = 1 / (it.dist * it.dist);
    wSum += w;
    valSum += w * it.thickness;
  }
  return {
    thicknessM: valSum / wSum,
    method: 'idw',
    boreholeIds: items.map(i => i.id),
    assumptions: [`IDW (p=2) of first topsoil/made-ground layer across ${items.length} borehole(s)`],
  };
}

export function getDesignSoilParams(
  site: SiteModel | undefined,
  query: { boreholeId?: Id; e?: number; n?: number; depthM?: number; method?: 'nearest' | 'idw' },
): DesignSoilParamsResult | null {
  if (!site || !site.boreholes.length || !site.geotech?.logs.length) return null;
  const depthM = query.depthM ?? 1.5;

  if (query.boreholeId) {
    const prof = getBoreholeProfile(site, query.boreholeId);
    if (!prof || !prof.layers.length) return null;
    const layer = layerAtDepth(prof.layers, depthM);
    if (!layer?.params) return null;
    return {
      gamma: layer.params.gamma ?? 18,
      gammaSat: layer.params.gammaSat ?? 20,
      cPrime: layer.params.cPrime ?? 0,
      phiPrime: layer.params.phiPrime ?? 30,
      cu: layer.params.cu ?? 0,
      E: layer.params.E ?? 15000,
      gwtDepthM: latestGwtForBorehole(prof.borehole, prof.log),
      method: 'borehole',
      boreholeIds: [prof.borehole.id],
      layerIds: [layer.id],
      assumptions: [`Direct lookup from ${prof.borehole.id} layer ${layer.id} at ${depthM} m`],
    };
  }

  const qe = query.e ?? 0;
  const qn = query.n ?? 0;
  const method = query.method ?? 'idw';
  const entries: Array<{ bhId: Id; layerId: Id; dist: number; p: NonNullable<BoreholeLayer['params']> }> = [];
  for (const bh of site.boreholes) {
    const log = site.geotech.logs.find(l => l.boreholeId === bh.id);
    if (!log || !log.layers.length) continue;
    const lay = layerAtDepth(log.layers, depthM);
    if (!lay?.params) continue;
    entries.push({ bhId: bh.id, layerId: lay.id, dist: Math.hypot(bh.e - qe, bh.n - qn), p: lay.params });
  }
  if (!entries.length) return null;
  entries.sort((a, b) => a.dist - b.dist);

  const gwt = getGwtDepth(site, qe, qn, method);
  if (method === 'nearest' || entries[0]!.dist < 1e-6) {
    const top = entries[0]!;
    return {
      gamma: top.p.gamma ?? 18,
      gammaSat: top.p.gammaSat ?? 20,
      cPrime: top.p.cPrime ?? 0,
      phiPrime: top.p.phiPrime ?? 30,
      cu: top.p.cu ?? 0,
      E: top.p.E ?? 15000,
      gwtDepthM: gwt.gwtDepthM,
      method: 'nearest',
      boreholeIds: [top.bhId],
      layerIds: [top.layerId],
      assumptions: [`Nearest borehole ${top.bhId} (dist=${top.dist.toFixed(2)} m) at depth ${depthM} m`],
    };
  }

  let wSum = 0, gamma = 0, gammaSat = 0, cPrime = 0, phiPrime = 0, cu = 0, E = 0;
  for (const ent of entries) {
    const w = 1 / (ent.dist * ent.dist);
    wSum += w;
    gamma += w * (ent.p.gamma ?? 18);
    gammaSat += w * (ent.p.gammaSat ?? 20);
    cPrime += w * (ent.p.cPrime ?? 0);
    phiPrime += w * (ent.p.phiPrime ?? 30);
    cu += w * (ent.p.cu ?? 0);
    E += w * (ent.p.E ?? 15000);
  }
  return {
    gamma: gamma / wSum,
    gammaSat: gammaSat / wSum,
    cPrime: cPrime / wSum,
    phiPrime: phiPrime / wSum,
    cu: cu / wSum,
    E: E / wSum,
    gwtDepthM: gwt.gwtDepthM,
    method: 'idw',
    boreholeIds: entries.map(x => x.bhId),
    layerIds: entries.map(x => x.layerId),
    assumptions: [`IDW (p=2) across ${entries.length} borehole(s) at depth ${depthM} m`],
  };
}

export function computeCharacteristicValue(
  values: ReadonlyArray<number>,
  mode: 'mean' | 'lower-bound' | 'user-selected' = 'lower-bound',
  userValue?: number,
): CharacteristicValueResult {
  const valid = values.filter(v => Number.isFinite(v));
  if (!valid.length) {
    return { value: userValue ?? 0, n: 0, mean: 0, min: 0, max: 0, stdDev: 0, spread: 0, mode, note: 'No sample values' };
  }
  const n = valid.length;
  const mean = valid.reduce((a, b) => a + b, 0) / n;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const spread = max - min;
  const variance = n > 1 ? valid.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  let value = mean;
  let note = `Mean of n=${n} values`;
  if (mode === 'lower-bound') {
    value = n > 1 ? Math.max(min, mean - 0.5 * stdDev) : mean;
    note = `Lower-bound (mean - 0.5*SD, n=${n}, spread=${spread.toFixed(2)})`;
  } else if (mode === 'user-selected' && typeof userValue === 'number' && Number.isFinite(userValue)) {
    value = userValue;
    note = `Engineer-selected override (sample n=${n}, mean=${mean.toFixed(2)})`;
  }
  return { value, n, mean, min, max, stdDev, spread, mode, note };
}

/** Call existing backend /soil/bearing/calculate (bearing__setlement.py) — no reimplementation. */
export async function computeAllowableBearingViaBackend(
  apiBase: string,
  params: { cPrime: number; phiPrime: number; gamma: number },
  footing: { width: number; depth: number; shape?: 'strip' | 'square' | 'circular'; factorOfSafety?: number; method?: 'terzaghi' | 'meyerhof' },
): Promise<{
  ultimateBearingKpa: number;
  allowableBearingKpa: number;
  bearingFactors: Record<string, number>;
  method: string;
  inputs: Record<string, unknown>;
}> {
  const payload = {
    cohesion: params.cPrime,
    friction_angle: params.phiPrime,
    unit_weight: params.gamma,
    width: footing.width,
    depth: footing.depth,
    shape: footing.shape ?? 'square',
    factor_of_safety: footing.factorOfSafety ?? 3.0,
    method: footing.method ?? 'meyerhof',
  };
  const res = await fetch(`${apiBase}/soil/bearing/calculate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Bearing backend error: ${res.status}`);
  const data = await res.json();
  return {
    ultimateBearingKpa: data.ultimate_bearing_capacity,
    allowableBearingKpa: data.allowable_bearing_capacity,
    bearingFactors: data.bearing_factors,
    method: data.method,
    inputs: payload,
  };
}

/** Interpreted 2D fence section along a polyline through nearby boreholes. */
export function buildFenceSection(
  site: SiteModel,
  polyline: ReadonlyArray<{ e: number; n: number }>,
  maxOffsetM = 25,
): {
  label: string;
  stations: Array<{ boreholeId: Id; chainageM: number; rl: number; layers: BoreholeLayer[] }>;
} {
  if (polyline.length < 2) return { label: 'interpreted', stations: [] };
  const stations: Array<{ boreholeId: Id; chainageM: number; rl: number; layers: BoreholeLayer[] }> = [];
  for (const bh of site.boreholes) {
    let bestChainage = 0;
    let bestDist = Infinity;
    let cum = 0;
    for (let i = 0; i + 1 < polyline.length; i++) {
      const a = polyline[i]!, b = polyline[i + 1]!;
      const dx = b.e - a.e, dy = b.n - a.n;
      const len2 = dx * dx + dy * dy;
      const len = Math.sqrt(len2);
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((bh.e - a.e) * dx + (bh.n - a.n) * dy) / len2)) : 0;
      const px = a.e + t * dx, py = a.n + t * dy;
      const d = Math.hypot(bh.e - px, bh.n - py);
      if (d < bestDist) {
        bestDist = d;
        bestChainage = cum + t * len;
      }
      cum += len;
    }
    if (bestDist <= maxOffsetM) {
      const log = site.geotech?.logs.find(l => l.boreholeId === bh.id);
      stations.push({ boreholeId: bh.id, chainageM: bestChainage, rl: bh.rl ?? 0, layers: log?.layers ?? [] });
    }
  }
  stations.sort((a, b) => a.chainageM - b.chainageM);
  return { label: 'interpreted', stations };
}

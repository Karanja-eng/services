import type {
  BIMStoreAPI,
  RawEntity,
  SitePlot,
  SitePlotVertex,
  SiteProvenance,
  SiteStation,
  SiteSurface,
  UnresolvedItem,
} from './bim-contract';
import { Commands, newId } from './bim-store';
import { parseDxf } from './dxf-reader';
import { isSimplePolygon } from './geom-poly';
import { transform } from './site-crs';
import { pointInSitePolygon } from './site-math';

export interface SiteLayerMappingConfig {
  boundaryLayers: RegExp[];
  spotLevelLayers: RegExp[];
  contourLayers: RegExp[];
}

export const DEFAULT_SITE_LAYER_CONFIG: SiteLayerMappingConfig = {
  boundaryLayers: [/BOUNDARY|PLOT|SITE/i],
  spotLevelLayers: [/SPOT|LEVEL|TOPO|BENCHMARK|^BM$|STATION/i],
  contourLayers: [/CONTOUR/i],
};

export interface SiteImportVerificationReport {
  duplicatePoints: Array<{ droppedId: string; keptId: string; e: number; n: number }>;
  rlOutliers: Array<{ id: string; rl: number; robustZ: number }>;
  boundaryClosureErrorM: number;
  boundarySelfIntersects: boolean;
  pointsOutsidePlot: string[];
  crsPlausible: boolean;
  warnings: string[];
  summary: {
    stationCount: number;
    plotVertexCount: number;
    unresolvedCount: number;
    duplicateCount: number;
    outlierCount: number;
    outsidePlotCount: number;
  };
}

export interface SiteImportResult {
  plot?: SitePlot;
  stations: SiteStation[];
  unresolved: UnresolvedItem[];
  verification: SiteImportVerificationReport;
  targetEpsg: number;
}

export interface CsvColumnMapping {
  e: number;
  n: number;
  rl: number;
  name?: number;
  code?: number;
}

const matchesAny = (layer: string, patterns: RegExp[]) => patterns.some(re => re.test(layer));

function checkCrsPlausibility(
  pts: Array<{ e: number; n: number }>,
  epsg: number,
): { plausible: boolean; warning?: string } {
  if (!pts.length) return { plausible: true };
  const isGeo = epsg === 4326 || epsg === 4210;
  for (const p of pts) {
    if (isGeo) {
      if (p.e < -180 || p.e > 180 || p.n < -90 || p.n > 90) {
        return { plausible: false, warning: `Coordinates (${p.e}, ${p.n}) outside geographic deg range for EPSG:${epsg}` };
      }
    } else if (epsg === 21036 || epsg === 21037 || epsg === 32736 || epsg === 32737) {
      if (p.e < 100000 || p.e > 900000 || p.n < 0 || p.n > 10000000) {
        return { plausible: false, warning: `Coordinates (${p.e}, ${p.n}) outside expected UTM range for EPSG:${epsg}` };
      }
    }
  }
  return { plausible: true };
}

export function verifySiteImport(
  stations: ReadonlyArray<SiteStation>,
  plot: SitePlot | undefined,
  unresolvedCount: number,
  targetEpsg: number,
  dupTol = 0.001,
): SiteImportVerificationReport {
  const warnings: string[] = [];

  // Duplicate check
  const duplicatePoints: SiteImportVerificationReport['duplicatePoints'] = [];
  const unique: SiteStation[] = [];
  const buckets = new Map<string, number>();
  const inv = 1 / Math.max(1e-6, dupTol);
  for (const st of stations) {
    const bx = Math.round(st.e * inv);
    const by = Math.round(st.n * inv);
    let hitIdx: number | undefined;
    for (let dx = -1; dx <= 1 && hitIdx === undefined; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const k = buckets.get(`${bx + dx}:${by + dy}`);
        if (k !== undefined && Math.hypot(st.e - unique[k]!.e, st.n - unique[k]!.n) <= dupTol) {
          hitIdx = k;
          break;
        }
      }
    }
    if (hitIdx !== undefined) {
      duplicatePoints.push({ droppedId: st.id, keptId: unique[hitIdx]!.id, e: st.e, n: st.n });
    } else {
      buckets.set(`${bx}:${by}`, unique.length);
      unique.push(st);
    }
  }
  if (duplicatePoints.length) warnings.push(`${duplicatePoints.length} duplicate/near-duplicate point(s) detected`);

  // Robust z-score for RL outliers
  const rlStations = stations.filter((s): s is SiteStation & { rl: number } => typeof s.rl === 'number' && Number.isFinite(s.rl));
  const rlOutliers: SiteImportVerificationReport['rlOutliers'] = [];
  if (rlStations.length >= 4) {
    const sorted = rlStations.map(s => s.rl).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    const devs = sorted.map(v => Math.abs(v - median)).sort((a, b) => a - b);
    const mad = devs.length % 2 ? devs[mid]! : (devs[mid - 1]! + devs[mid]!) / 2;
    if (mad > 1e-9) {
      for (const s of rlStations) {
        const z = (0.6745 * (s.rl - median)) / mad;
        if (Math.abs(z) > 3.5) {
          rlOutliers.push({ id: s.id, rl: s.rl, robustZ: Math.round(z * 100) / 100 });
        }
      }
    }
  }
  if (rlOutliers.length) warnings.push(`${rlOutliers.length} RL outlier(s) flagged (|robust z| > 3.5)`);

  // Boundary closure & self-intersection
  let boundaryClosureErrorM = 0;
  let boundarySelfIntersects = false;
  if (plot && plot.vertices.length >= 3) {
    const ring = plot.vertices.map(v => ({ x: v.e, y: v.n }));
    boundarySelfIntersects = !isSimplePolygon(ring);
    if (boundarySelfIntersects) warnings.push('Plot boundary is self-intersecting or degenerate');
  }

  // Points outside plot
  const pointsOutsidePlot: string[] = [];
  if (plot && plot.vertices.length >= 3) {
    for (const st of stations) {
      if (pointInSitePolygon({ e: st.e, n: st.n }, plot.vertices) === 'out') {
        pointsOutsidePlot.push(st.id);
      }
    }
    if (pointsOutsidePlot.length) warnings.push(`${pointsOutsidePlot.length} station(s) fall outside plot boundary`);
  }

  // CRS plausibility
  const allPts = [
    ...stations.map(s => ({ e: s.e, n: s.n })),
    ...(plot?.vertices.map(v => ({ e: v.e, n: v.n })) ?? []),
  ];
  const crsCheck = checkCrsPlausibility(allPts, targetEpsg);
  if (!crsCheck.plausible && crsCheck.warning) warnings.push(crsCheck.warning);

  return {
    duplicatePoints,
    rlOutliers,
    boundaryClosureErrorM,
    boundarySelfIntersects,
    pointsOutsidePlot,
    crsPlausible: crsCheck.plausible,
    warnings,
    summary: {
      stationCount: stations.length,
      plotVertexCount: plot?.vertices.length ?? 0,
      unresolvedCount,
      duplicateCount: duplicatePoints.length,
      outlierCount: rlOutliers.length,
      outsidePlotCount: pointsOutsidePlot.length,
    },
  };
}

/**
 * (a) Parse DXF text into SiteModel candidates + verification report (does NOT mutate store).
 */
export function importSiteFromDxf(
  dxfText: string,
  options: {
    targetEpsg?: number;
    layerConfig?: SiteLayerMappingConfig;
    unitScaleToMetres?: number;
    provenance?: SiteProvenance;
  } = {},
): SiteImportResult {
  const targetEpsg = options.targetEpsg ?? 32737;
  const cfg = options.layerConfig ?? DEFAULT_SITE_LAYER_CONFIG;
  const prov: SiteProvenance = options.provenance ?? 'imported';
  const { doc } = parseDxf(dxfText);
  const scale = options.unitScaleToMetres ?? doc.unitScaleToMetres ?? 1;

  let plot: SitePlot | undefined;
  const stations: SiteStation[] = [];
  const unresolved: UnresolvedItem[] = [];

  const pushUnresolved = (e: RawEntity, reason: string) => {
    unresolved.push({
      id: newId('unres'),
      handle: e.handle,
      layer: e.layer,
      reason,
      entities: [e],
      confidence: 0,
    });
  };

  for (const e of doc.entities) {
    if (e.space === 'paper') continue;
    const layer = e.layer || '0';

    if (matchesAny(layer, cfg.boundaryLayers) && (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE')) {
      if (e.closed && e.points.length >= 3 && !plot) {
        const vertices: SitePlotVertex[] = e.points.map((pt, idx) => ({
          id: newId(`pv${idx + 1}`),
          e: pt.x * scale,
          n: pt.y * scale,
          provenance: prov,
        }));
        plot = { id: newId('plot'), vertices, provenance: prov };
      } else {
        pushUnresolved(e, 'Boundary polyline not closed or duplicate plot');
      }
      continue;
    }

    if (matchesAny(layer, cfg.contourLayers)) {
      if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
        const z = e.elevation * scale;
        if (Number.isFinite(z) && e.points.length >= 2) {
          e.points.forEach((pt, idx) => {
            stations.push({
              id: newId('st'),
              name: `C_${e.handle || 'L'}_${idx + 1}`,
              e: pt.x * scale,
              n: pt.y * scale,
              rl: z,
              kind: 'spot',
              provenance: prov,
            });
          });
        } else {
          pushUnresolved(e, 'Contour polyline missing elevation');
        }
        continue;
      }
      if (e.type === 'POLYLINE3D') {
        e.points.forEach((pt, idx) => {
          stations.push({
            id: newId('st'),
            name: `C3D_${e.handle || 'L'}_${idx + 1}`,
            e: pt.x * scale,
            n: pt.y * scale,
            rl: pt.z * scale,
            kind: 'spot',
            provenance: prov,
          });
        });
        continue;
      }
    }

    if (matchesAny(layer, cfg.spotLevelLayers)) {
      if (e.type === 'POINT') {
        stations.push({
          id: newId('st'),
          name: `SP_${e.handle || stations.length + 1}`,
          e: e.position.x * scale,
          n: e.position.y * scale,
          rl: e.position.z * scale,
          kind: 'spot',
          provenance: prov,
        });
        continue;
      }
      if (e.type === 'INSERT') {
        stations.push({
          id: newId('st'),
          name: e.attribs.NAME || e.attribs.PT || e.blockName || `INS_${stations.length + 1}`,
          e: e.position.x * scale,
          n: e.position.y * scale,
          rl: e.position.z * scale,
          kind: 'spot',
          provenance: prov,
        });
        continue;
      }
      if (e.type === 'TEXT' || e.type === 'MTEXT') {
        const parsedRl = parseFloat(String(e.content ?? e.text ?? '').replace(/[^\d.+\-]/g, ''));
        if (Number.isFinite(parsedRl)) {
          stations.push({
            id: newId('st'),
            name: `TXT_${e.handle || stations.length + 1}`,
            e: e.position.x * scale,
            n: e.position.y * scale,
            rl: parsedRl,
            kind: 'spot',
            provenance: prov,
          });
        } else {
          pushUnresolved(e, 'Spot-level text does not contain a numeric RL');
        }
        continue;
      }
    }

    pushUnresolved(e, `Unmatched site entity on layer "${layer}"`);
  }

  const verification = verifySiteImport(stations, plot, unresolved.length, targetEpsg);
  return { plot, stations, unresolved, verification, targetEpsg };
}

export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find(l => l.trim().length > 0) ?? '';
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = 0;
  for (const d of candidates) {
    const c = firstLine.split(d).length - 1;
    if (c > bestCount) {
      bestCount = c;
      best = d;
    }
  }
  return bestCount > 0 ? best : ',';
}

/**
 * (b) Parse CSV/TXT survey points with delimiter detection, column mapping, and CRS transform.
 */
export function importSiteFromCsv(
  csvText: string,
  options: {
    sourceEpsg?: number;
    targetEpsg?: number;
    columns?: CsvColumnMapping;
    delimiter?: string;
    hasHeader?: boolean;
    provenance?: SiteProvenance;
    plot?: SitePlot;
  } = {},
): SiteImportResult {
  const sourceEpsg = options.sourceEpsg ?? 32737;
  const targetEpsg = options.targetEpsg ?? sourceEpsg;
  const prov: SiteProvenance = options.provenance ?? 'imported';
  const delimiter = options.delimiter ?? detectDelimiter(csvText);
  const lines = csvText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) {
    return {
      stations: [],
      unresolved: [],
      verification: verifySiteImport([], options.plot, 0, targetEpsg),
      targetEpsg,
    };
  }

  const firstCells = lines[0]!.split(delimiter).map(s => s.trim().toLowerCase());
  const looksLikeHeader = options.hasHeader ?? firstCells.some(c => /[a-z]/i.test(c) && !/^[+-]?\d/.test(c));
  let cols: CsvColumnMapping = options.columns ?? { e: 0, n: 1, rl: 2 };
  if (!options.columns && looksLikeHeader) {
    const find = (re: RegExp, fb: number) => {
      const idx = firstCells.findIndex(c => re.test(c));
      return idx >= 0 ? idx : fb;
    };
    const nameIdx = firstCells.findIndex(c => /^(name|id|pt|point|station|code)$/i.test(c));
    cols = {
      e: find(/^(e|easting|x|lon|long|longitude)$/i, 0),
      n: find(/^(n|northing|y|lat|latitude)$/i, 1),
      rl: find(/^(rl|z|elev|elevation|height|h)$/i, 2),
      ...(nameIdx >= 0 ? { name: nameIdx } : {}),
    };
  }

  const startRow = looksLikeHeader ? 1 : 0;
  const stations: SiteStation[] = [];
  for (let i = startRow; i < lines.length; i++) {
    const parts = lines[i]!.split(delimiter).map(s => s.trim());
    const rawE = parseFloat(parts[cols.e] ?? '');
    const rawN = parseFloat(parts[cols.n] ?? '');
    const rawRl = parseFloat(parts[cols.rl] ?? '');
    if (!Number.isFinite(rawE) || !Number.isFinite(rawN)) continue;
    const projected = sourceEpsg === targetEpsg ? { e: rawE, n: rawN } : transform({ e: rawE, n: rawN }, sourceEpsg, targetEpsg);
    const ptName = cols.name !== undefined && parts[cols.name] ? parts[cols.name]! : `PT_${i - startRow + 1}`;
    stations.push({
      id: newId('st'),
      name: ptName,
      e: projected.e,
      n: projected.n,
      ...(Number.isFinite(rawRl) ? { rl: rawRl } : {}),
      kind: 'spot',
      provenance: prov,
    });
  }

  const verification = verifySiteImport(stations, options.plot, 0, targetEpsg);
  return {
    ...(options.plot ? { plot: options.plot } : {}),
    stations,
    unresolved: [],
    verification,
    targetEpsg,
  };
}

/**
 * Commit a verified SiteImportResult to BIMStore in a single undoable Command.
 */
export function commitSiteImport(
  store: BIMStoreAPI,
  result: SiteImportResult,
  options: { createEgSurface?: boolean; contourIntervalM?: number; surfaceName?: string } = {},
): void {
  const cmds = [];
  const existingSite = store.getModel().site;
  if (!existingSite) {
    cmds.push(Commands.setSiteCrs({ horizontalEpsg: result.targetEpsg, verticalDatum: 'EGM96' }));
  }
  if (result.plot) {
    cmds.push(Commands.setPlot(result.plot));
  }
  for (const st of result.stations) {
    cmds.push(Commands.addStation(st));
  }
  if (result.unresolved.length) {
    const curUnresolved = store.getModel().unresolved;
    cmds.push(Commands.setUnresolved([...curUnresolved, ...result.unresolved]));
  }
  if (options.createEgSurface && result.stations.length >= 3) {
    const prevTerrain = existingSite?.terrain ?? {};
    const prevSurfaces = prevTerrain.surfaces ?? [];
    const surfId = prevTerrain.egSurfaceId ?? newId('surf_eg');
    const newSurface: SiteSurface = {
      id: surfId,
      name: options.surfaceName ?? 'Existing Ground (EG)',
      kind: 'EG',
      stationIds: result.stations.filter(s => typeof s.rl === 'number').map(s => s.id),
      ...(result.plot ? { boundaryPlotId: result.plot.id } : {}),
      provenance: result.stations[0]?.provenance ?? 'imported',
      contourIntervalM: options.contourIntervalM ?? 0.5,
    };
    const nextSurfaces = [...prevSurfaces.filter(s => s.id !== surfId), newSurface];
    cmds.push(
      Commands.setSiteTerrain({
        ...prevTerrain,
        egSurfaceId: surfId,
        surfaces: nextSurfaces,
      }),
    );
  }
  if (cmds.length) {
    store.execute(Commands.composite(cmds, 'Import site survey'));
  }
}

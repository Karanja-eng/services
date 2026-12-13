import type { BIMStoreAPI, Id, SitePlot, SiteStation } from './bim-contract';
import { Commands, newId } from './bim-store';
import { importSiteFromCsv, type SiteImportVerificationReport } from './site-import';
import { pointInSitePolygon, setbackOffset } from './site-math';

export interface SurveyGridOptions {
  plot: SitePlot;
  spacingE: number;
  spacingN: number;
  rotationDeg?: number;
  originMode?: 'plotMinCorner' | 'custom';
  customOrigin?: { e: number; n: number };
  inset?: number;
  includeBoundaryVertices?: boolean;
  clipToPlot?: boolean;
}

function rowLabel(idx: number): string {
  let n = idx;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/**
 * Generate a survey setting-out / spot-level grid over a plot boundary.
 * Provenance is inherited from `plot.provenance` (never auto-upgraded).
 */
export function generateSurveyGrid(opts: SurveyGridOptions): SiteStation[] {
  const { plot, spacingE, spacingN } = opts;
  if (!plot || plot.vertices.length < 3) {
    throw new Error('A valid plot with at least 3 vertices is required');
  }
  if (!(spacingE > 0) || !(spacingN > 0)) {
    throw new Error('Grid spacings spacingE and spacingN must be positive');
  }

  const clipToPlot = opts.clipToPlot ?? true;
  const inset = Math.max(0, opts.inset ?? 0);
  const rotRad = ((opts.rotationDeg ?? 0) * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  const clipPoly =
    inset > 0
      ? setbackOffset(plot.vertices, inset)
      : plot.vertices.map(v => ({ e: v.e, n: v.n }));

  if (clipToPlot && clipPoly.length < 3) return [];

  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
  for (const v of plot.vertices) {
    if (v.e < minE) minE = v.e;
    if (v.e > maxE) maxE = v.e;
    if (v.n < minN) minN = v.n;
    if (v.n > maxN) maxN = v.n;
  }

  const origin =
    opts.originMode === 'custom' && opts.customOrigin
      ? opts.customOrigin
      : { e: minE, n: minN };

  // Project plot vertices into rotated grid frame to determine u/v bounds
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const v of plot.vertices) {
    const de = v.e - origin.e;
    const dn = v.n - origin.n;
    const u = de * cosR + dn * sinR;
    const vCoord = -de * sinR + dn * cosR;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (vCoord < minV) minV = vCoord;
    if (vCoord > maxV) maxV = vCoord;
  }

  const startU = Math.floor(minU / spacingE) * spacingE;
  const startV = Math.floor(minV / spacingN) * spacingN;
  const cols = Math.floor((maxU - startU) / spacingE) + 1;
  const rows = Math.floor((maxV - startV) / spacingN) + 1;

  const stations: SiteStation[] = [];
  for (let r = 0; r < rows; r++) {
    const vCoord = startV + r * spacingN;
    const rName = rowLabel(r);
    for (let c = 0; c < cols; c++) {
      const u = startU + c * spacingE;
      const e = origin.e + u * cosR - vCoord * sinR;
      const n = origin.n + u * sinR + vCoord * cosR;
      if (clipToPlot && pointInSitePolygon({ e, n }, clipPoly) === 'out') {
        continue;
      }
      const label = `${rName}${c + 1}`;
      stations.push({
        id: newId(`grid_${label}`),
        name: label,
        e,
        n,
        kind: 'grid',
        provenance: plot.provenance,
      });
    }
  }

  if (opts.includeBoundaryVertices) {
    plot.vertices.forEach((v, idx) => {
      stations.push({
        id: newId('grid_bv'),
        name: v.id || `BV${idx + 1}`,
        e: v.e,
        n: v.n,
        kind: 'grid',
        provenance: v.provenance,
      });
    });
  }

  return stations;
}

/** Promote selected stations to 'control' or 'benchmark' kind (preserving provenance). */
export function promoteStationsKind(
  store: BIMStoreAPI,
  stationIds: ReadonlyArray<Id>,
  kind: 'control' | 'benchmark',
): void {
  const cmds = stationIds.map(id => Commands.updateStation(id, { kind }));
  if (cmds.length) store.execute(Commands.composite(cmds, `Mark stations as ${kind}`));
}

/**
 * Import measured RLs from CSV and update matching existing stations (by name or nearest E/N)
 * or add new stations if unmatched, via one undoable Command.
 */
export function importMeasuredRls(
  store: BIMStoreAPI,
  csvText: string,
  options: { sourceEpsg?: number; matchToleranceM?: number; addUnmatched?: boolean } = {},
): { verification: SiteImportVerificationReport; updatedCount: number; addedCount: number } {
  const site = store.getModel().site;
  const targetEpsg = site?.crs?.horizontalEpsg ?? options.sourceEpsg ?? 32737;
  const parsed = importSiteFromCsv(csvText, {
    sourceEpsg: options.sourceEpsg ?? targetEpsg,
    targetEpsg,
    plot: site?.plot,
    provenance: 'field-verified',
  });

  const tol = options.matchToleranceM ?? 0.05;
  const existing = site?.stations ?? [];
  const cmds = [];
  let updatedCount = 0;
  let addedCount = 0;

  for (const imp of parsed.stations) {
    if (typeof imp.rl !== 'number' || !Number.isFinite(imp.rl)) continue;
    let match = existing.find(s => s.name && s.name === imp.name);
    if (!match) {
      match = existing.find(s => Math.hypot(s.e - imp.e, s.n - imp.n) <= tol);
    }
    if (match) {
      cmds.push(Commands.updateStation(match.id, { rl: imp.rl, provenance: 'field-verified' }));
      updatedCount += 1;
    } else if (options.addUnmatched ?? true) {
      cmds.push(Commands.addStation(imp));
      addedCount += 1;
    }
  }

  if (cmds.length) {
    store.execute(Commands.composite(cmds, 'Import measured RLs'));
  }

  return { verification: parsed.verification, updatedCount, addedCount };
}

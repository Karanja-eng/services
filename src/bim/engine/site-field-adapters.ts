import type { SiteProvenance, SiteStation } from './bim-contract';
import { newId } from './bim-store';

export interface LevellingRowLike {
  station: string;
  bs?: number | string | null;
  is?: number | string | null;
  is_reading?: number | string | null;
  fs?: number | string | null;
  rise?: number | string | null;
  fall?: number | string | null;
  rl?: number | string | null;
  remarks?: string;
}

export interface LevellingResultLike {
  rows: LevellingRowLike[];
  arithmetic_checks?: Record<string, number>;
  is_valid?: boolean;
}

export interface TraverseStationLike {
  station: string;
  bearing: number;
  distance: number;
  easting?: number | null;
  northing?: number | null;
}

export interface TraverseResultLike {
  stations: TraverseStationLike[];
  closure_error: number;
  relative_accuracy?: string;
}

export interface FieldAdapterOutput {
  stations: SiteStation[];
  provenance: SiteProvenance;
  warnings: string[];
}

/**
 * Convert LevellingResponse (surveying_backend.py) into SiteStation[].
 * Sets provenance='field-verified' only when arithmetic check `is_valid === true`.
 */
export function levellingToStations(
  result: LevellingResultLike,
  coordsByStation: Record<string, { e: number; n: number }> = {},
): FieldAdapterOutput {
  const passed = result.is_valid === true;
  const provenance: SiteProvenance = passed ? 'field-verified' : 'imported';
  const warnings: string[] = passed
    ? []
    : ['Levelling arithmetic check failed or unverified; stations marked imported'];

  const stations: SiteStation[] = [];
  result.rows.forEach((row, idx) => {
    const rlNum = typeof row.rl === 'number' ? row.rl : parseFloat(String(row.rl ?? ''));
    if (!Number.isFinite(rlNum)) return;
    const xy = coordsByStation[row.station] ?? { e: 0, n: 0 };
    stations.push({
      id: newId('lvl'),
      name: row.station || `LVL_${idx + 1}`,
      e: xy.e,
      n: xy.n,
      rl: rlNum,
      kind: idx === 0 ? 'benchmark' : 'observed',
      provenance,
    });
  });

  return { stations, provenance, warnings };
}

/**
 * Convert TraverseResponse (surveying_backend.py) into SiteStation[].
 * Sets provenance='field-verified' only when closure_error <= toleranceM.
 */
export function traverseToStations(
  result: TraverseResultLike,
  options: { toleranceM?: number } = {},
): FieldAdapterOutput {
  const tol = options.toleranceM ?? 0.05;
  const closure = result.closure_error;
  const passed = Number.isFinite(closure) && closure <= tol;
  const provenance: SiteProvenance = passed ? 'field-verified' : 'imported';
  const warnings: string[] = passed
    ? []
    : [`Traverse closure error (${closure} m) exceeds tolerance (${tol} m); stations marked imported`];

  const stations: SiteStation[] = [];
  result.stations.forEach((st, idx) => {
    if (typeof st.easting !== 'number' || typeof st.northing !== 'number') return;
    if (!Number.isFinite(st.easting) || !Number.isFinite(st.northing)) return;
    stations.push({
      id: newId('trv'),
      name: st.station || `TRV_${idx + 1}`,
      e: st.easting,
      n: st.northing,
      kind: 'control',
      provenance,
    });
  });

  return { stations, provenance, warnings };
}

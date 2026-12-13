export interface CorrelationPoint {
  n60: number;
  value: number;
}

export interface SptCorrelationTable {
  id: string;
  parameter: 'phiPrime' | 'cu' | 'E';
  unit: string;
  citation: string;
  validityRange: { minN60: number; maxN60: number };
  points: CorrelationPoint[];
}

export const INDICATIVE_WARNING = 'indicative – engineer to verify';

export const DEFAULT_SPT_CORRELATIONS: ReadonlyArray<SptCorrelationTable> = [
  {
    id: 'peck_phi_granular',
    parameter: 'phiPrime',
    unit: 'deg',
    citation: 'Peck, Hanson & Thornburn (1974), Foundation Engineering, 2nd Ed., Fig. 19.3 (granular soils)',
    validityRange: { minN60: 2, maxN60: 50 },
    points: [
      { n60: 2, value: 27 },
      { n60: 4, value: 28.5 },
      { n60: 10, value: 30 },
      { n60: 20, value: 33 },
      { n60: 30, value: 36 },
      { n60: 40, value: 38.5 },
      { n60: 50, value: 41 },
    ],
  },
  {
    id: 'stroud_cu_clay',
    parameter: 'cu',
    unit: 'kPa',
    citation: 'Stroud (1974), Proc. European Symp. on Penetration Testing, Stockholm (f1 = 4.5 kPa, medium plasticity clays)',
    validityRange: { minN60: 2, maxN60: 40 },
    points: [
      { n60: 2, value: 9 },
      { n60: 10, value: 45 },
      { n60: 20, value: 90 },
      { n60: 30, value: 135 },
      { n60: 40, value: 180 },
    ],
  },
  {
    id: 'bowles_E_sand',
    parameter: 'E',
    unit: 'kPa',
    citation: 'Bowles (1996), Foundation Analysis and Design, 5th Ed., Table 5-6 (normally consolidated sand: E = 500*(N+15))',
    validityRange: { minN60: 4, maxN60: 50 },
    points: [
      { n60: 4, value: 9500 },
      { n60: 10, value: 12500 },
      { n60: 20, value: 17500 },
      { n60: 30, value: 22500 },
      { n60: 50, value: 32500 },
    ],
  },
];

export interface SptCorrelationResult {
  parameter: SptCorrelationTable['parameter'];
  value: number;
  unit: string;
  outOfRange: boolean;
  citation: string;
  label: string;
}

/**
 * Linearly interpolate an SPT correlation table. Flags out-of-range N60
 * and always attaches the mandatory indicative warning + citation.
 */
export function interpolateSptCorrelation(table: SptCorrelationTable, n60: number): SptCorrelationResult {
  if (!Number.isFinite(n60) || n60 < 0) {
    throw new Error(`Invalid N60 value: ${n60}`);
  }
  const sorted = [...table.points].sort((a, b) => a.n60 - b.n60);
  if (!sorted.length) throw new Error(`Correlation table "${table.id}" has no points`);

  const outOfRange = n60 < table.validityRange.minN60 || n60 > table.validityRange.maxN60;
  let value: number;
  if (n60 <= sorted[0]!.n60) {
    value = sorted[0]!.value;
  } else if (n60 >= sorted[sorted.length - 1]!.n60) {
    value = sorted[sorted.length - 1]!.value;
  } else {
    value = sorted[0]!.value;
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i]!, b = sorted[i + 1]!;
      if (n60 >= a.n60 && n60 <= b.n60) {
        const t = (n60 - a.n60) / (b.n60 - a.n60);
        value = a.value + t * (b.value - a.value);
        break;
      }
    }
  }

  return {
    parameter: table.parameter,
    value,
    unit: table.unit,
    outOfRange,
    citation: table.citation,
    label: outOfRange
      ? `${INDICATIVE_WARNING} (N60=${n60} outside [${table.validityRange.minN60}, ${table.validityRange.maxN60}])`
      : INDICATIVE_WARNING,
  };
}

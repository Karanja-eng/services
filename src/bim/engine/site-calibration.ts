export interface HelmertControlPair {
  id: string;
  source: { e: number; n: number };
  target: { e: number; n: number };
}

export interface Helmert2DParams {
  a: number;
  b: number;
  tE: number;
  tN: number;
  scale: number;
  rotationDeg: number;
}

export interface CalibrationResidual2D {
  id: string;
  dE: number;
  dN: number;
  dist: number;
}

export interface HorizontalCalibrationResult {
  params: Helmert2DParams;
  residuals: CalibrationResidual2D[];
  rms: number;
  controlIds: string[];
  warnings: string[];
}

export interface VerticalBenchmarkPair {
  id: string;
  e: number;
  n: number;
  sourceRl: number;
  targetRl: number;
}

export interface VerticalCalibrationParams {
  mode: 'shift' | 'plane';
  originE: number;
  originN: number;
  shift: number;
  slopeE: number;
  slopeN: number;
}

export interface VerticalResidual {
  id: string;
  residual: number;
}

export interface VerticalCalibrationResult {
  params: VerticalCalibrationParams;
  residuals: VerticalResidual[];
  rms: number;
  controlIds: string[];
  warnings: string[];
}

/**
 * Solve 4-parameter 2D Helmert similarity transformation by least squares:
 *   E' = a*E - b*N + tE
 *   N' = b*E + a*N + tN
 * where a = scale * cos(theta), b = scale * sin(theta).
 */
export function solveHelmert2D(pairs: ReadonlyArray<HelmertControlPair>): HorizontalCalibrationResult {
  if (pairs.length < 2) {
    throw new Error('At least 2 control pairs are required for 2D Helmert calibration (>=3 recommended)');
  }

  let meanSe = 0, meanSn = 0, meanTe = 0, meanTn = 0;
  for (const p of pairs) {
    if (!Number.isFinite(p.source.e) || !Number.isFinite(p.source.n) || !Number.isFinite(p.target.e) || !Number.isFinite(p.target.n)) {
      throw new Error(`Invalid non-finite coordinates in control pair "${p.id}"`);
    }
    meanSe += p.source.e;
    meanSn += p.source.n;
    meanTe += p.target.e;
    meanTn += p.target.n;
  }
  meanSe /= pairs.length;
  meanSn /= pairs.length;
  meanTe /= pairs.length;
  meanTn /= pairs.length;

  let den = 0;
  let numA = 0;
  let numB = 0;
  for (const p of pairs) {
    const dSe = p.source.e - meanSe;
    const dSn = p.source.n - meanSn;
    const dTe = p.target.e - meanTe;
    const dTn = p.target.n - meanTn;
    den += dSe * dSe + dSn * dSn;
    numA += dSe * dTe + dSn * dTn;
    numB += dSe * dTn - dSn * dTe;
  }

  if (den <= 1e-12) {
    throw new Error('Degenerate control points: source points are coincident or have zero spread');
  }

  const a = numA / den;
  const b = numB / den;
  const scale = Math.hypot(a, b);
  if (scale <= 1e-12) {
    throw new Error('Degenerate control points: target points collapse to a single point (zero scale)');
  }

  const rotationDeg = (Math.atan2(b, a) * 180) / Math.PI;
  const tE = meanTe - (a * meanSe - b * meanSn);
  const tN = meanTn - (b * meanSe + a * meanSn);
  const params: Helmert2DParams = { a, b, tE, tN, scale, rotationDeg };

  const residuals: CalibrationResidual2D[] = [];
  let sumSq = 0;
  for (const p of pairs) {
    const pred = applyHelmert2D(p.source, params);
    const dE = pred.e - p.target.e;
    const dN = pred.n - p.target.n;
    const dist = Math.hypot(dE, dN);
    residuals.push({ id: p.id, dE, dN, dist });
    sumSq += dist * dist;
  }

  const rms = Math.sqrt(sumSq / pairs.length);
  const warnings: string[] = [];
  if (pairs.length < 3) {
    warnings.push('Fewer than 3 control pairs: zero redundancy; >=3 pairs recommended');
  }

  return {
    params,
    residuals,
    rms,
    controlIds: pairs.map(p => p.id),
    warnings,
  };
}

export function applyHelmert2D(pt: { e: number; n: number }, params: Helmert2DParams): { e: number; n: number } {
  return {
    e: params.a * pt.e - params.b * pt.n + params.tE,
    n: params.b * pt.e + params.a * pt.n + params.tN,
  };
}

export function invertHelmert2D(pt: { e: number; n: number }, params: Helmert2DParams): { e: number; n: number } {
  const det = params.a * params.a + params.b * params.b;
  if (det <= 1e-18) throw new Error('Singular Helmert transform');
  const de = pt.e - params.tE;
  const dn = pt.n - params.tN;
  return {
    e: (params.a * de + params.b * dn) / det,
    n: (-params.b * de + params.a * dn) / det,
  };
}

function solve3x3(A: number[][], rhs: number[]): [number, number, number] {
  const M = A.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(M[pivot]![col]!) < 1e-12) {
      throw new Error('Colinear vertical benchmarks: cannot fit 3D plane (use >=3 non-colinear benchmarks)');
    }
    if (pivot !== col) {
      const tmp = M[col]!;
      M[col] = M[pivot]!;
      M[pivot] = tmp;
    }
    const div = M[col]![col]!;
    for (let j = col; j < 4; j++) M[col]![j]! /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const factor = M[r]![col]!;
      for (let j = col; j < 4; j++) M[r]![j]! -= factor * M[col]![j]!;
    }
  }
  return [M[0]![3]!, M[1]![3]!, M[2]![3]!];
}

/**
 * Vertical calibration:
 * - 1-2 benchmarks: constant RL shift
 * - >=3 non-colinear benchmarks: best-fit tilted plane dRL = shift + slopeE*(e-originE) + slopeN*(n-originN)
 */
export function solveVerticalCalibration(
  benchmarks: ReadonlyArray<VerticalBenchmarkPair>,
  modeOverride?: 'shift' | 'plane',
): VerticalCalibrationResult {
  if (benchmarks.length < 1) {
    throw new Error('At least 1 benchmark is required for vertical calibration');
  }
  const mode: 'shift' | 'plane' = modeOverride ?? (benchmarks.length >= 3 ? 'plane' : 'shift');
  if (mode === 'plane' && benchmarks.length < 3) {
    throw new Error('At least 3 benchmarks are required for vertical plane fit');
  }

  let originE = 0, originN = 0;
  for (const b of benchmarks) {
    originE += b.e;
    originN += b.n;
  }
  originE /= benchmarks.length;
  originN /= benchmarks.length;

  let params: VerticalCalibrationParams;
  if (mode === 'shift') {
    const avgShift = benchmarks.reduce((s, b) => s + (b.targetRl - b.sourceRl), 0) / benchmarks.length;
    params = { mode: 'shift', originE, originN, shift: avgShift, slopeE: 0, slopeN: 0 };
  } else {
    const ATA = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const ATy = [0, 0, 0];
    for (const b of benchmarks) {
      const de = b.e - originE;
      const dn = b.n - originN;
      const dz = b.targetRl - b.sourceRl;
      const row = [1, de, dn];
      for (let i = 0; i < 3; i++) {
        ATy[i]! += row[i]! * dz;
        for (let j = 0; j < 3; j++) {
          ATA[i]![j]! += row[i]! * row[j]!;
        }
      }
    }
    const [shift, slopeE, slopeN] = solve3x3(ATA, ATy);
    params = { mode: 'plane', originE, originN, shift, slopeE, slopeN };
  }

  const residuals: VerticalResidual[] = [];
  let sumSq = 0;
  for (const b of benchmarks) {
    const pred = applyVerticalCalibration({ e: b.e, n: b.n, rl: b.sourceRl }, params);
    const residual = pred - b.targetRl;
    residuals.push({ id: b.id, residual });
    sumSq += residual * residual;
  }

  const rms = Math.sqrt(sumSq / benchmarks.length);
  const warnings: string[] = [];
  if (benchmarks.length < 3 && mode === 'shift') {
    warnings.push('Single/two-benchmark shift has no plane-tilt redundancy');
  }

  return {
    params,
    residuals,
    rms,
    controlIds: benchmarks.map(b => b.id),
    warnings,
  };
}

export function applyVerticalCalibration(
  pt: { e: number; n: number; rl: number },
  params: VerticalCalibrationParams,
): number {
  return pt.rl + params.shift + params.slopeE * (pt.e - params.originE) + params.slopeN * (pt.n - params.originN);
}

export function invertVerticalCalibration(
  pt: { e: number; n: number; rl: number },
  params: VerticalCalibrationParams,
): number {
  return pt.rl - (params.shift + params.slopeE * (pt.e - params.originE) + params.slopeN * (pt.n - params.originN));
}

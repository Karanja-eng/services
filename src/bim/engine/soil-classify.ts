export interface SoilClassificationInput {
  passingNo4Pct?: number;   // 4.75 mm sieve (% passing)
  passingNo10Pct?: number;  // 2.00 mm sieve (% passing)
  passingNo40Pct?: number;  // 0.425 mm sieve (% passing)
  passingNo200Pct: number;  // 0.075 mm sieve (% passing)
  cu?: number;              // Coefficient of uniformity D60/D10
  cc?: number;              // Coefficient of curvature D30^2/(D10*D60)
  liquidLimit?: number;     // LL (%)
  plasticLimit?: number;    // PL (%)
  organic?: boolean;
}

export interface UscsResult {
  symbol: string;
  description: string;
  plasticityIndex: number | null;
}

export interface AashtoResult {
  group: string;
  groupIndex: number;
  label: string;
}

function classifyFineUscs(ll: number, pl: number, organic = false): UscsResult {
  const pi = ll - pl;
  const aLine = 0.73 * (ll - 20);
  if (ll < 50) {
    if (organic) {
      return { symbol: 'OL', description: 'Organic silt/clay of low plasticity', plasticityIndex: pi };
    }
    if (pi > aLine) {
      if (pi >= 4 && pi <= 7) {
        return { symbol: 'CL-ML', description: 'Silty clay of low plasticity', plasticityIndex: pi };
      }
      return { symbol: 'CL', description: 'Inorganic clay of low to medium plasticity', plasticityIndex: pi };
    }
    return {
      symbol: pi < 4 ? 'ML-CL' : 'ML',
      description: pi < 4 ? 'Silty clay with low plasticity' : 'Inorganic silt of low plasticity',
      plasticityIndex: pi,
    };
  }
  if (organic) {
    return { symbol: 'OH', description: 'Organic clay/silt of high plasticity', plasticityIndex: pi };
  }
  return pi > aLine
    ? { symbol: 'CH', description: 'Inorganic clay of high plasticity', plasticityIndex: pi }
    : { symbol: 'MH', description: 'Inorganic silt of high plasticity', plasticityIndex: pi };
}

/** Complete USCS (ASTM D2487) classification for coarse and fine-grained soils. */
export function classifyUSCS(input: SoilClassificationInput): UscsResult {
  const f200 = input.passingNo200Pct;
  const ll = input.liquidLimit;
  const pl = input.plasticLimit;
  const hasAtterberg = typeof ll === 'number' && typeof pl === 'number' && ll >= pl;

  if (f200 >= 50) {
    if (!hasAtterberg) {
      return { symbol: 'ML/CL', description: 'Fine-grained soil (Atterberg limits required)', plasticityIndex: null };
    }
    return classifyFineUscs(ll!, pl!, input.organic);
  }

  // Coarse-grained (<50% passing #200)
  const coarsePct = 100 - f200;
  const retainedNo4 = 100 - (input.passingNo4Pct ?? 100);
  const isGravel = retainedNo4 > 0.5 * coarsePct;
  const prefix = isGravel ? 'G' : 'S';
  const wellGraded =
    typeof input.cu === 'number' &&
    typeof input.cc === 'number' &&
    input.cc >= 1 &&
    input.cc <= 3 &&
    (isGravel ? input.cu >= 4 : input.cu >= 6);
  const gradSym = wellGraded ? 'W' : 'P';

  const finesSym = hasAtterberg
    ? (() => {
        const pi = ll! - pl!;
        const aLine = 0.73 * (ll! - 20);
        if (pi > 7 && pi >= aLine) return 'C';
        if (pi < 4 || pi < aLine) return 'M';
        return 'C-M';
      })()
    : 'M';

  if (f200 < 5) {
    return {
      symbol: `${prefix}${gradSym}`,
      description: `${wellGraded ? 'Well-graded' : 'Poorly-graded'} ${isGravel ? 'gravel' : 'sand'}`,
      plasticityIndex: hasAtterberg ? ll! - pl! : null,
    };
  }
  if (f200 > 12) {
    const sym = finesSym === 'C-M' ? `${prefix}C-${prefix}M` : `${prefix}${finesSym}`;
    return {
      symbol: sym,
      description: `${finesSym === 'C' ? 'Clayey' : finesSym === 'M' ? 'Silty' : 'Silty clayey'} ${isGravel ? 'gravel' : 'sand'}`,
      plasticityIndex: hasAtterberg ? ll! - pl! : null,
    };
  }
  // Dual symbol (5% <= passing #200 <= 12%)
  const fCode = finesSym === 'C' ? `${prefix}C` : `${prefix}M`;
  return {
    symbol: `${prefix}${gradSym}-${fCode}`,
    description: `${wellGraded ? 'Well-graded' : 'Poorly-graded'} ${isGravel ? 'gravel' : 'sand'} with ${finesSym === 'C' ? 'clay' : 'silt'}`,
    plasticityIndex: hasAtterberg ? ll! - pl! : null,
  };
}

/** AASHTO M 145 classification + Group Index (GI). */
export function classifyAASHTO(input: SoilClassificationInput): AashtoResult {
  const f200 = input.passingNo200Pct;
  const f10 = input.passingNo10Pct ?? 100;
  const f40 = input.passingNo40Pct ?? 100;
  const ll = input.liquidLimit ?? 0;
  const pi = typeof input.liquidLimit === 'number' && typeof input.plasticLimit === 'number'
    ? Math.max(0, input.liquidLimit - input.plasticLimit)
    : 0;

  let group = 'A-7-6';
  if (f200 <= 35) {
    if (f10 <= 50 && f40 <= 30 && f200 <= 15 && pi <= 6) {
      group = 'A-1-a';
    } else if (f40 <= 50 && f200 <= 25 && pi <= 6) {
      group = 'A-1-b';
    } else if (f40 >= 51 && f200 <= 10 && pi === 0) {
      group = 'A-3';
    } else if (ll <= 40 && pi <= 10) {
      group = 'A-2-4';
    } else if (ll >= 41 && pi <= 10) {
      group = 'A-2-5';
    } else if (ll <= 40 && pi >= 11) {
      group = 'A-2-6';
    } else {
      group = 'A-2-7';
    }
  } else {
    if (ll <= 40 && pi <= 10) group = 'A-4';
    else if (ll >= 41 && pi <= 10) group = 'A-5';
    else if (ll <= 40 && pi >= 11) group = 'A-6';
    else group = pi <= ll - 30 ? 'A-7-5' : 'A-7-6';
  }

  let rawGi = 0;
  if (group === 'A-2-6' || group === 'A-2-7') {
    rawGi = 0.01 * (f200 - 15) * (pi - 10);
  } else if (['A-4', 'A-5', 'A-6', 'A-7-5', 'A-7-6'].includes(group)) {
    rawGi = (f200 - 35) * (0.2 + 0.005 * (ll - 40)) + 0.01 * (f200 - 15) * (pi - 10);
  }
  const groupIndex = Math.max(0, Math.round(rawGi));
  return { group, groupIndex, label: `${group}(${groupIndex})` };
}

export function classifyBS5930Note(): { automated: false; note: string } {
  return {
    automated: false,
    note: 'BS 5930:2015+A1:2020 — descriptive classification only (no automated symbol assignment)',
  };
}

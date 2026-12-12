import { Boq, BoqItem, BoqSection, PRELIMS_KEY } from "./boqTypes";

/** Half-up rounding to cents, in integer cents so sums never drift. */
export const toCents = (x: number): number => Math.round(x * 100 + (x >= 0 ? 1e-7 : -1e-7));
export const fromCents = (c: number): number => c / 100;

/**
 * Client-side mirror of the server's storey / section filtering, so the
 * dashboard filters instantly without another round trip. `base` must be the
 * UNFILTERED response. Order matches the server: storey filter, then
 * preliminaries (a percentage of all works in those storeys), then the
 * section filter, which only hides sections.
 */
export function filterBoq(base: Boq, storeys: string[], sections: string[]): Boq {
  const storeySet = new Set(storeys);
  const sectionSet = new Set(sections.map((s) => s.toUpperCase()));
  const inStorey = (i: BoqItem) => storeySet.size === 0 || storeySet.has(i.storey);

  const worksCents = base.sections
    .filter((s) => s.code !== "A")
    .reduce((sum, s) => sum + s.items.filter(inStorey).reduce((a, i) => a + toCents(i.amount_KES), 0), 0);

  const out: BoqSection[] = base.sections.map((s) => {
    let items: BoqItem[];
    if (s.code === "A") {
      const prelim = s.items.find((i) => i.rate_key === PRELIMS_KEY);
      const cents = Math.round((worksCents * base.preliminaries_pct) / 100);
      items = prelim && cents > 0 ? [{ ...prelim, rate_KES: fromCents(cents), amount_KES: fromCents(cents) }] : [];
    } else {
      items = s.items.filter(inStorey);
    }
    if (sectionSet.size > 0 && !sectionSet.has(s.code)) items = [];
    items = items.map((i, n) => ({ ...i, ref: `${s.code}${String(n + 1).padStart(3, "0")}` }));
    const total = items.reduce((a, i) => a + toCents(i.amount_KES), 0);
    return { ...s, items, total_KES: fromCents(total) };
  });

  const grand = out.reduce((a, s) => a + toCents(s.total_KES), 0);
  return { ...base, sections: out, grand_total_KES: fromCents(grand), applied_storeys: storeys, applied_sections: sections };
}

const MONEY = new Intl.NumberFormat("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const QTY = new Intl.NumberFormat("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 3 });

export const formatMoney = (x: number): string => MONEY.format(x);
export const formatQty = (x: number): string => QTY.format(x);

/** Compact money for chart labels and ticks: 1,250,000 -> "1.25M". */
export function formatCompact(x: number): string {
  const abs = Math.abs(x);
  const trim = (n: number) => String(Number(n.toFixed(2)));
  if (abs >= 1e9) return `${trim(x / 1e9)}B`;
  if (abs >= 1e6) return `${trim(x / 1e6)}M`;
  if (abs >= 1e3) return `${trim(x / 1e3)}K`;
  return trim(x);
}

/** Round axis ticks from 0 to a "nice" maximum >= max. */
export function niceTicks(max: number, target = 5): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / target;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
  const ticks: number[] = [];
  for (let v = 0; v < max + step; v += step) {
    ticks.push(Number(v.toFixed(6)));
    if (v >= max) break;
  }
  return ticks;
}

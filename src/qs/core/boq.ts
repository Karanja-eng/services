import { abstract, type AbstractItem } from './abstract';
import { DEFAULT_ROUNDING, type Rounding, type State } from './types';

export type Column = 'letter' | 'description' | 'qty' | 'unit' | 'rate' | 'amount';

export interface BoqConfig {
  columns: Column[];
  itemsPerPage: number;
  rounding: Rounding;
}

export const DEFAULT_BOQ: BoqConfig = {
  columns: ['letter', 'description', 'qty', 'unit', 'rate', 'amount'],
  itemsPerPage: 20,
  rounding: DEFAULT_ROUNDING,
};

export interface BoqItem extends AbstractItem {
  letter: string;
  page: number;
  rateCents: number | null;
  amountCents: number | null;
  stale: boolean;
}

export interface PageTotal { page: number; totalCents: number }

export interface Bill {
  bill: string;
  sections: { section: string; items: BoqItem[] }[];
  /** The page totals carried to this bill's collection. */
  collection: PageTotal[];
  totalCents: number;
}

export interface Boq {
  columns: Column[];
  bills: Bill[];
  summary: { bill: string; totalCents: number }[];
  totalCents: number;
  unpriced: number;
}

// I and O are skipped to avoid confusion with 1 and 0.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Exact for quantities up to 3 dp. */
export function amountCents(quantity: number, rateCents: number): number {
  const cents = Math.round((Math.round(quantity * 1000) * rateCents) / 1000);
  if (!Number.isSafeInteger(cents)) throw new Error('Amount exceeds safe integer range');
  return cents;
}

const total = (rows: { totalCents: number }[]): number => rows.reduce((s, r) => s + r.totalCents, 0);

function groupBy<T>(rows: T[], key: (row: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return [...groups];
}

export function buildBoq(state: State, config: BoqConfig = DEFAULT_BOQ): Boq {
  const perPage = config.itemsPerPage;
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > LETTERS.length) {
    throw new Error(`itemsPerPage must be 1 to ${LETTERS.length}`);
  }
  let page = 0;
  let unpriced = 0;
  const bills = groupBy(abstract(state, config.rounding), (i) => i.bill).map(([bill, billItems]): Bill => {
    const collection: PageTotal[] = [];
    let onPage = perPage; // every bill starts on a new page
    const sections = groupBy(billItems, (i) => i.section).map(([section, list]) => ({
      section,
      items: list.map((item): BoqItem => {
        if (item.quantity < 0) throw new Error(`Deductions exceed additions for "${item.text}"`);
        if (onPage === perPage) {
          collection.push({ page: ++page, totalCents: 0 });
          onPage = 0;
        }
        const rateCents = state.rates[item.key] ?? null;
        const amount = rateCents === null ? null : amountCents(item.quantity, rateCents);
        if (amount === null) unpriced++;
        collection[collection.length - 1]!.totalCents += amount ?? 0;
        const stale = item.trace.some((t) => t.stale);
        return { ...item, letter: LETTERS[onPage++]!, page, rateCents, amountCents: amount, stale };
      }),
    }));
    return { bill, sections, collection, totalCents: total(collection) };
  });
  const summary = bills.map(({ bill, totalCents }) => ({ bill, totalCents }));
  return { columns: config.columns, bills, summary, totalCents: total(summary), unpriced };
}

const money = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2));

/** Item cells in the configured column order. */
export function itemCells(item: BoqItem, columns: Column[] = DEFAULT_BOQ.columns): string[] {
  const cells: Record<Column, string> = {
    letter: item.letter,
    description: item.text,
    qty: String(item.quantity),
    unit: item.unit,
    rate: money(item.rateCents),
    amount: money(item.amountCents),
  };
  return columns.map((c) => cells[c]);
}

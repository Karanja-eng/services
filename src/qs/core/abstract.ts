import { round, square } from './square';
import { DEFAULT_ROUNDING, type Desc, type Rounding, type State, type Unit } from './types';

const ARITY: Record<Exclude<Unit, 'kg' | 't'>, number> = { nr: 0, m: 1, m2: 2, m3: 3 };

export interface Trace { lineId: string; value: number; stale: boolean }

export interface AbstractItem {
  key: string;
  bill: string;
  section: string;
  text: string;
  unit: Unit;
  quantity: number;
  trace: Trace[];
}

export const itemKey = (d: Desc): string => JSON.stringify([d.bill, d.section, d.text, d.unit]);

function convert(d: Desc, squared: number, dims: number): number {
  if (d.unit === 'kg' || d.unit === 't') {
    if (!(Number.isFinite(d.unitWeight) && d.unitWeight! > 0)) throw new Error(`"${d.text}" needs a unit weight`);
    return (squared * d.unitWeight!) / (d.unit === 't' ? 1000 : 1);
  }
  if (ARITY[d.unit] !== dims) throw new Error(`"${d.text}" is in ${d.unit} but the line has ${dims} dimension(s)`);
  return squared;
}

/** Items come out in order of first appearance. A negative quantity means over-deduction. */
export function abstract(state: State, r: Rounding = DEFAULT_ROUNDING): AbstractItem[] {
  const items = new Map<string, AbstractItem>();
  let above: Desc[] | undefined;
  for (const line of state.lines) {
    const descs = line.descriptions === 'ditto' ? above : line.descriptions;
    if (!descs?.length) throw new Error(`Line ${line.id} has no description`);
    above = descs;
    const squared = square(line, state.wastes, r);
    for (const d of descs) {
      const key = itemKey(d);
      let item = items.get(key);
      if (!item) {
        const { bill, section, text, unit } = d;
        items.set(key, (item = { key, bill, section, text, unit, quantity: 0, trace: [] }));
      }
      const value = (line.ddt ? -1 : 1) * convert(d, squared, line.dims.length);
      item.trace.push({ lineId: line.id, value, stale: line.stale });
    }
  }
  for (const item of items.values()) {
    item.quantity = round(item.trace.reduce((s, t) => s + t.value, 0), r.billed[item.unit]);
  }
  return [...items.values()];
}

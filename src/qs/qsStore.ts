import { abstract, itemKey } from './core/abstract';
import { buildBoq, DEFAULT_BOQ, type Boq } from './core/boq';
import { emptyState, Store } from './core/commands';
import type { Command, Desc, DimLine, Proposal, State, Unit } from './core/types';

const STORAGE_KEY = 'fundi_qs_core_v1';

export function normalizeCoreUnit(unit: string | undefined): Unit {
  const u = (unit || '').trim().toLowerCase();
  if (u === 'm²' || u === 'm2' || u === 'sqm') return 'm2';
  if (u === 'm³' || u === 'm3' || u === 'cum') return 'm3';
  if (u === 'no' || u === 'no.' || u === 'nr' || u === 'item' || u === 'sum') return 'nr';
  if (u === 'kg') return 'kg';
  if (u === 't' || u === 'tonne' || u === 'tonnes') return 't';
  return 'm';
}

export function displayUnit(unit: Unit): string {
  if (unit === 'm2') return 'm²';
  if (unit === 'm3') return 'm³';
  if (unit === 'nr') return 'no';
  return unit;
}

const ARITY: Record<Exclude<Unit, 'kg' | 't'>, number> = { nr: 0, m: 1, m2: 2, m3: 3 };

function loadInitialState(): State {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<State>;
        if (parsed && Array.isArray(parsed.lines)) {
          return {
            lines: parsed.lines,
            wastes: parsed.wastes && typeof parsed.wastes === 'object' ? parsed.wastes : {},
            rates: parsed.rates && typeof parsed.rates === 'object' ? parsed.rates : {},
            deletedBim: Array.isArray(parsed.deletedBim) ? parsed.deletedBim : [],
          };
        }
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return emptyState();
}

function saveToStorage(state: State): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore quota errors
  }
}

type Listener = () => void;

class QsRuntimeStore {
  private store: Store = new Store(loadInitialState());
  private listeners = new Set<Listener>();
  private version = 0;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  private notify(): void {
    this.version++;
    saveToStorage(this.store.getState());
    for (const l of this.listeners) l();
  }

  getStore(): Store {
    return this.store;
  }

  getState(): State {
    return this.store.getState();
  }

  getProposals(): Proposal[] {
    return this.store.proposals();
  }

  dispatchUser(commands: Command[]): void {
    if (!commands.length) return;
    this.store.dispatch('user', commands);
    this.notify();
  }

  dispatchAgent(commands: Command[]): Proposal {
    const p = this.store.dispatch('agent', commands);
    this.notify();
    return p!;
  }

  approveProposal(id: string): void {
    this.store.approve(id);
    this.notify();
  }

  rejectProposal(id: string): void {
    this.store.reject(id);
    this.notify();
  }

  undo(): void {
    this.store.undo();
    this.notify();
  }

  replaceState(nextState: State): void {
    this.store = new Store(nextState);
    this.notify();
  }

  notifyExternalMutation(): void {
    this.notify();
  }
}

export const qsStore = new QsRuntimeStore();

export interface SheetDimRow {
  id: string | number;
  length?: string | number;
  width?: string | number;
  height?: string | number;
  number?: string | number;
  deduction?: boolean;
}

export interface SheetItem {
  id: string | number;
  billNo?: string;
  itemNo?: string;
  description?: string;
  dimensions?: SheetDimRow[];
  quantity?: number | null;
  unit?: string;
  rate?: number | null;
  amount?: number | null;
  isHeader?: boolean;
  coreKey?: string;
}

export function syncSheetItemsToCore(items: SheetItem[]): void {
  const prev = qsStore.getState();
  const prevById = new Map(prev.lines.map((l) => [l.id, l]));
  const cmds: Command[] = [];
  const seenIds = new Set<string>();
  let currentSection = 'General';

  for (const item of items) {
    if (item.isHeader) {
      currentSection = (item.description || item.billNo || 'General').trim() || 'General';
      continue;
    }
    const text = (item.description || '').trim();
    if (!text) continue;
    const unit = normalizeCoreUnit(item.unit);
    const bill = (item.billNo || 'A').trim() || 'A';
    const desc: Desc = {
      bill,
      section: currentSection,
      text,
      unit,
      ...(unit === 'kg' || unit === 't' ? { unitWeight: 1 } : {}),
    };
    const key = itemKey(desc);

    if (item.rate !== null && item.rate !== undefined && item.rate !== ('' as unknown)) {
      const rateNum = Number(item.rate);
      if (Number.isFinite(rateNum) && rateNum >= 0) {
        const cents = Math.round(rateNum * 100);
        if (prev.rates[key] !== cents) {
          cmds.push({ type: 'setRate', key, cents });
        }
      }
    }

    const dimsList = Array.isArray(item.dimensions) ? item.dimensions : [];
    for (const d of dimsList) {
      const id = `sheet-${item.id}-${d.id}`;
      seenIds.add(id);
      const rawDims = [d.length, d.width, d.height]
        .map((v) => (v === '' || v === null || v === undefined ? NaN : Number(v)))
        .filter((n) => Number.isFinite(n) && n > 0);
      const needed = unit === 'kg' || unit === 't' ? rawDims.length : ARITY[unit];
      if (needed > 0 && rawDims.length !== needed) {
        // Incomplete dimension row while user is typing; skip until complete
        continue;
      }
      const dims = needed === 0 ? [] : rawDims.slice(0, needed);
      const tVal = Number(d.number);
      const timesing = [Number.isFinite(tVal) && tVal > 0 ? tVal : 1];
      const ddt = Boolean(d.deduction);

      const existing = prevById.get(id);
      if (!existing) {
        cmds.push({
          type: 'addLine',
          line: { id, timesing, dims, descriptions: [desc], ddt },
        });
      } else {
        const changed =
          JSON.stringify(existing.timesing) !== JSON.stringify(timesing) ||
          JSON.stringify(existing.dims) !== JSON.stringify(dims) ||
          JSON.stringify(existing.descriptions) !== JSON.stringify([desc]) ||
          Boolean(existing.ddt) !== ddt;
        if (changed) {
          cmds.push({
            type: 'editLine',
            id,
            patch: { timesing, dims, descriptions: [desc], ddt },
          });
        }
      }
    }
  }

  // Delete lines that were removed from sheet (only sheet-* lines so agent-added lines survive until merged)
  for (const line of prev.lines) {
    if (line.id.startsWith('sheet-') && !seenIds.has(line.id)) {
      cmds.push({ type: 'deleteLine', id: line.id });
    }
  }

  if (cmds.length > 0) {
    try {
      qsStore.dispatchUser(cmds);
    } catch {
      // Ignore transient invalid states while user is editing
    }
  }
}

export function coreToSheetItems(state: State): SheetItem[] {
  if (!state.lines.length) return [];
  const abs = abstract(state, qsStore.getStore().rounding);
  const lineById = new Map<string, DimLine>(state.lines.map((l) => [l.id, l]));
  const items: SheetItem[] = [];
  let lastSectionKey = '';
  let billCounter = 0;
  let itemCounter = 0;

  for (const ab of abs) {
    const secKey = `${ab.bill}::${ab.section}`;
    if (secKey !== lastSectionKey) {
      lastSectionKey = secKey;
      billCounter++;
      itemCounter = 0;
      items.push({
        id: `hdr-${billCounter}`,
        billNo: ab.bill,
        itemNo: String(billCounter),
        description: ab.section,
        dimensions: [],
        quantity: null,
        unit: '',
        rate: null,
        amount: null,
        isHeader: true,
      });
    }
    itemCounter++;
    const rateCents = state.rates[ab.key] ?? null;
    const rate = rateCents === null ? 0 : rateCents / 100;
    const dims: SheetDimRow[] = ab.trace.map((t, idx) => {
      const l = lineById.get(t.lineId);
      const tFactor = l?.timesing?.[0];
      const num = Array.isArray(tFactor) ? tFactor.reduce((a, b) => a + b, 0) : tFactor ?? 1;
      return {
        id: t.lineId || idx + 1,
        number: String(num),
        length: l?.dims?.[0] !== undefined ? String(l.dims[0]) : '',
        width: l?.dims?.[1] !== undefined ? String(l.dims[1]) : '',
        height: l?.dims?.[2] !== undefined ? String(l.dims[2]) : '',
        deduction: Boolean(l?.ddt),
      };
    });
    items.push({
      id: `item-${billCounter}-${itemCounter}`,
      billNo: ab.bill,
      itemNo: `${billCounter}.${itemCounter}`,
      description: ab.text,
      dimensions: dims,
      quantity: ab.quantity,
      unit: displayUnit(ab.unit),
      rate,
      amount: Number((ab.quantity * rate).toFixed(2)),
      isHeader: false,
      coreKey: ab.key,
    });
  }
  return items;
}

export function getCoreBoq(): Boq {
  const store = qsStore.getStore();
  return buildBoq(store.getState(), { ...DEFAULT_BOQ, rounding: store.rounding });
}

export function setCoreItemRate(key: string, rateKes: number | null): void {
  const cents = rateKes === null || !Number.isFinite(rateKes) ? null : Math.max(0, Math.round(rateKes * 100));
  qsStore.dispatchUser([{ type: 'setRate', key, cents }]);
}

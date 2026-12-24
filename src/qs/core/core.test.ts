import { describe, expect, it } from 'vitest';
import { abstract, itemKey } from './abstract';
import { buildBoq, DEFAULT_BOQ, itemCells } from './boq';
import { Store } from './commands';
import { evaluate, round, square } from './square';
import { runTool, TOOLS } from './tools';
import type { BimLine, Desc, LineContent, Proposal } from './types';

const exc: Desc = { bill: 'Substructure', section: 'Earthworks', text: 'Excavate trench', unit: 'm3' };
const cart: Desc = { ...exc, text: 'Cart away' };
const line = (over: Partial<LineContent> = {}): LineContent =>
  ({ timesing: [2], dims: [10, 0.6, 1], descriptions: [exc], ...over });
const add = (id: string, over?: Partial<LineContent>) => ({ type: 'addLine' as const, line: { id, ...line(over) } });
const bim = (dims: number[]): BimLine => ({ id: 'b1', elementIds: ['wall-1'], ruleVersion: '1', ...line({ dims }) });

describe('squaring', () => {
  it('multiplies timesing with dotting on, using waste calculations', () => {
    const wastes = { wall: '0.2', width: 'wall + 2*0.2' };
    expect(square(line({ timesing: [2, [3, 1]], dims: [10, 'width', 1] }), wastes)).toBe(48);
  });
  it('rounds dimensions before multiplying', () => {
    expect(round(1.005, 2)).toBe(1.01);
    expect(square(line({ timesing: [], dims: [1.005, 10] }), {})).toBe(10.1);
  });
  it('rejects code, cycles and negatives', () => {
    expect(() => evaluate('process.exit()')).toThrow();
    expect(() => evaluate('constructor')).toThrow(/Unknown/);
    expect(() => evaluate('a', { a: 'b', b: 'a' })).toThrow(/Circular/);
    expect(() => evaluate('1/0')).toThrow();
    expect(() => square(line({ dims: ['1-2'] }), {})).toThrow(/Ddt/);
  });
});

describe('abstract and BOQ', () => {
  const store = new Store();
  store.dispatch('user', [
    add('1', { descriptions: [exc, cart] }),
    add('2', { timesing: [], dims: [2, 0.6, 1], descriptions: 'ditto', ddt: true }),
    add('3', { timesing: [4], dims: [3], descriptions: [{ ...exc, bill: 'Frame', text: 'Y12 bar', unit: 'kg', unitWeight: 0.888 }] }),
  ]);
  store.dispatch('user', [{ type: 'setRate', key: itemKey(exc), cents: 45050 }]);

  it('handles "&", ditto, Ddt, unit weight and trace', () => {
    const items = abstract(store.getState());
    expect(items.map((i) => i.quantity)).toEqual([10.8, 10.8, 10.66]);
    expect(items[0]!.trace.map((t) => [t.lineId, t.value])).toEqual([['1', 12], ['2', -1.2]]);
  });
  it('pages, collects and summarises in cents', () => {
    const boq = buildBoq(store.getState(), { ...DEFAULT_BOQ, itemsPerPage: 1 });
    expect(boq.bills[0]!.collection).toEqual([{ page: 1, totalCents: 486540 }, { page: 2, totalCents: 0 }]);
    expect(boq.totalCents).toBe(486540);
    expect(boq.unpriced).toBe(2);
    const first = boq.bills[0]!.sections[0]!.items[0]!;
    expect(itemCells(first, ['amount', 'letter'])).toEqual(['4865.40', 'A']);
  });
  it('rejects a unit that does not fit the dimensions, atomically', () => {
    expect(() => store.dispatch('user', [add('4'), add('5', { dims: [1] })])).toThrow(/dimension/);
    expect(store.getState().lines).toHaveLength(3);
  });
});

describe('BIM re-sync', () => {
  const sync = (s: Store, lines: BimLine[]) => s.dispatch('user', [{ type: 'syncBim', lines }]);
  it('updates untouched lines but only flags edited ones', () => {
    const s = new Store();
    sync(s, [bim([10, 1, 1])]);
    sync(s, [bim([11, 1, 1])]);
    expect(s.getState().lines[0]).toMatchObject({ dims: [11, 1, 1], stale: false });
    s.dispatch('user', [{ type: 'editLine', id: 'b1', patch: { dims: [9, 1, 1] } }]);
    sync(s, [bim([12, 1, 1])]);
    expect(s.getState().lines[0]).toMatchObject({ dims: [9, 1, 1], stale: true });
    s.dispatch('user', [{ type: 'confirmLine', id: 'b1' }]);
    sync(s, [bim([12, 1, 1])]);
    expect(s.getState().lines[0]!.stale).toBe(false);
  });
  it('flags removed elements and does not resurrect deleted lines', () => {
    const s = new Store();
    sync(s, [bim([10, 1, 1])]);
    sync(s, []);
    expect(s.getState().lines[0]!.stale).toBe(true);
    s.dispatch('user', [{ type: 'deleteLine', id: 'b1' }]);
    sync(s, [bim([10, 1, 1])]);
    expect(s.getState().lines).toHaveLength(0);
  });
});

describe('agent tools', () => {
  const args = { timesing: [1], dims: [1, 1, 1], descriptions: [exc] };
  it('proposes, then applies on approval and undoes the whole batch', () => {
    const s = new Store();
    const p = runTool(s, 'add_dimension', { ...args, dims: ['w', 1, 1], wastes: [{ name: 'w', expr: '1+1' }] }) as Proposal;
    expect(s.getState().lines).toHaveLength(0);
    expect(p.diff.quantities[0]!.after).toBe(2);
    p.commands.length = 0; // the returned copy cannot alter what gets approved
    s.approve(p.id);
    expect(s.getState().lines).toHaveLength(1);
    runTool(s, 'undo');
    expect(s.getState().lines).toHaveLength(1);
    s.approve(s.proposals()[0]!.id);
    expect(s.getState()).toMatchObject({ lines: [], wastes: {} });
  });
  it('refuses an out-of-date proposal and supports reject', () => {
    const s = new Store();
    const p = runTool(s, 'add_dimension', args) as Proposal;
    s.dispatch('user', [add('u1')]);
    expect(() => s.approve(p.id)).toThrow(/out of date/);
    s.reject(p.id);
    expect(runTool(s, 'get_diff')).toEqual([]);
  });
  it('has no approve tool and validates arguments', () => {
    expect(TOOLS.map((t) => t.name)).not.toContain('approve');
    const s = new Store();
    expect(() => runTool(s, 'approve')).toThrow(/Unknown/);
    expect(() => runTool(s, 'add_dimension', { ...args, edited: true })).toThrow(/Invalid/);
    expect(() => runTool(s, 'set_rate', { key: 'x', cents: 1.5 })).toThrow(/Invalid/);
  });
});

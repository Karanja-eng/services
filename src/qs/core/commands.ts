import { abstract } from './abstract';
import { evaluate } from './square';
import {
  DEFAULT_ROUNDING, type Actor, type BimLine, type Change, type Command, type Diff,
  type DimLine, type LogEntry, type Proposal, type Rounding, type State,
} from './types';

export const emptyState = (): State => ({ lines: [], wastes: {}, rates: {}, deletedBim: [] });

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const fingerprint = (l: BimLine): string =>
  JSON.stringify([l.timesing, l.dims, l.descriptions, !!l.ddt, l.elementIds, l.ruleVersion]);

const fromBim = ({ elementIds, ruleVersion, ...content }: BimLine, hash: string): DimLine => ({
  ...content,
  source: { kind: 'bim', elementIds, ruleVersion, hash, seen: hash },
  edited: false,
  stale: false,
});

function find(state: State, id: string): DimLine {
  const line = state.lines.find((l) => l.id === id);
  if (!line) throw new Error(`No line ${id}`);
  return line;
}

function sync(state: State, incoming: BimLine[]): void {
  const next = new Map(incoming.map((l) => [l.id, l]));
  if (next.size !== incoming.length) throw new Error('Duplicate BIM line id');
  state.lines = state.lines.map((line) => {
    const bim = next.get(line.id);
    next.delete(line.id);
    if (line.source.kind !== 'bim') {
      if (bim) throw new Error(`BIM id ${line.id} collides with a manual line`);
      return line;
    }
    if (!bim) return { ...line, stale: true };
    const hash = fingerprint(bim);
    if (!line.edited) return fromBim(bim, hash);
    return { ...line, source: { ...line.source, seen: hash }, stale: hash !== line.source.hash };
  });
  for (const bim of next.values()) {
    if (!state.deletedBim.includes(bim.id)) state.lines.push(fromBim(bim, fingerprint(bim)));
  }
}

function apply(state: State, c: Command): void {
  switch (c.type) {
    case 'addLine': {
      if (state.lines.some((l) => l.id === c.line.id)) throw new Error(`Duplicate line ${c.line.id}`);
      const at = c.afterId ? state.lines.indexOf(find(state, c.afterId)) + 1 : state.lines.length;
      state.lines.splice(at, 0, { ...c.line, source: c.line.source ?? { kind: 'manual' }, edited: false, stale: false });
      break;
    }
    case 'editLine': {
      const { timesing, dims, descriptions, ddt } = c.patch; // whitelist: never id, source or flags
      const patch = Object.entries({ timesing, dims, descriptions, ddt }).filter(([, v]) => v !== undefined);
      Object.assign(find(state, c.id), Object.fromEntries(patch), { edited: true });
      break;
    }
    case 'deleteLine': {
      const line = find(state, c.id);
      if (line.source.kind === 'bim') state.deletedBim.push(line.id);
      state.lines = state.lines.filter((l) => l !== line);
      break;
    }
    case 'confirmLine': {
      const line = find(state, c.id);
      if (line.source.kind === 'bim') line.source.hash = line.source.seen;
      line.stale = false;
      break;
    }
    case 'setWaste':
      if (!/^[A-Za-z_]\w*$/.test(c.name) || c.name === '__proto__') throw new Error(`Bad waste name ${c.name}`);
      state.wastes[c.name] = c.expr;
      break;
    case 'setRate':
      if (c.cents === null) delete state.rates[c.key];
      else if (Number.isSafeInteger(c.cents) && c.cents >= 0) state.rates[c.key] = c.cents;
      else throw new Error('Rate must be a non-negative integer number of cents');
      break;
    case 'syncBim':
      sync(state, c.lines);
      break;
    case 'undo':
      throw new Error('undo must be the only command in its batch');
  }
}

function changes<T>(a: Record<string, T>, b: Record<string, T>): Change<T>[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((id) => !same(a[id], b[id]))
    .map((id) => ({ id, before: a[id], after: b[id] }));
}

export class Store {
  private state: State;
  private history: State[] = [];
  private pending = new Map<string, Proposal>();
  private counter = 0;
  readonly log: LogEntry[] = [];

  constructor(initial: State = emptyState(), readonly rounding: Rounding = DEFAULT_ROUNDING) {
    this.state = structuredClone(initial);
  }

  getState(): State { return structuredClone(this.state); }
  proposals(): Proposal[] { return structuredClone([...this.pending.values()]); }
  nextId(p: string): string { let id: string; do id = `${p}${++this.counter}`; while (this.state.lines.some((l) => l.id === id)); return id; }

  /** A batch is atomic. User batches apply now; agent batches wait for approval. */
  dispatch(actor: Actor, commands: Command[]): Proposal | null {
    const batch = structuredClone(commands);
    const next = this.preview(batch);
    if (actor === 'user') {
      this.commit(next, { actor, commands: batch });
      return null;
    }
    const proposal = { id: this.nextId('p'), commands: batch, diff: this.diff(next) };
    this.pending.set(proposal.id, proposal);
    return structuredClone(proposal);
  }

  /** Host UI only. Refuses if the result no longer matches the diff that was reviewed. */
  approve(id: string): void {
    const p = this.pending.get(id);
    if (!p) throw new Error(`No proposal ${id}`);
    const next = this.preview(p.commands);
    if (!same(this.diff(next), p.diff)) throw new Error(`Proposal ${id} is out of date; reject and propose again`);
    this.commit(next, { actor: 'agent', commands: p.commands, proposalId: id });
    this.pending.delete(id);
  }

  reject(id: string): void {
    if (!this.pending.delete(id)) throw new Error(`No proposal ${id}`);
  }

  undo(): void { this.dispatch('user', [{ type: 'undo' }]); }

  private preview(commands: Command[]): State {
    if (commands.length === 1 && commands[0]!.type === 'undo') {
      const previous = this.history[this.history.length - 1];
      if (!previous) throw new Error('Nothing to undo');
      return structuredClone(previous);
    }
    const next = structuredClone(this.state);
    for (const c of commands) apply(next, structuredClone(c));
    for (const expr of Object.values(next.wastes)) evaluate(expr, next.wastes);
    abstract(next, this.rounding); // validates every line before anything is committed
    return next;
  }

  private commit(next: State, entry: LogEntry): void {
    if (entry.commands[0]?.type === 'undo') this.history.pop();
    else this.history.push(this.state);
    this.state = next;
    this.log.push(entry);
  }

  private diff(next: State): Diff {
    const lines = (s: State) => Object.fromEntries(s.lines.map((l) => [l.id, l]));
    const quantities = (s: State) =>
      Object.fromEntries(abstract(s, this.rounding).map((i) => [i.key, i.quantity]));
    return structuredClone({
      lines: changes(lines(this.state), lines(next)),
      wastes: changes(this.state.wastes, next.wastes),
      rates: changes(this.state.rates, next.rates),
      quantities: changes(quantities(this.state), quantities(next)),
    });
  }
}

import type { BIMElement, BIMModel, BIMStoreAPI, Id, ViewsState } from './bim-contract';
import { canon, canonicalString, loadFundi, repair, repairViews, saveFundi, sha256Hex } from './fundi-file';
import { isRec, type Rec } from './fundi-migrate';

export interface AutosaveSink { write(key: string, data: Uint8Array): Promise<void>; read(key: string): Promise<Uint8Array | null> }
export interface AutosaveOptions { intervalMs?: number; keepGenerations?: number; snapshotEvery?: number; getViews(): ViewsState }
export interface Autosave { flush(): Promise<boolean>; recover(): Promise<{ model: BIMModel; views: ViewsState } | null>; lastError(): string | null; dispose(): void }
interface Head { seq: number; gen: number; n: number }
interface Diff { remove: Id[]; add: BIMElement[]; modify: BIMElement[]; order?: Id[]; parts: Partial<Omit<BIMModel, 'elements'>>; views?: ViewsState }
const PARTS = ['id', 'meta', 'storeys', 'grids', 'sourceFiles', 'materials', 'unresolved', 'site'] as const;

function applyDiff(els: BIMElement[], d: Diff): BIMElement[] {
  const gone = new Set(d.remove);
  const mod = new Map(d.modify.map(e => [e.id, e]));
  const out = els.filter(e => !gone.has(e.id)).map(e => mod.get(e.id) ?? e).concat(d.add);
  if (!d.order) return out;
  const byId = new Map(out.map(e => [e.id, e]));
  return d.order.flatMap(id => byId.get(id) ?? []);
}
function diffModels(a: BIMModel, b: BIMModel): Diff {
  const old = new Map(a.elements.map(e => [e.id, e]));
  const now = new Set(b.elements.map(e => e.id));
  const d: Diff = { remove: a.elements.filter(e => !now.has(e.id)).map(e => e.id), add: [], modify: [], parts: {} };
  for (const e of b.elements) {
    const prev = old.get(e.id);
    if (!prev) d.add.push(e);
    else if (prev !== e) d.modify.push(e);
  }
  const guess = applyDiff(a.elements, d);
  if (guess.some((e, i) => e.id !== b.elements[i]?.id)) d.order = b.elements.map(e => e.id);
  for (const k of PARTS) if (a[k] !== b[k]) Object.assign(d.parts, { [k]: b[k] });
  return d;
}
async function seal(body: Rec): Promise<Uint8Array> {
  const json = canonicalString(body);
  return new TextEncoder().encode(`${await sha256Hex(new TextEncoder().encode(json))}\n${json}`);
}
async function unseal(sink: AutosaveSink, key: string): Promise<Rec | null> {
  try {
    const bytes = await sink.read(key);
    if (!bytes) return null;
    const text = new TextDecoder().decode(bytes);
    const cut = text.indexOf('\n');
    const json = text.slice(cut + 1);
    if ((await sha256Hex(new TextEncoder().encode(json))) !== text.slice(0, cut)) return null;
    const v: unknown = JSON.parse(json);
    return isRec(v) ? v : null;
  } catch { return null; }
}

export function createAutosave(store: BIMStoreAPI, sink: AutosaveSink, opts: AutosaveOptions): Autosave {
  const interval = opts.intervalMs && opts.intervalMs > 0 ? opts.intervalMs : 30000;
  const keep = Math.max(2, Math.floor(opts.keepGenerations || 3));
  const every = Math.max(0, opts.snapshotEvery ?? 20);
  const snapKey = (gen: number): string => `fundi/snap${gen % keep}`;
  const logKey = (gen: number, i: number): string => `fundi/journal${gen % keep}.${i}`;
  let head: Head | null = null;
  let base: { model: BIMModel; views: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let dead = false;
  let error: string | null = null;
  let chain: Promise<unknown> = Promise.resolve();

  const heads = async (): Promise<Head[]> => {
    const all = await Promise.all([0, 1].map(i => unseal(sink, `fundi/head${i}`)));
    return (all.filter(h => h !== null) as unknown as Head[]).sort((a, b) => b.seq - a.seq);
  };
  const snapshot = async (slot: number): Promise<{ model: BIMModel; views: ViewsState; gen: number } | null> => {
    try {
      const bytes = await sink.read(snapKey(slot));
      if (!bytes) return null;
      const r = await loadFundi(bytes);
      const gen = r.extras.settings?.autosaveGen;
      return r.report.ok && !r.report.tampered && typeof gen === 'number' ? { model: r.model, views: r.views, gen } : null;
    } catch { return null; }
  };
  const scan = async (): Promise<{ model: BIMModel; views: ViewsState; gen: number } | null> => {
    let best: Awaited<ReturnType<typeof snapshot>> = null;
    for (let i = 0; i < keep; i++) {
      const s = await snapshot(i);
      if (s && (!best || s.gen > best.gen)) best = s;
    }
    return best;
  };
  const write = async (): Promise<void> => {
    head ??= (await heads())[0] ?? { seq: 0, gen: (await scan())?.gen ?? 0, n: 0 };
    const model = store.getModel();
    const views = opts.getViews();
    const viewsJson = canonicalString(views);
    if (base && base.model === model && base.views === viewsJson) return;
    const full = !base || head.n >= every || new Set(model.elements.map(e => e.id)).size !== model.elements.length;
    const next: Head = { seq: head.seq + 1, gen: full ? head.gen + 1 : head.gen, n: full ? 0 : head.n + 1 };
    if (full) await sink.write(snapKey(next.gen), await saveFundi(model, views, { settings: { autosaveGen: next.gen } }));
    else {
      const d = diffModels(base!.model, model);
      if (base!.views !== viewsJson) d.views = views;
      await sink.write(logKey(next.gen, next.n), await seal({ gen: next.gen, i: next.n, diff: canon(d) }));
    }
    await sink.write(`fundi/head${next.seq % 2}`, await seal({ ...next }));
    head = next;
    base = { model, views: viewsJson };
  };
  const flush = (): Promise<boolean> => {
    clearTimeout(timer);
    timer = undefined;
    const job = chain.then(async () => {
      if (dead) return false;
      dirty = false;
      try {
        await write();
        error = null;
        return true;
      } catch (e) {
        error = String(e);
        dirty = true;
        arm();
        return false;
      }
    });
    chain = job;
    return job;
  };
  const arm = (): void => {
    if (!dead && dirty && timer === undefined) timer = setTimeout(() => void flush(), interval);
  };
  const off = store.subscribe((_c, source) => {
    if (source === 'selection') return;
    dirty = true;
    arm();
  });
  const recover: Autosave['recover'] = async () => {
    await chain;
    for (const h of await heads()) {
      const s = await snapshot(h.gen);
      if (!s || s.gen !== h.gen) continue;
      let model = s.model;
      let views = s.views;
      for (let i = 1; i <= h.n; i++) {
        const entry = await unseal(sink, logKey(h.gen, i));
        if (!entry || entry.gen !== h.gen || entry.i !== i || !isRec(entry.diff)) break;
        const d = entry.diff as unknown as Diff;
        model = { ...model, ...d.parts, elements: applyDiff(model.elements, d) };
        views = d.views ?? views;
      }
      return { model: repair(model).model, views: repairViews(views) };
    }
    const s = await scan();
    return s && { model: s.model, views: s.views };
  };
  return {
    flush, recover, lastError: () => error,
    dispose() {
      dead = true;
      clearTimeout(timer);
      timer = undefined;
      off();
      base = null;
    },
  };
}

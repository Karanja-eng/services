import type { BIMElement, BIMModel, BIMStoreAPI, Box2, Box3, Command, Discipline, ElementKind, Id, Storey, ValidationIssue, Vec2 } from './bim-contract';
import { Commands, newId } from './bim-store';
import { bounds2, boxUnion } from './geom-core';

export interface OpResult { ok: boolean; id?: Id; ids: Id[]; warnings: string[] }
export interface CopyOptions { kinds?: ElementKind[]; disciplines?: Discipline[]; includeOpenings: boolean; includeFurniture: boolean; includeMEP: boolean; structuralOnly: boolean; replaceExisting: boolean }
export interface CopyResult extends OpResult { idMap: Record<Id, Id>; removed: number; skipped: number }
export interface GhostInfo { belowIds: Id[]; aboveIds: Id[]; opacityBelow: number; opacityAbove: number }
export interface StoreyManager {
  list(): Storey[];
  add(name: string, height: number, position: 'above' | 'below' | number): OpResult;
  rename(id: Id, name: string): OpResult;
  remove(id: Id, mode: 'delete' | 'move', target?: Id): OpResult;
  reorder(idsInOrder: Id[]): OpResult;
  setHeight(id: Id, h: number): OpResult;
  setElevation(id: Id, z: number, o?: { lock?: boolean }): OpResult;
  restack(): OpResult;
  applyFollowStoreyHeight(id: Id): OpResult;
  getActive(): Id | null;
  setActive(id: Id | null): boolean;
  onActiveChange(l: (id: Id | null) => void): () => void;
  copyStorey(sourceId: Id, targetId: Id, opts: CopyOptions): CopyResult;
  duplicateAbove(sourceId: Id, count: number, opts?: Partial<CopyOptions>): CopyResult;
  ghostInfo(activeId: Id): GhostInfo;
  storeyOf(z: number): Storey | null;
  storeysAbove(id: Id): Storey[];
  storeysBelow(id: Id): Storey[];
  bounds(storeyId: Id): Box3 | null;
  validate(): ValidationIssue[];
  dispose(): void;
}

const T = 1e-6;
const fin = (v: number): boolean => Number.isFinite(v);
const rnd = (v: number): number => Math.round(v * 1e6) / 1e6;
const at = (l: Storey[], id: Id): number => l.findIndex(s => s.id === id);
const STRUCT = new Set<ElementKind>(['column', 'beam', 'slab']);

function cl<V>(v: V): V {
  if (Array.isArray(v)) return v.map(x => cl(x)) as unknown as V;
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cl(x)])) as unknown as V;
  return v;
}
const lockedOf = (m: BIMModel): Set<Id> => {
  const v = (m.meta.custom ?? {})['lockedStoreys'];
  return new Set(Array.isArray(v) ? v.filter((x): x is Id => typeof x === 'string') : []);
};
const sameSet = (a: Set<Id>, b: Set<Id>): boolean => a.size === b.size && [...a].every(x => b.has(x));
const lockCmd = (m: BIMModel, s: Set<Id>): Command => Commands.updateMeta({ custom: { ...(m.meta.custom ?? {}), lockedStoreys: [...s].sort() } });
const group = (m: BIMModel): Map<Id, BIMElement[]> => {
  const g = new Map<Id, BIMElement[]>();
  for (const e of m.elements) { const a = g.get(e.storeyId); if (a) a.push(e); else g.set(e.storeyId, [e]); }
  return g;
};

function restackFrom(r: Storey[], from: number, lk: Set<Id>): void {
  for (let j = Math.max(from, 1); j < r.length; j++) {
    const p = r[j - 1], s = r[j];
    if (p && s && !lk.has(s.id)) s.elevation = rnd(p.elevation + p.height);
  }
}
function place(l: Storey[], items: Storey[], k: number, lk: Set<Id>): Storey[] {
  const a = l.map(s => ({ ...s })), b = items.map(s => ({ ...s }));
  const first = b[0], old = a[0];
  if (first) first.elevation = k === 0 && old ? rnd(old.elevation - b.reduce((t, s) => t + s.height, 0)) : first.elevation;
  if (first && !old) first.elevation = 0;
  const r = [...a.slice(0, k), ...b, ...a.slice(k)];
  r.forEach((s, i) => { s.index = i; });
  restackFrom(r, k === 0 ? 1 : k, lk);
  return r;
}
function diff(before: Storey[], after: Storey[]): Command[] {
  const bm = new Map(before.map(s => [s.id, s] as const)), cs: Command[] = [];
  for (const s of after) {
    const o = bm.get(s.id);
    if (!o) continue;
    const p: Partial<Storey> = {};
    if (o.index !== s.index) p.index = s.index;
    if (o.elevation !== s.elevation) p.elevation = s.elevation;
    if (o.height !== s.height) p.height = s.height;
    if (o.name !== s.name) p.name = s.name;
    if (Object.keys(p).length) cs.push(Commands.updateStorey(s.id, p));
  }
  return cs;
}
const fat = (p: Vec2, r: number): Vec2[] => [{ x: p.x - r, y: p.y - r }, { x: p.x + r, y: p.y + r }];
function planPts(e: BIMElement): Vec2[] {
  switch (e.kind) {
    case 'wall': return e.path.flatMap(p => fat(p, e.thickness / 2));
    case 'column': return fat(e.position, Math.max(e.width, e.depth) / 2);
    case 'beam': return [...fat(e.start, e.width / 2), ...fat(e.end, e.width / 2)];
    case 'slab': case 'roof': case 'space': return e.boundary;
    case 'door': case 'window': return fat(e.position, e.width / 2);
    case 'stair': { const r = e.risers * e.treadDepth; return [...fat(e.origin, e.width / 2), ...fat({ x: e.origin.x + Math.cos(e.direction) * r, y: e.origin.y + Math.sin(e.direction) * r }, e.width / 2)]; }
    case 'furniture': return fat(e.position, Math.max(e.width, e.depth) / 2);
    case 'mep_segment': return e.path.map(p => ({ x: p.x, y: p.y }));
    case 'mep_fixture': return [{ x: e.position.x, y: e.position.y }];
  }
}
const norm = (o: Partial<CopyOptions> = {}): CopyOptions => ({ kinds: o.kinds, disciplines: o.disciplines, includeOpenings: o.includeOpenings !== false, includeFurniture: o.includeFurniture !== false, includeMEP: o.includeMEP !== false, structuralOnly: o.structuralOnly === true, replaceExisting: o.replaceExisting === true });
function passes(e: BIMElement, o: CopyOptions): boolean {
  const op = e.kind === 'door' || e.kind === 'window';
  if (o.kinds && o.kinds.length && !o.kinds.includes(e.kind)) return false;
  if (o.disciplines && o.disciplines.length && !o.disciplines.includes(e.discipline)) return false;
  if (!o.includeOpenings && op) return false;
  if (!o.includeFurniture && e.kind === 'furniture') return false;
  if (!o.includeMEP && (e.kind === 'mep_segment' || e.kind === 'mep_fixture')) return false;
  if (o.structuralOnly && !(e.discipline === 'structural' || STRUCT.has(e.kind) || (e.kind === 'wall' && e.function === 'load_bearing') || (op && o.includeOpenings))) return false;
  return true;
}
function copyPlan(src: BIMElement[], tgtEls: BIMElement[], tgt: Id, o: CopyOptions) {
  const sel = src.filter(e => passes(e, o));
  const walls = new Set<Id>(sel.filter(e => e.kind === 'wall').map(e => e.id));
  const map = new Map<Id, Id>(), keep: BIMElement[] = [];
  let skipped = 0;
  for (const e of sel) {
    if ((e.kind === 'door' || e.kind === 'window') && e.hostWallId !== null && !walls.has(e.hostWallId)) { skipped++; continue; }
    keep.push(e); map.set(e.id, newId(e.kind));
  }
  const out = keep.map(e => {
    const c = cl(e);
    c.id = map.get(e.id) ?? e.id; c.storeyId = tgt; delete c.source;
    if (c.kind === 'door' || c.kind === 'window') c.hostWallId = c.hostWallId === null ? null : (map.get(c.hostWallId) ?? null);
    else if ((c.kind === 'mep_segment' || c.kind === 'mep_fixture') && c.circuitId !== null) c.circuitId = map.get(c.circuitId) ?? c.circuitId;
    return c;
  });
  const rm = o.replaceExisting ? tgtEls.filter(e => passes(e, o)).map(e => e.id) : [];
  const cmds: Command[] = [];
  if (rm.length) cmds.push(Commands.removeElements(rm));
  if (out.length) cmds.push(Commands.addElements(out));
  return { cmds, ids: out.map(e => e.id), idMap: Object.fromEntries(map) as Record<Id, Id>, removed: rm.length, skipped };
}

type Plan = { cmds: Command[]; ids?: Id[]; id?: Id; warnings?: string[] };
const fail = (w: string): OpResult => ({ ok: false, ids: [], warnings: [w] });
const failC = (w: string): CopyResult => ({ ...fail(w), idMap: {}, removed: 0, skipped: 0 });

export function createStoreyManager(store: BIMStoreAPI): StoreyManager {
  let activeId: Id | null = null;
  const ls = new Set<(id: Id | null) => void>();
  const sorted = (m: BIMModel): Storey[] => [...m.storeys].sort((a, b) => a.index - b.index || a.elevation - b.elevation || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const getActive = (): Id | null => {
    const l = sorted(store.getModel());
    return activeId !== null && l.some(s => s.id === activeId) ? activeId : (l[0]?.id ?? null);
  };
  const emit = (): void => { const a = getActive(); for (const l of [...ls]) { try { l(a); } catch { /* listener error ignored */ } } };
  const unsub = store.subscribe(() => {
    if (activeId !== null && !store.getModel().storeys.some(s => s.id === activeId)) { activeId = null; emit(); }
  });
  const run = (label: string, cmds: Command[]): boolean => {
    if (!cmds.length) return true;
    try { store.transaction(label, tx => { for (const c of cmds) tx.execute(c); }); return true; } catch { return false; }
  };
  const mutate = (label: string, f: (m: BIMModel, l: Storey[], lk: Set<Id>) => Plan | string): OpResult => {
    try {
      const m = store.getModel(), p = f(m, sorted(m), lockedOf(m));
      if (typeof p === 'string') return fail(p);
      return run(label, p.cmds) ? { ok: true, id: p.id, ids: p.ids ?? [], warnings: p.warnings ?? [] } : fail('transaction failed');
    } catch { return fail('unexpected error'); }
  };
  const followCmds = (els: BIMElement[], h: number): { cmds: Command[]; ids: Id[] } => {
    const t = els.filter(e => (e.kind === 'wall' || e.kind === 'column') && e.props['followStoreyHeight'] === true && e.height !== h);
    return { cmds: t.length ? [Commands.updateElements(t.map(e => ({ id: e.id, patch: { height: h } })))] : [], ids: t.map(e => e.id) };
  };
  const lockDelta = (m: BIMModel, before: Set<Id>, after: Set<Id>): Command[] => (sameSet(before, after) ? [] : [lockCmd(m, after)]);

  return {
    list: () => sorted(store.getModel()).map(s => ({ ...s })),
    add: (name, height, position) => mutate('Add storey', (m, l, lk) => {
      const nm = String(name).trim();
      if (!nm) return 'empty name';
      if (!(fin(height) && height > 0)) return 'invalid height';
      const ai = activeId === null ? -1 : at(l, activeId);
      const k = position === 'above' ? (ai >= 0 ? ai + 1 : l.length) : position === 'below' ? (ai >= 0 ? ai : 0) : fin(position) ? Math.min(l.length, Math.max(0, Math.floor(position))) : l.length;
      const s: Storey = { id: newId('storey'), name: nm, index: k, elevation: 0, height };
      const a = place(l, [s], k, lk), ns = a.find(x => x.id === s.id) ?? s;
      return { cmds: [Commands.addStorey(ns), ...diff(l, a)], id: ns.id, ids: [ns.id], warnings: l.some(x => x.name.trim().toLowerCase() === nm.toLowerCase()) ? ['duplicate storey name'] : [] };
    }),
    rename: (id, name) => mutate('Rename storey', (_m, l) => {
      const nm = String(name).trim();
      if (!nm) return 'empty name';
      if (at(l, id) < 0) return 'unknown storey';
      return { cmds: [Commands.updateStorey(id, { name: nm })], id, ids: [id], warnings: l.some(x => x.id !== id && x.name.trim().toLowerCase() === nm.toLowerCase()) ? ['duplicate storey name'] : [] };
    }),
    remove: (id, mode, target) => mutate('Remove storey', (m, l, lk) => {
      const i = at(l, id);
      if (i < 0) return 'unknown storey';
      if (l.length < 2) return 'cannot remove the last storey';
      const cmds: Command[] = [];
      if (mode === 'move') {
        if (!target || target === id || at(l, target) < 0) return 'invalid move target';
        cmds.push(Commands.removeStorey(id, target));
      } else if (mode === 'delete') {
        const ids = (group(m).get(id) ?? []).map(e => e.id);
        if (ids.length) cmds.push(Commands.removeElements(ids));
        cmds.push(Commands.removeStorey(id));
      } else return 'invalid mode';
      const a = l.filter(s => s.id !== id).map(s => ({ ...s }));
      a.forEach((s, j) => { s.index = j; });
      restackFrom(a, i, lk);
      const nl = new Set(lk); nl.delete(id);
      return { cmds: [...cmds, ...diff(l, a), ...lockDelta(m, lk, nl)], id, ids: [id] };
    }),
    reorder: idsInOrder => mutate('Reorder storeys', (_m, l, lk) => {
      const by = new Map(l.map(s => [s.id, s] as const)), seen = new Set<Id>(), order: Storey[] = [];
      for (const id of Array.isArray(idsInOrder) ? idsInOrder : []) { const s = by.get(id); if (s && !seen.has(id)) { seen.add(id); order.push({ ...s }); } }
      const missing = l.filter(s => !seen.has(s.id));
      order.push(...missing.map(s => ({ ...s })));
      const f = order[0], base = l[0];
      if (!f || !base) return 'no storeys';
      if (!lk.has(f.id)) f.elevation = base.elevation;
      order.forEach((s, i) => { s.index = i; });
      restackFrom(order, 1, lk);
      return { cmds: diff(l, order), ids: order.map(s => s.id), warnings: missing.length ? ['unlisted storeys appended in existing order'] : [] };
    }),
    setHeight: (id, h) => mutate('Set storey height', (m, l, lk) => {
      const i = at(l, id), a = l.map(s => ({ ...s })), s = a[i];
      if (!s) return 'unknown storey';
      if (!(fin(h) && h > 0)) return 'invalid height';
      s.height = h;
      restackFrom(a, i + 1, lk);
      const f = followCmds(group(m).get(id) ?? [], h);
      return { cmds: [...diff(l, a), ...f.cmds], id, ids: f.ids };
    }),
    setElevation: (id, z, o) => mutate('Set storey elevation', (m, l, lk) => {
      const i = at(l, id), a = l.map(s => ({ ...s })), s = a[i];
      if (!s) return 'unknown storey';
      if (!fin(z)) return 'invalid elevation';
      s.elevation = rnd(z);
      const nl = new Set(lk);
      if (o?.lock === true) nl.add(id); else if (o?.lock === false) nl.delete(id);
      restackFrom(a, i + 1, nl);
      return { cmds: [...diff(l, a), ...lockDelta(m, lk, nl)], id, ids: [id] };
    }),
    restack: () => mutate('Restack storeys', (_m, l, lk) => {
      const a = l.map(s => ({ ...s }));
      restackFrom(a, 1, lk);
      return { cmds: diff(l, a), ids: a.map(s => s.id) };
    }),
    applyFollowStoreyHeight: id => mutate('Apply storey height', (m, l) => {
      const s = l.find(x => x.id === id);
      if (!s) return 'unknown storey';
      const f = followCmds(group(m).get(id) ?? [], s.height);
      return { cmds: f.cmds, id, ids: f.ids };
    }),
    getActive,
    setActive: id => {
      if (id !== null && !store.getModel().storeys.some(s => s.id === id)) return false;
      if (id === activeId) return true;
      activeId = id; emit(); return true;
    },
    onActiveChange: l => { ls.add(l); return () => { ls.delete(l); }; },
    copyStorey: (sourceId, targetId, opts) => {
      try {
        const m = store.getModel();
        if (sourceId === targetId) return failC('source equals target');
        if (!m.storeys.some(s => s.id === sourceId) || !m.storeys.some(s => s.id === targetId)) return failC('unknown storey');
        const g = group(m), p = copyPlan(g.get(sourceId) ?? [], g.get(targetId) ?? [], targetId, norm(opts));
        if (!run('Copy storey', p.cmds)) return failC('transaction failed');
        return { ok: true, ids: p.ids, idMap: p.idMap, removed: p.removed, skipped: p.skipped, warnings: [...(p.skipped ? [`${p.skipped} openings skipped (host wall not copied)`] : []), ...(p.cmds.length ? [] : ['nothing to copy'])] };
      } catch { return failC('unexpected error'); }
    },
    duplicateAbove: (sourceId, count, opts) => {
      try {
        const m = store.getModel(), l = sorted(m), i = at(l, sourceId), src = l[i], n = Math.floor(count);
        if (!src) return failC('unknown storey');
        if (!fin(count) || n < 1 || n > 200) return failC('invalid count');
        if (!(fin(src.height) && src.height > 0)) return failC('source storey has invalid height');
        const items: Storey[] = Array.from({ length: n }, (_, j) => ({ id: newId('storey'), name: `Typical ${j + 1}`, index: 0, elevation: 0, height: src.height }));
        const a = place(l, items, i + 1, lockedOf(m));
        const cmds: Command[] = items.map(s => Commands.addStorey(a.find(x => x.id === s.id) ?? s));
        cmds.push(...diff(l, a));
        const g = group(m), o = { ...norm(opts), replaceExisting: false }, ids: Id[] = [], idMap: Record<Id, Id> = {};
        let skipped = 0;
        for (const s of items) {
          const p = copyPlan(g.get(sourceId) ?? [], [], s.id, o);
          cmds.push(...p.cmds); ids.push(...p.ids); Object.assign(idMap, p.idMap); skipped += p.skipped;
        }
        if (!run('Duplicate storey above', cmds)) return failC('transaction failed');
        return { ok: true, id: items[0]?.id, ids: items.map(s => s.id), idMap, removed: 0, skipped, warnings: skipped ? [`${skipped} openings skipped`] : [] };
      } catch { return failC('unexpected error'); }
    },
    ghostInfo: activeIdArg => {
      const m = store.getModel(), l = sorted(m), i = at(l, activeIdArg), g = group(m);
      const ids = (s?: Storey): Id[] => (s ? (g.get(s.id) ?? []).filter(e => !e.hidden && e.kind !== 'space').map(e => e.id) : []);
      if (i < 0) return { belowIds: [], aboveIds: [], opacityBelow: 0, opacityAbove: 0 };
      const belowIds = ids(l[i - 1]), aboveIds = ids(l[i + 1]);
      return { belowIds, aboveIds, opacityBelow: belowIds.length ? 0.3 : 0, opacityAbove: aboveIds.length ? 0.12 : 0 };
    },
    storeyOf: z => {
      if (!fin(z)) return null;
      const l = sorted(store.getModel());
      for (let i = l.length - 1; i >= 0; i--) { const s = l[i]; if (s && fin(s.elevation) && fin(s.height) && z >= s.elevation - T && z < s.elevation + s.height - T) return { ...s }; }
      return null;
    },
    storeysAbove: id => { const l = sorted(store.getModel()), i = at(l, id); return i < 0 ? [] : l.slice(i + 1).map(s => ({ ...s })); },
    storeysBelow: id => { const l = sorted(store.getModel()), i = at(l, id); return i < 0 ? [] : l.slice(0, i).reverse().map(s => ({ ...s })); },
    bounds: id => {
      const m = store.getModel(), s = m.storeys.find(x => x.id === id);
      if (!s) return null;
      let b: Box2 | null = null;
      for (const e of m.elements) {
        if (e.storeyId !== id) continue;
        const p = (planPts(e) ?? []).filter(q => fin(q.x) && fin(q.y));
        if (!p.length) continue;
        const k = bounds2(p);
        b = b ? boxUnion(b, k) : k;
      }
      return b ? { min: { x: b.min.x, y: b.min.y, z: s.elevation }, max: { x: b.max.x, y: b.max.y, z: s.elevation + s.height } } : null;
    },
    validate: () => {
      const l = sorted(store.getModel()), out: ValidationIssue[] = [], names = new Map<string, Storey>();
      for (const s of l) {
        if (!fin(s.elevation)) out.push({ severity: 'error', elementId: s.id, code: 'storey.bad_elevation', message: `Storey "${s.name}" [${s.id}] has a non-finite elevation` });
        if (!(fin(s.height) && s.height > 0)) out.push({ severity: 'error', elementId: s.id, code: 'storey.zero_height', message: `Storey "${s.name}" [${s.id}] has zero or invalid height` });
        const k = s.name.trim().toLowerCase(), f = names.get(k);
        if (f) out.push({ severity: 'warning', elementId: s.id, code: 'storey.duplicate_name', message: `Storey "${s.name}" [${s.id}] duplicates the name of [${f.id}]` });
        else names.set(k, s);
      }
      const byElev = l.filter(s => fin(s.elevation) && fin(s.height) && s.height > 0).sort((a, b) => a.elevation - b.elevation || a.index - b.index);
      let top = -Infinity, topS: Storey | null = null;
      for (const s of byElev) {
        if (topS && s.elevation < top - T) out.push({ severity: 'error', elementId: s.id, code: 'storey.overlap', message: `Storey "${s.name}" [${s.id}] at ${s.elevation} m overlaps "${topS.name}" [${topS.id}] whose top is ${top} m` });
        if (s.elevation + s.height > top) { top = s.elevation + s.height; topS = s; }
      }
      return out;
    },
    dispose: () => { unsub(); ls.clear(); activeId = null; },
  };
}

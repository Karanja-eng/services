import type { BIMElement, BIMModel, ElementKind, Id } from './engine/bim-contract';

export interface ElementFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ModifiedElementDiff {
  id: Id;
  kind: ElementKind;
  changes: ElementFieldChange[];
}

export interface ModelDiff {
  added: Id[];
  removed: Id[];
  modified: ModifiedElementDiff[];
  summary: string;
}

export interface RevisionSnapshot {
  id: Id;
  label: string;
  timestamp: string;
  model: BIMModel;
  fundiBytes?: Uint8Array;
}

const SKIP_KEYS = new Set(['id']);

export function diffModels(prev: BIMModel, next: BIMModel): ModelDiff {
  const prevMap = new Map<Id, BIMElement>(prev.elements.map((e) => [e.id, e]));
  const nextMap = new Map<Id, BIMElement>(next.elements.map((e) => [e.id, e]));

  const added: Id[] = [];
  const removed: Id[] = [];
  const modified: ModifiedElementDiff[] = [];

  for (const [id] of nextMap) {
    if (!prevMap.has(id)) added.push(id);
  }
  for (const [id] of prevMap) {
    if (!nextMap.has(id)) removed.push(id);
  }

  for (const [id, b] of nextMap) {
    const a = prevMap.get(id);
    if (!a) continue;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const changes: ElementFieldChange[] = [];
    for (const k of keys) {
      if (SKIP_KEYS.has(k)) continue;
      const va = (a as unknown as Record<string, unknown>)[k];
      const vb = (b as unknown as Record<string, unknown>)[k];
      if (JSON.stringify(va) !== JSON.stringify(vb)) {
        changes.push({ field: k, before: va, after: vb });
      }
    }
    if (changes.length > 0) {
      modified.push({ id, kind: b.kind, changes });
    }
  }

  const summary = `Added: ${added.length}, Removed: ${removed.length}, Modified: ${modified.length}`;
  return { added, removed, modified, summary };
}

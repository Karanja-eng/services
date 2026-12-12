export type Change = { op: 'add' | 'modify' | 'delete'; entity: { id: string; type?: string; [k: string]: unknown } };

export interface BoqRow {
  item_code: string;
  section: string;
  section_title: string;
  description: string;
  quantity: number;
  unit: string;
  rate_KES: number | null;
  amount_KES: number | null;
  informational: boolean;
  change?: 'added' | 'updated' | 'removed';
  flash?: 'add' | 'delete';
}

interface Totals { total_KES: number; unrated_count: number }

export type QsEvent =
  | ({ kind: 'snapshot'; rows: BoqRow[] } & Totals)
  | ({ kind: 'delta'; rows: BoqRow[] } & Totals)
  | { kind: 'error'; message: string };

export interface QsSyncClient {
  projectId: string;
  /** Call from the BIM store whenever elements are added, modified or deleted. */
  push(changes: Change[]): Promise<void>;
  refresh(): Promise<void>;
  exportBoq(): Promise<Blob>;
  subscribe(listener: (e: QsEvent) => void): () => void;
}

export function createQsSyncClient(projectId: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): QsSyncClient {
  const listeners = new Set<(e: QsEvent) => void>();
  const emit = (e: QsEvent) => listeners.forEach((l) => l(e));
  let pending: Change[] = [];
  let queue: Promise<void> = Promise.resolve();

  // One request at a time, so responses cannot arrive out of order.
  const enqueue = (job: () => Promise<void>) => (queue = queue.then(job).catch((err) => {
    emit({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
  }));

  const post = (url: string, body: unknown) =>
    fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const flush = async () => {
    if (!pending.length) return;
    const batch = pending.slice(0, 2000);
    const res = await post('/api/bim/qs-sync', { project_id: projectId, entities_delta: batch });
    if (res.status >= 400 && res.status < 500) {
      pending = pending.slice(batch.length); // rejected: retrying the same data cannot work
      const body = await res.json().catch(() => null);
      throw new Error(`BOQ not updated, change rejected: ${body?.detail ? JSON.stringify(body.detail) : res.status}`);
    }
    if (!res.ok) throw new Error(`BOQ not updated (${res.status}). Will retry with the next change.`);
    const data = await res.json();
    pending = pending.slice(batch.length);
    emit({ kind: 'delta', rows: data.boq_delta, total_KES: data.total_KES, unrated_count: data.unrated_count });
    await flush();
  };

  return {
    projectId,
    push(changes) {
      pending.push(...changes);
      return enqueue(flush);
    },
    refresh() {
      return enqueue(async () => {
        const res = await fetchImpl(`/api/bim/boq?project_id=${encodeURIComponent(projectId)}`);
        if (!res.ok) throw new Error(`Could not load the BOQ (${res.status})`);
        const data = await res.json();
        emit({ kind: 'snapshot', rows: data.items, total_KES: data.total_KES, unrated_count: data.unrated_count });
      });
    },
    async exportBoq() {
      await queue; // include edits already sent
      if (pending.length) throw new Error('Some changes are not synced yet. Export cancelled.');
      const res = await post('/api/bim/export-boq', { project_id: projectId });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      return res.blob();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

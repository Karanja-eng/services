import type { Markup } from './types';

const QUEUE_KEY = 'fundi.bim.markup.queue.v1';
const cacheKey = (viewId: string) => `fundi.bim.markup.cache.v1:${viewId}`;

export type QueueOp =
  | { kind: 'add'; markup: Markup }
  | { kind: 'resolve'; id: string; project_id: string; view_id: string }
  | { kind: 'delete'; id: string; project_id: string; view_id: string };

function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; }
  catch { return fallback; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota/private mode: stay in memory */ }
}

export const loadQueue = (): QueueOp[] => read<QueueOp[]>(QUEUE_KEY, []);
export const saveQueue = (q: QueueOp[]) => write(QUEUE_KEY, q);
/** Last server snapshot per view so site staff can still see markups with no signal. */
export const loadCache = (viewId: string): Markup[] => read<Markup[]>(cacheKey(viewId), []);
export const saveCache = (viewId: string, m: Markup[]) => write(cacheKey(viewId), m);

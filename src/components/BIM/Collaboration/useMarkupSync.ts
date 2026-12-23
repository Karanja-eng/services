import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Markup, NewMarkup } from './types';
import { loadCache, loadQueue, QueueOp, saveCache, saveQueue } from './offlineQueue';

export type SyncStatus = 'live' | 'polling' | 'offline';

export interface SyncOptions {
  projectId: string;
  viewId: string;
  author: string;
  apiBase?: string;
  wsBaseUrl?: string;
  pollMs?: number;
  headers?: Record<string, string>;
}

const uid = () =>
  (globalThis.crypto?.randomUUID?.().replace(/-/g, '')) ??
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

const byTime = (a: Markup, b: Markup) => a.timestamp.localeCompare(b.timestamp);
const upsert = (list: Markup[], m: Markup) => [...list.filter(x => x.id !== m.id), m].sort(byTime);

/** Server truth + still-queued local ops = what the user should see. */
function overlay(server: Markup[], queue: QueueOp[], viewId: string): Markup[] {
  const map = new Map(server.map(m => [m.id, m]));
  for (const op of queue) {
    if (op.kind === 'add') { if (op.markup.view_id === viewId && !map.has(op.markup.id)) map.set(op.markup.id, op.markup); }
    else if (op.kind === 'resolve') { const m = map.get(op.id); if (m) map.set(op.id, { ...m, resolved: true }); }
    else map.delete(op.id);
  }
  return [...map.values()].sort(byTime);
}

export function useMarkupSync({
  projectId, viewId, author,
  apiBase = '/api/bim/markup', wsBaseUrl, pollMs = 10_000, headers,
}: SyncOptions) {
  const [server, setServer] = useState<Markup[]>(() => loadCache(viewId));
  const [queue, setQueue] = useState<QueueOp[]>(loadQueue);
  const [status, setStatus] = useState<SyncStatus>(
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'polling');

  const queueRef = useRef(queue);
  const viewRef = useRef(viewId);
  const flushing = useRef(false);
  const hdr = useRef({ 'Content-Type': 'application/json', ...headers });
  hdr.current = { 'Content-Type': 'application/json', ...headers };

  const setQ = useCallback((fn: (q: QueueOp[]) => QueueOp[]) => {
    const next = fn(queueRef.current);
    queueRef.current = next;
    saveQueue(next);
    setQueue(next);
  }, []);

  // ---- view change: show cached snapshot immediately, then refetch
  const refetch = useCallback(async () => {
    const forView = viewRef.current;
    try {
      const r = await fetch(`${apiBase}?view_id=${encodeURIComponent(forView)}`, { headers: hdr.current, credentials: 'include' });
      if (!r.ok || forView !== viewRef.current) return;
      const list: Markup[] = await r.json();
      setServer(list);
      saveCache(forView, list);
    } catch { /* offline: keep cache */ }
  }, [apiBase]);

  useEffect(() => { viewRef.current = viewId; setServer(loadCache(viewId)); void refetch(); }, [viewId, projectId, refetch]);

  // ---- outbound queue (offline-safe; server upsert-by-id makes retries idempotent)
  const send = useCallback((op: QueueOp): Promise<Response> => {
    const init = { headers: hdr.current, credentials: 'include' as const };
    if (op.kind === 'add') return fetch(apiBase, { ...init, method: 'POST', body: JSON.stringify(op.markup) });
    if (op.kind === 'resolve') return fetch(`${apiBase}/${op.id}/resolve`, { ...init, method: 'PATCH' });
    return fetch(`${apiBase}/${op.id}`, { ...init, method: 'DELETE' });
  }, [apiBase]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      while (queueRef.current.length) {
        const op = queueRef.current[0];
        let res: Response;
        try { res = await send(op); } catch { break; }                 // no network: keep queue
        if (res.status >= 500 || res.status === 401 || res.status === 429) break; // retry later
        if (res.ok && op.kind !== 'delete') {
          const saved: Markup = await res.json();
          if (saved.view_id === viewRef.current) setServer(s => upsert(s, saved));
        } else if (res.ok && op.kind === 'delete') {
          setServer(s => s.filter(m => m.id !== op.id));
        } // other 4xx (validation / already gone): drop the op, it can never succeed
        setQ(q => q.slice(1));
      }
    } finally { flushing.current = false; }
  }, [send, setQ]);

  // ---- WebSocket room bim_{project_id} with backoff reconnect
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const base = wsBaseUrl ?? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;
    const url = `${base}/ws/bim/${encodeURIComponent(projectId)}`;

    const schedule = () => { attempt++; timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempt)); };
    function connect() {
      if (stopped || navigator.onLine === false) return;
      try { ws = new WebSocket(url); } catch { schedule(); return; }
      ws.onopen = () => { attempt = 0; setStatus('live'); void refetch(); void flush(); };
      ws.onmessage = (e: MessageEvent) => {
        let msg: any;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.event === 'markup_added' || msg.event === 'markup_resolved') {
          const m = msg.markup as Markup;
          if (m.view_id === viewRef.current) setServer(s => upsert(s, m));
        } else if (msg.event === 'markup_deleted') {
          setServer(s => s.filter(m => m.id !== msg.id));
        }
      };
      ws.onerror = () => ws?.close();
      ws.onclose = () => {
        ws = null;
        if (stopped) return;
        setStatus(navigator.onLine === false ? 'offline' : 'polling');
        schedule();
      };
    }
    const onOnline = () => { setStatus(s => (s === 'live' ? s : 'polling')); if (!ws) { clearTimeout(timer); connect(); } void flush(); void refetch(); };
    const onOffline = () => setStatus('offline');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    connect();
    return () => {
      stopped = true; clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (ws) { ws.onclose = null; ws.close(); }
    };
  }, [projectId, wsBaseUrl, refetch, flush]);

  // ---- fallback polling whenever the socket isn't live
  useEffect(() => {
    if (status === 'live') return;
    const t = setInterval(() => { if (navigator.onLine !== false) { void refetch(); void flush(); } }, pollMs);
    return () => clearInterval(t);
  }, [status, pollMs, refetch, flush]);

  useEffect(() => { void flush(); }, [flush]); // replay anything left from a previous session

  const add = useCallback((n: NewMarkup): Markup => {
    const m: Markup = { id: uid(), project_id: projectId, view_id: viewId, ...n, author,
      timestamp: new Date().toISOString(), resolved: false };
    setQ(q => [...q, { kind: 'add', markup: m }]);
    void flush();
    return m;
  }, [projectId, viewId, author, setQ, flush]);

  const resolve = useCallback((id: string) => {
    setQ(q => [...q, { kind: 'resolve', id, project_id: projectId, view_id: viewId }]);
    void flush();
  }, [projectId, viewId, setQ, flush]);

  const remove = useCallback((id: string) => {
    setQ(q => [...q, { kind: 'delete', id, project_id: projectId, view_id: viewId }]);
    void flush();
  }, [projectId, viewId, setQ, flush]);

  const markups = useMemo(() => overlay(server, queue, viewId), [server, queue, viewId]);
  return { markups, status, pending: queue.length, add, resolve, remove };
}

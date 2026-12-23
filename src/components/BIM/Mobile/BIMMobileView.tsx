import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

/* ---------- types ---------- */
export interface NavItem { id: string; name: string; type: string; storeyId?: string; thumbnailUrl?: string }
export interface NavGroup { id: string; label: string; items: NavItem[] }
export interface Markup {
  id: string; view_id: string; type: "pin" | "cloud" | "arrow" | "stamp";
  geometry: string; text?: string; colour: string; author: string; timestamp: string; resolved: boolean;
}
export interface BIMMobileViewProps {
  projectId: string;
  groups: NavGroup[];
  author: string;
  initialViewId?: string;
  wsUrl?: string; // defaults to ws(s)://host/ws/bim_{projectId}
}
type Mode = "list" | "drawing" | "markup" | "3d";
export interface Transform { scale: number; tx: number; ty: number }
export const MIN_SCALE = 1, MAX_SCALE = 8, DOUBLE_TAP_SCALE = 1.5;
const LONG_PRESS_MS = 500, MOVE_TOLERANCE = 10, SWIPE_MIN = 60, QUEUE_KEY = "fundi_bim_markup_queue";

/* ---------- pure helpers (exported for tests) ---------- */
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Scale about the pinch centroid; the content point under the centroid stays put. Also pans with centroid drift. */
export function pinchTransform(
  prev: Transform, startDist: number, curDist: number,
  startCentroid: { x: number; y: number }, curCentroid: { x: number; y: number }
): Transform {
  if (startDist <= 0) return prev;
  const scale = clamp(prev.scale * (curDist / startDist), MIN_SCALE, MAX_SCALE);
  const k = scale / prev.scale;
  return {
    scale,
    tx: curCentroid.x - (startCentroid.x - prev.tx) * k,
    ty: curCentroid.y - (startCentroid.y - prev.ty) * k,
  };
}

export function zoomAt(prev: Transform, scale: number, p: { x: number; y: number }): Transform {
  const s = clamp(scale, MIN_SCALE, MAX_SCALE), k = s / prev.scale;
  return s === 1 ? { scale: 1, tx: 0, ty: 0 } : { scale: s, tx: p.x - (p.x - prev.tx) * k, ty: p.y - (p.y - prev.ty) * k };
}

export function parseViewBox(svg: string): [number, number, number, number] | null {
  const m = /viewBox="([-\d.\s]+)"/.exec(svg);
  if (!m) return null;
  const v = m[1].trim().split(/\s+/).map(Number);
  return v.length === 4 && v.every(Number.isFinite) ? (v as [number, number, number, number]) : null;
}

/** Container-local px (untransformed) -> SVG viewBox coordinates (preserveAspectRatio meet). */
export function toSvgPoint(px: number, py: number, box: [number, number, number, number], w: number, h: number) {
  const [vx, vy, vw, vh] = box, k = Math.min(w / vw, h / vh);
  return { x: vx + (px - (w - vw * k) / 2) / k, y: vy + (py - (h - vh * k) / 2) / k };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const flatten = (g: NavGroup[]) => g.flatMap((x) => x.items).filter((i) => i.type !== "3d");

/* ---------- hooks ---------- */
function useOnline() {
  const [on, setOn] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const u = () => setOn(true), d = () => setOn(false);
    window.addEventListener("online", u); window.addEventListener("offline", d);
    return () => { window.removeEventListener("online", u); window.removeEventListener("offline", d); };
  }, []);
  return on;
}

function useDrawing(item?: NavItem) {
  const [svg, setSvg] = useState(""); const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null); const [fromCache, setFromCache] = useState(false);
  useEffect(() => {
    if (!item) return;
    const ctl = new AbortController(); setLoading(true); setError(null);
    const q = new URLSearchParams({ view_id: item.id, ...(item.storeyId ? { storey_id: item.storeyId } : {}) });
    fetch(`/api/bim/view-svg?${q}`, { signal: ctl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 503 ? "Not available offline" : `Failed (${r.status})`);
        setFromCache(r.headers.get("X-Offline-Cache") === "1"); setSvg(await r.text());
      })
      .catch((e) => { if (e.name !== "AbortError") { setError(e.message); setSvg(""); } })
      .finally(() => setLoading(false));
    return () => ctl.abort();
  }, [item?.id, item?.storeyId]);
  return { svg, loading, error, fromCache };
}

function useMarkups(viewId: string | undefined, projectId: string, author: string, online: boolean, wsUrl?: string) {
  const [markups, setMarkups] = useState<Markup[]>([]);
  const queue = () => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]") as Markup[]; } catch { return []; } };
  const saveQueue = (q: Markup[]) => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch { /* storage full */ } };
  const post = (m: Markup) => fetch("/api/bim/markup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m) }).then((r) => { if (!r.ok) throw new Error("post"); });

  const load = useCallback(() => {
    if (!viewId || !navigator.onLine) return;
    fetch(`/api/bim/markup?view_id=${encodeURIComponent(viewId)}`).then((r) => r.json())
      .then((list: Markup[]) => setMarkups(list.filter((m) => !m.resolved))).catch(() => {});
  }, [viewId]);

  useEffect(() => { setMarkups(queue().filter((m) => m.view_id === viewId)); load(); }, [viewId, load]);

  // Real-time: WebSocket room bim_{projectId}; falls back to 10 s polling.
  useEffect(() => {
    if (!viewId || !online) return;
    let ws: WebSocket | null = null, poll: ReturnType<typeof setInterval> | undefined;
    const startPoll = () => { if (!poll) poll = setInterval(load, 10_000); };
    try {
      const url = wsUrl || `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws/bim_${projectId}`;
      ws = new WebSocket(url);
      ws.onmessage = (ev) => {
        try {
          const { event, markup, id } = JSON.parse(ev.data);
          if (event === "markup_added" && markup?.view_id === viewId)
            setMarkups((p) => (p.some((m) => m.id === markup.id) ? p : [...p, markup]));
          if (event === "markup_resolved") setMarkups((p) => p.filter((m) => m.id !== (id ?? markup?.id)));
        } catch { /* ignore malformed */ }
      };
      ws.onerror = ws.onclose = startPoll;
    } catch { startPoll(); }
    return () => { ws?.close(); if (poll) clearInterval(poll); };
  }, [viewId, projectId, online, wsUrl, load]);

  // Flush offline queue on reconnect.
  useEffect(() => {
    if (!online) return;
    const q = queue(); if (!q.length) return;
    Promise.allSettled(q.map(post)).then((res) => saveQueue(q.filter((_, i) => res[i].status === "rejected")));
  }, [online]);

  const addPin = useCallback((x: number, y: number, text: string) => {
    if (!viewId) return;
    const m: Markup = { id: `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, view_id: viewId, type: "pin",
      geometry: `M${r2(x)} ${r2(y)}`, text, colour: "#d32f2f", author, timestamp: new Date().toISOString(), resolved: false };
    setMarkups((p) => [...p, m]); // optimistic: visible immediately, well inside the 1 s sync target
    post(m).catch(() => saveQueue([...queue(), m]));
  }, [viewId, author]);

  return { markups, addPin };
}

/* ---------- component ---------- */
const BIMMobileView: React.FC<BIMMobileViewProps> = ({ projectId, groups, author, initialViewId, wsUrl }) => {
  const views = useMemo(() => flatten(groups), [groups]);
  const [mode, setMode] = useState<Mode>("list");
  const [viewId, setViewId] = useState<string | undefined>(initialViewId ?? views[0]?.id);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [t, setT] = useState<Transform>({ scale: 1, tx: 0, ty: 0 });
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [installEvt, setInstallEvt] = useState<any>(null);
  const [showInstall, setShowInstall] = useState(false);
  const online = useOnline();

  const idx = views.findIndex((v) => v.id === viewId);
  const item = views[idx] ?? groups.flatMap((g) => g.items).find((i) => i.id === viewId);
  const { svg, loading, error, fromCache } = useDrawing(mode === "drawing" || mode === "markup" ? item : undefined);
  const { markups, addPin } = useMarkups(viewId, projectId, author, online, wsUrl);
  const box = useMemo(() => parseViewBox(svg), [svg]);

  const stageRef = useRef<HTMLDivElement>(null);
  const tRef = useRef(t); tRef.current = t;
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; c: { x: number; y: number }; base: Transform } | null>(null);
  const press = useRef<{ x: number; y: number; timer?: ReturnType<typeof setTimeout>; moved: boolean; lx: number; ly: number } | null>(null);
  const lastTap = useRef(0);

  /* PWA: register SW, first-visit install prompt */
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/service-worker.js").catch(() => {});
    const h = (e: Event) => {
      e.preventDefault(); setInstallEvt(e);
      try { if (!localStorage.getItem("fundi_bim_a2hs_seen")) setShowInstall(true); } catch { setShowInstall(true); }
    };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  const dismissInstall = (accept: boolean) => {
    try { localStorage.setItem("fundi_bim_a2hs_seen", "1"); } catch { /* ignore */ }
    if (accept) installEvt?.prompt?.();
    setShowInstall(false);
  };

  const select = useCallback((id: string, m: Mode = "drawing") => { setViewId(id); setMode(m); setT({ scale: 1, tx: 0, ty: 0 }); setDraft(null); }, []);
  const step = useCallback((d: 1 | -1) => { const n = views[idx + d]; if (n) select(n.id, mode === "markup" ? "markup" : "drawing"); }, [views, idx, mode, select]);

  const local = (e: React.PointerEvent) => { const r = stageRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  const onDown = (e: React.PointerEvent) => {
    const p = local(e); ptrs.current.set(e.pointerId, p);
    (e.currentTarget as any).setPointerCapture?.(e.pointerId);
    if (ptrs.current.size === 2) {
      clearTimeout(press.current?.timer);
      const [a, b] = [...ptrs.current.values()];
      gesture.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, base: tRef.current };
      press.current = null; return;
    }
    const timer = setTimeout(() => {
      const s = press.current; if (!s || s.moved) return;
      const r = stageRef.current!.getBoundingClientRect(), tr = tRef.current;
      if (box) setDraft(toSvgPoint((s.x - tr.tx) / tr.scale, (s.y - tr.ty) / tr.scale, box, r.width, r.height));
      press.current = null;
    }, LONG_PRESS_MS);
    press.current = { ...p, timer, moved: false, lx: p.x, ly: p.y };
  };

  const onMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    const p = local(e); ptrs.current.set(e.pointerId, p);
    if (ptrs.current.size === 2 && gesture.current) {
      const [a, b] = [...ptrs.current.values()], g = gesture.current;
      setT(pinchTransform(g.base, g.dist, Math.hypot(a.x - b.x, a.y - b.y), g.c, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
      return;
    }
    const s = press.current; if (!s) return;
    if (Math.hypot(p.x - s.x, p.y - s.y) > MOVE_TOLERANCE) { s.moved = true; clearTimeout(s.timer); }
    if (s.moved && tRef.current.scale > 1.05) { // one-finger pan when zoomed
      const dx = p.x - s.lx, dy = p.y - s.ly;
      setT((c) => ({ ...c, tx: c.tx + dx, ty: c.ty + dy }));
    }
    s.lx = p.x; s.ly = p.y;
  };

  const onUp = (e: React.PointerEvent) => {
    const p = local(e); ptrs.current.delete(e.pointerId);
    if (gesture.current) { if (ptrs.current.size < 2) gesture.current = null; return; }
    const s = press.current; press.current = null; if (!s) return; clearTimeout(s.timer);
    const dx = p.x - s.x, dy = p.y - s.y;
    if (tRef.current.scale <= 1.05 && Math.abs(dx) > SWIPE_MIN && Math.abs(dy) < 40) { step(dx < 0 ? 1 : -1); return; } // swipe left = next
    if (!s.moved) {
      const now = Date.now();
      if (now - lastTap.current < 300) { // double-tap: 150% at tap point, or back to fit
        setT((c) => (c.scale >= DOUBLE_TAP_SCALE ? zoomAt(c, 1, p) : zoomAt(c, DOUBLE_TAP_SCALE, p)));
        lastTap.current = 0;
      } else lastTap.current = now;
    }
  };

  const saveDraft = () => { if (draft && draftText.trim()) addPin(draft.x, draft.y, draftText.trim()); setDraft(null); setDraftText(""); };

  const bannerOffline = !online || fromCache;

  return (
    <div className="bim-mobile" style={{ display: "flex", flexDirection: "column", height: "100dvh", background: "var(--surface-1, #fff)", color: "var(--text-1, #111)" }}>
      {bannerOffline && (
        <div role="status" style={{ background: "#9e9e9e", color: "#fff", padding: "6px 12px", fontSize: 13, textAlign: "center" }}>
          Offline — showing cached version
        </div>
      )}
      {showInstall && (
        <div role="dialog" aria-label="Install app" style={{ display: "flex", gap: 8, padding: 10, background: "var(--color-primary, #0b5cad)", color: "#fff", alignItems: "center" }}>
          <span style={{ flex: 1, fontSize: 14 }}>Add Fundi Studio to your Home Screen</span>
          <button onClick={() => dismissInstall(true)}>Add to Home Screen</button>
          <button onClick={() => dismissInstall(false)} aria-label="Dismiss">✕</button>
        </div>
      )}

      <nav style={{ display: "flex", borderBottom: "1px solid #ddd" }} aria-label="View mode">
        {(["list", "drawing", "markup", "3d"] as Mode[]).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}
            style={{ flex: 1, minHeight: 48, fontWeight: mode === m ? 700 : 400, background: "none", border: 0, borderBottom: mode === m ? "3px solid var(--color-primary, #0b5cad)" : "3px solid transparent" }}>
            {m === "3d" ? "3D" : m[0].toUpperCase() + m.slice(1)}
          </button>
        ))}
      </nav>

      {mode === "list" && (
        <div style={{ overflowY: "auto", flex: 1 }}>
          {groups.map((g) => (
            <section key={g.id}>
              <button aria-expanded={!!open[g.id]} onClick={() => setOpen((o) => ({ ...o, [g.id]: !o[g.id] }))}
                style={{ width: "100%", minHeight: 48, textAlign: "left", padding: "0 16px", fontWeight: 600, background: "var(--surface-2, #f5f5f5)", border: 0 }}>
                {open[g.id] ? "▾" : "▸"} {g.label} ({g.items.length})
              </button>
              {open[g.id] && g.items.map((i) => (
                <button key={i.id} onClick={() => select(i.id, i.type === "3d" ? "3d" : "drawing")}
                  style={{ display: "block", width: "100%", minHeight: 48, textAlign: "left", padding: "0 32px", background: "none", border: 0, borderBottom: "1px solid #eee", fontWeight: i.id === viewId ? 700 : 400 }}>
                  {i.name}
                </button>
              ))}
            </section>
          ))}
        </div>
      )}

      {(mode === "drawing" || mode === "markup") && (
        <div style={{ position: "relative", flex: 1, overflow: "hidden", touchAction: "none", background: "#fafafa" }}>
          {loading && <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>Loading drawing…</div>}
          {error && !svg && <div role="alert" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>{error}</div>}
          <div ref={stageRef} data-testid="stage" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            style={{ position: "absolute", inset: 0, touchAction: "none" }}>
            <div data-testid="transform-layer" data-scale={t.scale}
              style={{ position: "absolute", inset: 0, transformOrigin: "0 0", transform: `translate(${t.tx}px, ${t.ty}px) scale(${t.scale})`, willChange: "transform" }}>
              <div style={{ position: "absolute", inset: 0 }} className="bim-svg-host" dangerouslySetInnerHTML={{ __html: svg }} />
              {mode === "markup" && box && (
                <svg viewBox={box.join(" ")} preserveAspectRatio="xMidYMid meet" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
                  {markups.map((m) => {
                    const pt = /^M\s*([-\d.]+)[ ,]([-\d.]+)/.exec(m.geometry);
                    return m.type === "pin" && pt ? (
                      <g key={m.id} data-testid="pin" transform={`translate(${pt[1]} ${pt[2]})`}>
                        <circle r={box[2] * 0.012} fill={m.colour} stroke="#fff" strokeWidth={box[2] * 0.002} />
                        {m.text && <title>{m.text}</title>}
                      </g>
                    ) : <path key={m.id} d={m.geometry} stroke={m.colour} fill="none" strokeWidth={box[2] * 0.002} />;
                  })}
                </svg>
              )}
            </div>
          </div>
          <div style={{ position: "absolute", bottom: 8, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 12, pointerEvents: "none" }}>
            <span style={{ background: "#000a", color: "#fff", borderRadius: 12, padding: "2px 10px", fontSize: 12 }}>
              {item?.name} · {idx + 1}/{views.length} · {Math.round(t.scale * 100)}%
            </span>
          </div>
        </div>
      )}

      {mode === "3d" && (
        <div style={{ flex: 1, display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
          {item?.thumbnailUrl ? <img src={item.thumbnailUrl} alt={`${item.name} 3D thumbnail`} style={{ maxWidth: "100%", maxHeight: "60%" }} /> : <div>No thumbnail available</div>}
          <p style={{ color: "#666" }}>3D view is disabled on mobile. Open Fundi Studio on a desktop to explore the model.</p>
        </div>
      )}

      {draft && (
        <div role="dialog" aria-label="Add pin comment" style={{ position: "fixed", left: 0, right: 0, bottom: 0, padding: 12, background: "#fff", boxShadow: "0 -2px 12px #0004" }}>
          <textarea autoFocus value={draftText} onChange={(e) => setDraftText(e.target.value)} placeholder="Comment" style={{ width: "100%", minHeight: 72, fontSize: 16 }} />
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button style={{ flex: 1, minHeight: 48 }} onClick={() => { setDraft(null); setDraftText(""); }}>Cancel</button>
            <button style={{ flex: 1, minHeight: 48, fontWeight: 700 }} onClick={saveDraft}>Add pin</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default BIMMobileView;

import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Markup, MarkupTool, MarkupType, NewMarkup, STAMPS, ViewBox } from './types';
import { arrowPath, cloudPath, parseAnchor, parseArrow, pinPath, Pt } from './geometry';
import { useMarkupSync } from './useMarkupSync';

const COLOURS: Record<Exclude<MarkupType, 'stamp'>, string> = { pin: '#1E88E5', cloud: '#E53935', arrow: '#FB8C00' };
const STAMP_COLOURS: Record<string, string> = {
  APPROVED: '#2E7D32', 'REVISION REQUIRED': '#C62828', 'FOR INFORMATION': '#1565C0',
};
const LABEL: Record<MarkupType, string> = { pin: 'Comment', cloud: 'Revision cloud', arrow: 'Arrow', stamp: 'Stamp' };
const LONG_PRESS_MS = 500;
const MOVE_PX = 8;
const CLOUD_ARC_PX = 24;

export interface MarkupLayerProps {
  projectId: string;
  viewId: string;
  /** World rectangle the underlying view currently shows; markups pan/zoom with it. */
  viewBox: ViewBox;
  author: string;
  /** Site/markup-only mode: view + open threads, no drawing, erasing or resolving. */
  readOnly?: boolean;
  showToolbar?: boolean;
  initialTool?: MarkupTool;
  onToolChange?: (t: MarkupTool) => void;
  apiBase?: string;
  wsBaseUrl?: string;
  pollMs?: number;
  headers?: Record<string, string>;
}

type Gesture = {
  kind: 'tap' | 'pin' | 'stamp' | 'arrow' | 'cloud';
  startClient: Pt; start: Pt; pts: Pt[]; moved: boolean; consumed: boolean; timer?: number;
};
type Draft = { type: 'cloud'; pts: Pt[] } | { type: 'arrow'; a: Pt; b: Pt } | null;
type Composer = { type: MarkupType; geometry: string; left: number; top: number; text: string } | null;
type Picker = { at: Pt; left: number; top: number } | null;

const isCoarse = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

export function MarkupLayer({
  projectId, viewId, viewBox, author, readOnly = false, showToolbar = true,
  initialTool, onToolChange, apiBase, wsBaseUrl, pollMs, headers,
}: MarkupLayerProps) {
  const { markups, status, pending, add, resolve, remove } =
    useMarkupSync({ projectId, viewId, author, apiBase, wsBaseUrl, pollMs, headers });

  const [tool, setToolState] = useState<MarkupTool>(initialTool ?? (isCoarse() ? 'auto' : 'none'));
  const [showResolved, setShowResolved] = useState(false);
  const [draft, setDraft] = useState<Draft>(null);
  const [composer, setComposer] = useState<Composer>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [k, setK] = useState(1); // world units per CSS px (keeps glyphs a constant on-screen size)

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pointers = useRef(new Map<number, Pt>());
  const g = useRef<Gesture | null>(null);

  const setTool = (t: MarkupTool) => { setToolState(t); setComposer(null); setPicker(null); setSelectedId(null); onToolChange?.(t); };
  const drawing = !readOnly && ['auto', 'pin', 'cloud', 'arrow', 'stamp'].includes(tool);

  useLayoutEffect(() => {
    const measure = () => {
      const w = svgRef.current?.getBoundingClientRect().width || viewBox.w;
      setK(viewBox.w / w);
    };
    measure();
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewBox.w]);

  const rect = () => svgRef.current!.getBoundingClientRect();
  const toWorld = (cx: number, cy: number): Pt => {
    const r = rect();
    return { x: viewBox.x + ((cx - r.left) / (r.width || viewBox.w)) * viewBox.w,
             y: viewBox.y + ((cy - r.top) / (r.height || viewBox.h)) * viewBox.h };
  };
  const toLocal = (p: Pt) => {
    const r = rect();
    return { left: ((p.x - viewBox.x) / viewBox.w) * r.width, top: ((p.y - viewBox.y) / viewBox.h) * r.height };
  };
  const popupPos = (cx: number, cy: number) => {
    const r = rect();
    return { left: Math.max(8, Math.min(cx - r.left, Math.max(8, r.width - 272))),
             top: Math.max(8, Math.min(cy - r.top, Math.max(8, r.height - 200))) };
  };
  const centroid = (): Pt => {
    const v = [...pointers.current.values()];
    return { x: v.reduce((s, p) => s + p.x, 0) / v.length, y: v.reduce((s, p) => s + p.y, 0) / v.length };
  };
  const clearTimer = () => { if (g.current?.timer) { clearTimeout(g.current.timer); g.current.timer = undefined; } };

  const openComposer = (type: MarkupType, geometry: string, client: Pt) =>
    setComposer({ type, geometry, ...popupPos(client.x, client.y), text: '' });
  const openPicker = (at: Pt, client: Pt) => setPicker({ at, ...popupPos(client.x, client.y) });

  // ---------- pointer gestures (mouse, pen, touch share one code path) ----------
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing) return;
    e.preventDefault?.();
    svgRef.current?.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2 && (tool === 'auto' || tool === 'cloud')) {
      clearTimer();                                  // two fingers => cloud, cancels pin/long-press
      const c = centroid();
      g.current = { kind: 'cloud', startClient: c, start: toWorld(c.x, c.y), pts: [toWorld(c.x, c.y)], moved: true, consumed: false };
      return;
    }
    if (pointers.current.size > 1) return;
    const start = toWorld(e.clientX, e.clientY);
    const gg: Gesture = {
      kind: tool === 'auto' ? 'tap' : (tool as Gesture['kind']),
      startClient: { x: e.clientX, y: e.clientY }, start, pts: [start], moved: false, consumed: false,
    };
    if (tool === 'auto') {
      gg.timer = window.setTimeout(() => {
        if (g.current === gg && !gg.moved) { gg.consumed = true; openPicker(gg.start, gg.startClient); }
      }, LONG_PRESS_MS);
    }
    g.current = gg;
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const gg = g.current;
    if (!gg) return;
    if (!gg.moved && Math.hypot(e.clientX - gg.startClient.x, e.clientY - gg.startClient.y) > MOVE_PX) {
      gg.moved = true; clearTimer();
    }
    if (!gg.moved) return;
    if (gg.kind === 'cloud') {
      const c = pointers.current.size >= 2 ? centroid() : { x: e.clientX, y: e.clientY };
      gg.pts.push(toWorld(c.x, c.y));
      setDraft({ type: 'cloud', pts: [...gg.pts] });
    } else if (gg.kind === 'arrow') {
      setDraft({ type: 'arrow', a: gg.start, b: toWorld(e.clientX, e.clientY) });
    }
  };

  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const had = pointers.current.delete(e.pointerId);
    const gg = g.current;
    if (!had || !gg) return;
    clearTimer();
    g.current = null;
    setDraft(null);
    if (gg.consumed) return;
    const at = { x: e.clientX, y: e.clientY };
    if (gg.kind === 'cloud') {
      const d = cloudPath(gg.pts, CLOUD_ARC_PX * k);
      if (d) openComposer('cloud', d, at);
    } else if ((gg.kind === 'tap' || gg.kind === 'pin') && !gg.moved) {
      openComposer('pin', pinPath(gg.start), at);
    } else if (gg.kind === 'stamp' && !gg.moved) {
      openPicker(gg.start, at);
    } else if (gg.kind === 'arrow') {
      const end = toWorld(e.clientX, e.clientY);
      if (Math.hypot(end.x - gg.start.x, end.y - gg.start.y) > MOVE_PX * k) openComposer('arrow', arrowPath(gg.start, end), at);
    }
  };

  const onCancel = () => { clearTimer(); g.current = null; pointers.current.clear(); setDraft(null); };

  const saveComposer = () => {
    if (!composer) return;
    const text = composer.text.trim();
    if (composer.type === 'pin' && !text) return;
    const n: NewMarkup = { type: composer.type, geometry: composer.geometry, text: text || undefined,
      colour: COLOURS[composer.type as keyof typeof COLOURS] };
    add(n);
    setComposer(null);
  };

  const placeStamp = (label: string) => {
    if (!picker) return;
    add({ type: 'stamp', geometry: pinPath(picker.at), text: label, colour: STAMP_COLOURS[label] });
    setPicker(null);
  };

  const onShapeClick = (m: Markup) => {
    if (tool === 'erase' && !readOnly) { remove(m.id); setSelectedId(null); return; }
    setSelectedId(m.id);
  };

  const visible = markups.filter(m => showResolved || !m.resolved);
  const selected = selectedId ? markups.find(m => m.id === selectedId && (showResolved || !m.resolved)) : undefined;
  const sel = selected && anchorOf(selected);
  const selPos = sel && svgRef.current ? toLocal(sel) : null;

  const tools: [MarkupTool, string][] = readOnly ? [] : [
    ['none', 'Pan'], ...(isCoarse() ? [['auto', 'Touch'] as [MarkupTool, string]] : []),
    ['pin', 'Pin'], ['cloud', 'Cloud'], ['arrow', 'Arrow'], ['stamp', 'Stamp'], ['erase', 'Erase'],
  ];

  return (
    <div ref={wrapRef} data-testid="markup-layer"
         style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
      <svg ref={svgRef} viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`} preserveAspectRatio="none"
           style={{ position: 'absolute', inset: 0, width: '100%', height: '100%',
                    pointerEvents: drawing ? 'auto' : 'none', touchAction: drawing ? 'none' : 'auto',
                    cursor: drawing ? 'crosshair' : 'default' }}
           onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}>
        {visible.map(m => (
          <Shape key={m.id} m={m} k={k} hit={!drawing} onClick={() => onShapeClick(m)}
                 highlighted={m.id === selectedId || tool === 'erase'} />
        ))}
        {draft?.type === 'cloud' && draft.pts.length > 1 && (
          <polyline points={draft.pts.map(p => `${p.x},${p.y}`).join(' ')} fill="none"
                    stroke={COLOURS.cloud} strokeWidth={2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        )}
        {draft?.type === 'arrow' && (
          <line x1={draft.a.x} y1={draft.a.y} x2={draft.b.x} y2={draft.b.y} stroke={COLOURS.arrow}
                strokeWidth={2.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        )}
      </svg>

      {showToolbar && (
        <div role="toolbar" aria-label="Markup tools" style={bar}>
          {tools.map(([t, label]) => (
            <button key={t} type="button" aria-pressed={tool === t} onClick={() => setTool(t)}
                    style={{ ...btn, ...(tool === t ? btnOn : null) }}>{label}</button>
          ))}
          <label style={{ ...btn, display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={showResolved} onChange={e => setShowResolved(e.target.checked)} />
            Show resolved
          </label>
          <span data-testid="sync-status" style={chip}>
            {status === 'live' ? 'Live' : status === 'polling' ? 'Syncing' : 'Offline'}
            {pending > 0 ? ` · ${pending} queued` : ''}
          </span>
        </div>
      )}

      {picker && (
        <div role="menu" aria-label="Choose stamp" style={{ ...popup, left: picker.left, top: picker.top }}>
          {STAMPS.map(s => (
            <button key={s} role="menuitem" type="button" onClick={() => placeStamp(s)}
                    style={{ ...btn, display: 'block', width: '100%', color: STAMP_COLOURS[s], fontWeight: 700 }}>{s}</button>
          ))}
          <button type="button" onClick={() => setPicker(null)} style={{ ...btn, width: '100%' }}>Cancel</button>
        </div>
      )}

      {composer && (
        <div role="dialog" aria-label="Add markup" style={{ ...popup, left: composer.left, top: composer.top }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{LABEL[composer.type]}</div>
          <textarea autoFocus aria-label="Comment" rows={3} maxLength={2000} value={composer.text}
                    placeholder={composer.type === 'pin' ? 'Add your comment…' : 'Label (optional)'}
                    onChange={e => setComposer({ ...composer, text: e.target.value })}
                    onKeyDown={e => { if (e.key === 'Escape') setComposer(null); }}
                    style={{ width: '100%', boxSizing: 'border-box', font: 'inherit', fontSize: 16 /* no iOS/Android zoom */ }} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
            <button type="button" style={btn} onClick={() => setComposer(null)}>Cancel</button>
            <button type="button" style={{ ...btn, ...btnOn }} onClick={saveComposer}
                    disabled={composer.type === 'pin' && !composer.text.trim()}>Save</button>
          </div>
        </div>
      )}

      {selected && selPos && (
        <div role="dialog" aria-label="Markup details" style={{ ...popup, left: Math.max(8, selPos.left), top: Math.max(8, selPos.top + 8) }}>
          <div style={{ fontWeight: 600 }}>{LABEL[selected.type]}{selected.resolved ? ' · resolved' : ''}</div>
          <div style={{ fontSize: 12, opacity: 0.7 }}>{selected.author} · {new Date(selected.timestamp).toLocaleString()}</div>
          {selected.text && <p style={{ margin: '8px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected.text}</p>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            {!readOnly && !selected.resolved && (
              <button type="button" style={{ ...btn, ...btnOn }} onClick={() => { resolve(selected.id); setSelectedId(null); }}>Resolve</button>
            )}
            <button type="button" style={btn} onClick={() => setSelectedId(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Markup-only view for site staff: markups over a plain/static underlay, no CAD canvas mounted. */
export function MarkupOnlyView(props: Omit<MarkupLayerProps, 'readOnly' | 'showToolbar'> &
  { underlay?: React.ReactNode; background?: string }) {
  const { underlay, background = 'var(--surface-2, #f4f5f7)', ...rest } = props;
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', background }}>
      {underlay}
      <MarkupLayer {...rest} readOnly />
    </div>
  );
}

function anchorOf(m: Markup): Pt | null {
  return m.type === 'arrow' ? parseArrow(m.geometry)?.a ?? null : parseAnchor(m.geometry);
}

function Shape({ m, k, hit, highlighted, onClick }: { m: Markup; k: number; hit: boolean; highlighted: boolean; onClick: () => void }) {
  const common = { 'data-testid': `markup-${m.id}`, 'data-resolved': String(m.resolved), onClick,
    style: { opacity: m.resolved ? 0.35 : 1, cursor: hit ? 'pointer' : 'inherit' } } as const;
  const pe = hit ? 'visibleStroke' : 'none';

  if (m.type === 'cloud') {
    return (
      <g {...common}>
        <path d={m.geometry} fill={m.colour} fillOpacity={0.06} stroke={m.colour} strokeWidth={highlighted ? 3 : 2.5}
              strokeLinejoin="round" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        <path d={m.geometry} fill="none" stroke="transparent" strokeWidth={18} vectorEffect="non-scaling-stroke" pointerEvents={pe} />
      </g>
    );
  }
  if (m.type === 'arrow') {
    const a = parseArrow(m.geometry);
    if (!a) return null;
    const ang = (Math.atan2(a.b.y - a.a.y, a.b.x - a.a.x) * 180) / Math.PI;
    const mid = { x: (a.a.x + a.b.x) / 2, y: (a.a.y + a.b.y) / 2 };
    return (
      <g {...common}>
        <path d={m.geometry} stroke={m.colour} strokeWidth={2.5} fill="none" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        <path d={m.geometry} stroke="transparent" strokeWidth={18} fill="none" vectorEffect="non-scaling-stroke" pointerEvents={pe} />
        <polygon points="0,0 -13,-5.5 -13,5.5" fill={m.colour} pointerEvents="none"
                 transform={`translate(${a.b.x} ${a.b.y}) rotate(${ang}) scale(${k})`} />
        {m.text && (
          <text x={mid.x} y={mid.y - 6 * k} fontSize={13 * k} fill={m.colour} stroke="#fff" strokeWidth={3 * k}
                paintOrder="stroke" textAnchor="middle" pointerEvents="none">{m.text}</text>
        )}
      </g>
    );
  }
  const p = parseAnchor(m.geometry);
  if (!p) return null;
  if (m.type === 'stamp') {
    const w = (m.text?.length ?? 8) * 8.5 + 20;
    return (
      <g {...common} transform={`translate(${p.x} ${p.y}) scale(${k})`}>
        <rect x={-w / 2} y={-15} width={w} height={30} rx={4} fill="#fff" fillOpacity={0.92} stroke={m.colour} strokeWidth={2.5} />
        <text y={5} textAnchor="middle" fontSize={13} fontWeight={700} fill={m.colour}>{m.text}</text>
        <rect x={-w / 2 - 6} y={-21} width={w + 12} height={42} fill="transparent" pointerEvents={hit ? 'all' : 'none'} />
      </g>
    );
  }
  return ( // pin: teardrop with its tip on the anchor; 44px touch target
    <g {...common} transform={`translate(${p.x} ${p.y}) scale(${k})`}>
      <path d="M0 0 C-9 -12 -12 -19 -12 -26 a12 12 0 1 1 24 0 c0 7 -3 14 -12 26 Z"
            fill={m.colour} stroke="#fff" strokeWidth={1.5} pointerEvents="none" />
      <circle cy={-26} r={4.5} fill="#fff" pointerEvents="none" />
      <circle cy={-22} r={22} fill="transparent" pointerEvents={hit ? 'all' : 'none'} />
    </g>
  );
}

const bar: React.CSSProperties = {
  position: 'absolute', top: 'max(8px, env(safe-area-inset-top))', left: 8, display: 'flex', flexWrap: 'wrap', gap: 6,
  padding: 6, borderRadius: 10, pointerEvents: 'auto', maxWidth: 'calc(100% - 16px)',
  background: 'var(--surface-1, #fff)', boxShadow: '0 2px 10px rgba(0,0,0,.18)',
};
const btn: React.CSSProperties = {
  minHeight: 44, minWidth: 44, padding: '0 12px', borderRadius: 8, font: 'inherit', cursor: 'pointer', touchAction: 'manipulation',
  border: '1px solid var(--border, #c9ccd1)', background: 'var(--surface-1, #fff)', color: 'var(--text-primary, #14161a)',
};
const btnOn: React.CSSProperties = { background: 'var(--color-primary, #1E88E5)', color: '#fff', borderColor: 'transparent' };
const chip: React.CSSProperties = { alignSelf: 'center', fontSize: 12, padding: '0 8px', color: 'var(--text-secondary, #555)' };
const popup: React.CSSProperties = {
  position: 'absolute', width: 260, padding: 10, borderRadius: 10, pointerEvents: 'auto', zIndex: 2,
  background: 'var(--surface-1, #fff)', color: 'var(--text-primary, #14161a)', boxShadow: '0 4px 18px rgba(0,0,0,.25)',
};

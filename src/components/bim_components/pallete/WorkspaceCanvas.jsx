import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useCanvasTransform from './useCanvasTransform';
import useGridSnap from './useGridSnap';
import useElementPlacement, { PLACEABLE_TYPES, buildDraft } from './useElementPlacement';
import ElementRenderer, { ElementDefs } from './ElementRenderer';

/**
 * WorkspaceCanvas
 *
 * SVG plan canvas: grid, elements of the active storey, pan/zoom, click-to-place,
 * selection and drag-to-move. World units are metres by default (see initialScale).
 * World Y grows downward.
 *
 * Props
 *   ws            useWorkspaceState() result: elements, setElements, grid, stories, activeStory.
 *                 ws.activeStory may be the storey object or its id.
 *   activeTool    'select' | 'column' | 'beam' | 'slab' | 'wall' | 'footing'
 *   onToolChange  (tool) => void, used by keyboard shortcuts and Escape
 *   onSave        called after every placement, move, rotate and delete
 *   isDark        theme flag
 *   selectedId / onSelect   optional controlled selection (uncontrolled when omitted)
 *   initialScale  pixels per world unit (default 40)
 *
 * Mouse: wheel zooms at the cursor; drag empty space, or middle/right drag, pans;
 * click places the active element; drag a selected element to move it.
 * Touch: one finger pans/taps, two fingers pinch-zoom and pan.
 * Keys: V C B S W F tools, R rotate 90deg, Delete removes, Escape cancels/deselects,
 * 0 fits the view. Hold Alt to bypass grid snapping.
 */

const DRAW_ORDER = { footing: 0, slab: 1, wall: 2, beam: 3, column: 4 };
const SHORTCUTS = { v: 'select', c: 'column', b: 'beam', s: 'slab', w: 'wall', f: 'footing' };
const DRAG_THRESHOLD = 4;
const r4 = (v) => Math.round(v * 10000) / 10000;

function buildGridGeometry(grid, b, scale) {
  const { spacingX, spacingY, originX, originY } = grid;
  const kx = Math.max(1, Math.ceil(10 / (spacingX * scale)));
  const ky = Math.max(1, Math.ceil(10 / (spacingY * scale)));
  const stepX = spacingX * kx;
  const stepY = spacingY * ky;
  const i0 = Math.floor((b.minX - originX) / stepX);
  const i1 = Math.ceil((b.maxX - originX) / stepX);
  const j0 = Math.floor((b.minY - originY) / stepY);
  const j1 = Math.ceil((b.maxY - originY) / stepY);
  if (![i0, i1, j0, j1].every(Number.isFinite) || i1 - i0 > 1500 || j1 - j0 > 1500) return { lines: '', dots: '' };

  let lines = '';
  for (let i = i0; i <= i1; i += 1) lines += `M${originX + i * stepX} ${b.minY}V${b.maxY}`;
  for (let j = j0; j <= j1; j += 1) lines += `M${b.minX} ${originY + j * stepY}H${b.maxX}`;

  let dots = '';
  if (kx === 1 && ky === 1 && spacingX * scale >= 20 && spacingY * scale >= 20 && (i1 - i0 + 1) * (j1 - j0 + 1) <= 3000) {
    for (let i = i0; i <= i1; i += 1) {
      for (let j = j0; j <= j1; j += 1) dots += `M${originX + i * stepX} ${originY + j * stepY}h0.001`;
    }
  }
  return { lines, dots };
}

export default function WorkspaceCanvas({
  ws,
  activeTool = 'select',
  onToolChange,
  onSave,
  isDark = false,
  selectedId: controlledId,
  onSelect,
  initialScale = 40,
  className = '',
}) {
  const rootRef = useRef(null);
  const svgRef = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef({ mode: 'none' });
  const dragRef = useRef(null);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [internalSel, setInternalSel] = useState(null);
  const [hover, setHover] = useState(null);
  const [hoverId, setHoverId] = useState(null);
  const [dragPreview, setDragPreview] = useState(null);
  const [panning, setPanning] = useState(false);
  const [notice, setNotice] = useState(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [storyTab, setStoryTab] = useState(null);
  const [ctxMenu, setCtxMenu] = useState(null);

  const transform = useCanvasTransform(svgRef, { initialScale });
  const { view, scale, screenToWorld, clientToScreen, zoomAt, panBy, setView, getView, clampScale, fitBounds, reset } = transform;

  const snapper = useGridSnap(ws?.grid);
  const { grid } = snapper;

  const activeStoryId = (ws?.activeStory && typeof ws.activeStory === 'object' ? ws.activeStory.id : ws?.activeStory) ?? null;
  const effectiveStoryFilter = storyTab === '__all__' ? '__all__' : (storyTab || activeStoryId);

  const placement = useElementPlacement({ ws, onSave, snapper, storyId: activeStoryId });

  const elements = useMemo(() => {
    const list = Array.isArray(ws?.elements) ? ws.elements : [];
    return list
      .filter((e) => effectiveStoryFilter === '__all__' || (e.storyId ?? null) === effectiveStoryFilter)
      .slice()
      .sort((a, b) => (DRAW_ORDER[a.type] ?? 9) - (DRAW_ORDER[b.type] ?? 9));
  }, [ws?.elements, effectiveStoryFilter]);

  const isControlled = controlledId !== undefined;
  const selectedId = isControlled ? controlledId : internalSel;
  const selectedEl = selectedId ? elements.find((e) => e.id === selectedId) || null : null;

  const select = useCallback((id) => {
    if (!isControlled) setInternalSel(id);
    onSelect?.(id);
  }, [isControlled, onSelect]);

  const flash = useCallback((text) => setNotice({ text, k: Date.now() }), []);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 2600);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    select(null);
    setHover(null);
    setHoverId(null);
    setDragPreview(null);
    dragRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStoryId]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return undefined;
    const update = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------- helpers ---------- */

  const toScreen = (e) => clientToScreen(e.clientX, e.clientY);

  const fitAll = () => {
    let minX; let minY; let maxX; let maxY;
    if (elements.length) {
      minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity;
      elements.forEach((e) => {
        const r = Math.max(Number(e.width) || 0, Number(e.height) || 0) / 2;
        minX = Math.min(minX, e.x - r);
        minY = Math.min(minY, e.y - r);
        maxX = Math.max(maxX, e.x + r);
        maxY = Math.max(maxY, e.y + r);
      });
      if (maxX - minX < grid.spacingX) { const c = (minX + maxX) / 2; minX = c - grid.spacingX / 2; maxX = c + grid.spacingX / 2; }
      if (maxY - minY < grid.spacingY) { const c = (minY + maxY) / 2; minY = c - grid.spacingY / 2; maxY = c + grid.spacingY / 2; }
    } else {
      minX = grid.originX;
      minY = grid.originY;
      maxX = grid.originX + grid.spacingX * 4;
      maxY = grid.originY + grid.spacingY * 3;
    }
    fitBounds({ minX, minY, maxX, maxY }, size);
  };

  const handleBackgroundClick = (worldPoint, free) => {
    if (PLACEABLE_TYPES.includes(activeTool)) {
      const res = placement.placeAt(activeTool, worldPoint, free);
      if (res.ok) select(res.element.id);
      else flash(res.message);
    } else {
      select(null);
    }
  };

  /* ---------- pointer handling ---------- */

  const onPointerDown = (e) => {
    const svg = svgRef.current;
    if (!svg) return;
    rootRef.current?.focus({ preventScroll: true });
    const s = toScreen(e);
    pointers.current.set(e.pointerId, s);
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* capture is best effort */ }
    const g = gesture.current;

    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      g.mode = 'pinch';
      g.startDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      g.startCenter = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      g.startView = { ...getView() };
      dragRef.current = null;
      setDragPreview(null);
      setHover(null);
      return;
    }
    if (pointers.current.size > 2) return;

    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      g.mode = 'pan';
      g.last = s;
      setPanning(true);
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const hitNode = activeTool === 'select' ? e.target?.closest?.('[data-element-id]') : null;
    const hitEl = hitNode ? elements.find((el) => el.id === hitNode.getAttribute('data-element-id')) : null;
    if (hitEl) {
      select(hitEl.id);
      if (hitEl.properties?.locked) {
        g.mode = 'none';
      } else {
        g.mode = 'drag';
        g.id = hitEl.id;
        g.startScreen = s;
        g.startWorld = screenToWorld(s);
        g.origin = { x: hitEl.x, y: hitEl.y };
        g.moved = false;
      }
      return;
    }
    g.mode = 'pending';
    g.startScreen = s;
    g.last = s;
    g.moved = false;
    g.free = e.altKey;
  };

  const onPointerMove = (e) => {
    const g = gesture.current;
    const s = toScreen(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, s);

    if (g.mode === 'pinch') {
      const pts = [...pointers.current.values()];
      if (pts.length < 2) return;
      const [a, b] = pts;
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const v0 = g.startView;
      const ns = clampScale(v0.scale * (dist / g.startDist));
      const wx = (g.startCenter.x - v0.x) / v0.scale;
      const wy = (g.startCenter.y - v0.y) / v0.scale;
      setView({ scale: ns, x: c.x - wx * ns, y: c.y - wy * ns });
      return;
    }

    if (g.mode === 'pan') {
      panBy(s.x - g.last.x, s.y - g.last.y);
      g.last = s;
      return;
    }

    if (g.mode === 'pending') {
      if (!g.moved && Math.hypot(s.x - g.startScreen.x, s.y - g.startScreen.y) > DRAG_THRESHOLD) {
        g.moved = true;
        setPanning(true);
      }
      if (g.moved) {
        panBy(s.x - g.last.x, s.y - g.last.y);
        g.last = s;
        return;
      }
      if (e.pointerType === 'mouse') setHover({ p: screenToWorld(s), free: e.altKey });
      return;
    }

    if (g.mode === 'drag') {
      if (!g.moved && Math.hypot(s.x - g.startScreen.x, s.y - g.startScreen.y) < DRAG_THRESHOLD) return;
      g.moved = true;
      const el = elements.find((x) => x.id === g.id);
      if (!el) return;
      const w = screenToWorld(s);
      const raw = { x: g.origin.x + (w.x - g.startWorld.x), y: g.origin.y + (w.y - g.startWorld.y) };
      const snapped = snapper.snapCenter(el.type, el.rotation, raw, e.altKey);
      const next = { id: g.id, x: r4(snapped.x), y: r4(snapped.y) };
      dragRef.current = next;
      setDragPreview(next);
      return;
    }

    if (e.pointerType === 'mouse') setHover({ p: screenToWorld(s), free: e.altKey });
  };

  const endGesture = (commitDrag, e) => {
    const g = gesture.current;
    if (e) {
      const had = pointers.current.has(e.pointerId);
      pointers.current.delete(e.pointerId);
      try { svgRef.current?.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
      if (!had) return;
    }
    if (commitDrag) {
      if (g.mode === 'pending' && !g.moved) {
        handleBackgroundClick(screenToWorld(g.startScreen), g.free);
      } else if (g.mode === 'drag' && g.moved && dragRef.current) {
        const d = dragRef.current;
        placement.updateElement(d.id, { x: d.x, y: d.y });
      }
    }
    g.mode = 'none';
    dragRef.current = null;
    setDragPreview(null);
    setPanning(false);
  };

  const onPointerUp = (e) => endGesture(true, e);
  const onPointerCancel = (e) => endGesture(false, e);
  const onPointerLeave = () => {
    if (gesture.current.mode === 'none' || gesture.current.mode === 'pending') setHover(null);
  };

  /* ---------- keyboard ---------- */

  const onKeyDown = (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'Escape') {
      if (gesture.current.mode === 'drag') {
        gesture.current.mode = 'none';
        dragRef.current = null;
        setDragPreview(null);
      } else if (selectedId) select(null);
      else if (activeTool !== 'select') onToolChange?.('select');
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEl) {
      e.preventDefault();
      placement.removeElements([selectedEl.id]);
      select(null);
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'r' && selectedEl) {
      e.preventDefault();
      placement.rotateElement(selectedEl.id);
      return;
    }
    if (k === 'g') {
      e.preventDefault();
      setSnapEnabled((v) => {
        const next = !v;
        flash(`Grid snap ${next ? 'ON' : 'OFF'}`);
        return next;
      });
      return;
    }
    if (k === '0') {
      e.preventDefault();
      fitAll();
      return;
    }
    if (SHORTCUTS[k] && onToolChange) onToolChange(SHORTCUTS[k]);
  };

  /* ---------- derived render data ---------- */

  const bounds = useMemo(() => ({
    minX: -view.x / view.scale,
    maxX: (size.w - view.x) / view.scale,
    minY: -view.y / view.scale,
    maxY: (size.h - view.y) / view.scale,
  }), [view, size]);

  const gridGeo = useMemo(() => buildGridGeometry(grid, bounds, view.scale), [grid, bounds, view.scale]);

  const ghost = useMemo(() => {
    if (!hover || !PLACEABLE_TYPES.includes(activeTool)) return null;
    const draft = buildDraft(activeTool, hover.p, snapper, activeStoryId, hover.free);
    return draft ? { id: '__ghost__', label: '', ...draft } : null;
  }, [hover, activeTool, snapper, activeStoryId]);

  const gridLine = `var(--fundi-border, ${isDark ? '#334155' : '#cbd5e1'})`;
  const inv = 1 / scale;
  const cursor = panning ? 'grabbing' : PLACEABLE_TYPES.includes(activeTool) ? 'crosshair' : 'default';
  const interactive = activeTool === 'select';
  const readout = ghost ? { x: ghost.x, y: ghost.y } : hover ? { x: hover.p.x, y: hover.p.y } : null;

  const btn = isDark
    ? 'border-slate-600 bg-slate-800/90 text-slate-100 hover:bg-slate-700'
    : 'border-slate-300 bg-white/90 text-slate-800 hover:bg-slate-100';

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      style={isDark ? {
        backgroundColor: '#0A0D14',
        backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.08) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
      } : undefined}
      className={`relative h-full w-full overflow-hidden outline-none ${isDark ? '' : 'bg-white'} ${className}`}
    >
      <svg
        ref={svgRef}
        className="block h-full w-full touch-none select-none"
        style={{ cursor }}
        role="application"
        aria-label="Structural workspace canvas"
        onPointerDown={(e) => { setCtxMenu(null); onPointerDown(e); }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerLeave}
        onContextMenu={(e) => {
          e.preventDefault();
          const s = toScreen(e);
          const w = screenToWorld(s);
          setCtxMenu({ x: e.clientX, y: e.clientY, world: w });
        }}
      >
        <defs>
          <ElementDefs isDark={isDark} />
        </defs>
        <rect x="0" y="0" width="100%" height="100%" fill="transparent" />

        <g transform={transform.transform}>
          <g pointerEvents="none">
            <path d={gridGeo.lines} fill="none" strokeWidth="1" strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke" style={{ stroke: gridLine }} />
            <path d={gridGeo.dots} fill="none" strokeWidth="5" strokeLinecap="round"
              vectorEffect="non-scaling-stroke" style={{ stroke: gridLine }} />
            <path
              d={`M${grid.originX - 9 * inv} ${grid.originY}H${grid.originX + 9 * inv}M${grid.originX} ${grid.originY - 9 * inv}V${grid.originY + 9 * inv}`}
              fill="none" stroke="#22d3ee" strokeWidth="1.5" vectorEffect="non-scaling-stroke"
            />
          </g>

          {elements.map((el) => {
            const dragging = dragPreview?.id === el.id;
            const shown = dragging ? { ...el, x: dragPreview.x, y: dragPreview.y } : el;
            return (
              <ElementRenderer
                key={el.id}
                element={shown}
                scale={scale}
                selected={el.id === selectedId}
                hovered={interactive && el.id === hoverId}
                dragging={dragging}
                interactive={interactive}
                isDark={isDark}
                showLabel={scale >= 14}
                onHover={interactive ? setHoverId : undefined}
              />
            );
          })}

          {ghost && (
            <>
              <ElementRenderer element={ghost} scale={scale} ghost interactive={false} isDark={isDark} />
              <circle cx={ghost.x} cy={ghost.y} r={3.5 * inv} fill={snapEnabled ? '#f59e0b' : '#10b981'} pointerEvents="none" />
            </>
          )}

          {selectedEl && (
            <g pointerEvents="none">
              <line
                x1={selectedEl.x}
                y1={selectedEl.y - 14 * inv}
                x2={selectedEl.x + (selectedEl.width || 0.3)}
                y2={selectedEl.y - 14 * inv}
                stroke="#60a5fa"
                strokeWidth={1.2 * inv}
              />
              <text
                x={selectedEl.x + (selectedEl.width || 0.3) / 2}
                y={selectedEl.y - 18 * inv}
                fill="#e2e8f0"
                fontSize={11 * inv}
                fontFamily="monospace"
                textAnchor="middle"
              >
                {`${Number(selectedEl.width || 0.3).toFixed(2)} m`}
              </text>
            </g>
          )}
        </g>
      </svg>

      {Array.isArray(ws?.stories) && ws.stories.length > 0 && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900/90 px-1.5 py-1 text-[11px]">
          {ws.stories.map((st) => {
            const name = st.name || st.id;
            const active = effectiveStoryFilter === name;
            return (
              <button
                key={name}
                type="button"
                onClick={() => setStoryTab(name)}
                className={`rounded px-2 py-0.5 ${active ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                {name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setStoryTab('__all__')}
            className={`rounded px-2 py-0.5 ${effectiveStoryFilter === '__all__' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            All
          </button>
        </div>
      )}

      {ctxMenu && (
        <div
          className="fixed z-50 min-w-[160px] rounded-md border border-slate-700 bg-slate-900 p-1 text-xs text-slate-100 shadow-xl"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
        >
          <button
            type="button"
            className="block w-full rounded px-2.5 py-1.5 text-left hover:bg-blue-600/30"
            onClick={() => {
              const res = placement.placeAt('column', ctxMenu.world, !snapEnabled);
              if (res.ok) select(res.element.id);
              setCtxMenu(null);
            }}
          >
            Add Column here
          </button>
          <button
            type="button"
            className="block w-full rounded px-2.5 py-1.5 text-left hover:bg-blue-600/30"
            onClick={() => {
              const res = placement.placeAt('beam', ctxMenu.world, !snapEnabled);
              if (res.ok) select(res.element.id);
              setCtxMenu(null);
            }}
          >
            Add Beam from here
          </button>
          <button
            type="button"
            className="block w-full rounded px-2.5 py-1.5 text-left hover:bg-blue-600/30"
            onClick={() => {
              setView({ x: size.w / 2 - ctxMenu.world.x * scale, y: size.h / 2 - ctxMenu.world.y * scale, scale });
              setCtxMenu(null);
            }}
          >
            Center View here
          </button>
        </div>
      )}

      <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-2">
        {readout && (
          <span className={`rounded-md border px-2 py-1 font-mono text-xs ${btn}`}>
            {`x ${readout.x.toFixed(2)}  y ${readout.y.toFixed(2)}`}
          </span>
        )}
      </div>

      <div
        style={{
          position: 'absolute',
          bottom: 120,
          right: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          zIndex: 25,
        }}
      >
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1.25)}
          style={{
            width: 36,
            height: 36,
            background: 'rgba(15,17,23,0.85)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255,255,255,0.07)',
            borderRadius: 8,
            color: '#5A6080',
            fontSize: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Fit view"
          title="Fit view (0)"
          onClick={fitAll}
          style={{
            width: 36,
            height: 36,
            background: 'rgba(15,17,23,0.85)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255,255,255,0.07)',
            borderRadius: 8,
            color: '#5A6080',
            fontSize: 11,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          Fit
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1 / 1.25)}
          style={{
            width: 36,
            height: 36,
            background: 'rgba(15,17,23,0.85)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255,255,255,0.07)',
            borderRadius: 8,
            color: '#5A6080',
            fontSize: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {'\u2212'}
        </button>
      </div>

      {notice && (
        <div role="status" aria-live="polite"
          className={`pointer-events-none absolute bottom-12 left-1/2 max-w-[90%] -translate-x-1/2 rounded-full px-4 py-2 text-xs shadow-lg ${isDark ? 'bg-slate-100 text-slate-900' : 'bg-slate-900 text-white'}`}>
          {notice.text}
        </div>
      )}
    </div>
  );
}

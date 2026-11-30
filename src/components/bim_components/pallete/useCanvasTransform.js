import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * useCanvasTransform
 *
 * Pan/zoom state for an SVG canvas. The world is drawn inside
 * <g transform={transform}> and maps to screen pixels as:
 *   screenX = worldX * scale + x
 *   screenY = worldY * scale + y
 * World Y grows downward (plan view, same as SVG). "Screen" coordinates are
 * pixels relative to the top-left of the SVG element, not the viewport.
 *
 * Mouse wheel zoom (anchored at the cursor) is attached here as a native,
 * non-passive listener on svgRef.current. Drag-pan and pinch are driven by the
 * caller through panBy / setView / zoomAt.
 *
 * @param {React.RefObject<SVGSVGElement>} svgRef
 * @param {{ initialScale?: number, minScale?: number, maxScale?: number,
 *           initialOffset?: { x: number, y: number } }} [options]
 *        scale is pixels per world unit (default 40, i.e. world units are metres).
 */
export default function useCanvasTransform(svgRef, options = {}) {
  const { initialScale = 40, minScale = 2, maxScale = 600, initialOffset } = options;
  const startX = initialOffset?.x ?? 56;
  const startY = initialOffset?.y ?? 56;

  const [view, setViewState] = useState({ scale: initialScale, x: startX, y: startY });
  const viewRef = useRef(view);
  const limitsRef = useRef({ minScale, maxScale });
  limitsRef.current = { minScale, maxScale };
  const initialRef = useRef({ scale: initialScale, x: startX, y: startY });

  const commit = useCallback((next) => {
    viewRef.current = next;
    setViewState(next);
  }, []);

  const clampScale = useCallback((s) => clamp(s, limitsRef.current.minScale, limitsRef.current.maxScale), []);

  const getView = useCallback(() => viewRef.current, []);

  /** Merge a partial view ({scale, x, y}) or apply an updater function. Scale is clamped. */
  const setView = useCallback((patch) => {
    const v = viewRef.current;
    const p = typeof patch === 'function' ? patch(v) : patch;
    commit({
      scale: clampScale(p.scale ?? v.scale),
      x: p.x ?? v.x,
      y: p.y ?? v.y,
    });
  }, [commit, clampScale]);

  const screenToWorld = useCallback((pt) => {
    const v = viewRef.current;
    return { x: (pt.x - v.x) / v.scale, y: (pt.y - v.y) / v.scale };
  }, []);

  const worldToScreen = useCallback((pt) => {
    const v = viewRef.current;
    return { x: pt.x * v.scale + v.x, y: pt.y * v.scale + v.y };
  }, []);

  /** Convert viewport client coordinates to screen coordinates of the SVG. */
  const clientToScreen = useCallback((clientX, clientY) => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, [svgRef]);

  /** Zoom by a factor while keeping the world point under screenPt fixed. */
  const zoomAt = useCallback((screenPt, factor) => {
    const v = viewRef.current;
    const scale = clampScale(v.scale * factor);
    const ratio = scale / v.scale;
    commit({
      scale,
      x: screenPt.x - (screenPt.x - v.x) * ratio,
      y: screenPt.y - (screenPt.y - v.y) * ratio,
    });
  }, [commit, clampScale]);

  const panBy = useCallback((dx, dy) => {
    const v = viewRef.current;
    commit({ ...v, x: v.x + dx, y: v.y + dy });
  }, [commit]);

  const reset = useCallback(() => commit({ ...initialRef.current }), [commit]);

  /** Fit a world-space box ({minX,minY,maxX,maxY}) into a viewport ({w,h}) in pixels. */
  const fitBounds = useCallback((bounds, size, padding = 56) => {
    const bw = Math.max(bounds.maxX - bounds.minX, 0.001);
    const bh = Math.max(bounds.maxY - bounds.minY, 0.001);
    const availW = Math.max(size.w - padding * 2, 10);
    const availH = Math.max(size.h - padding * 2, 10);
    const scale = clampScale(Math.min(availW / bw, availH / bh));
    commit({
      scale,
      x: (size.w - bw * scale) / 2 - bounds.minX * scale,
      y: (size.h - bh * scale) / 2 - bounds.minY * scale,
    });
  }, [commit, clampScale]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= rect.height;
      const k = e.ctrlKey ? 0.01 : 0.0015;
      zoomAt({ x: e.clientX - rect.left, y: e.clientY - rect.top }, Math.exp(-dy * k));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [svgRef, zoomAt]);

  return useMemo(() => ({
    view,
    scale: view.scale,
    transform: `translate(${view.x} ${view.y}) scale(${view.scale})`,
    getView,
    setView,
    screenToWorld,
    worldToScreen,
    clientToScreen,
    clampScale,
    zoomAt,
    panBy,
    reset,
    fitBounds,
  }), [view, getView, setView, screenToWorld, worldToScreen, clientToScreen, clampScale, zoomAt, panBy, reset, fitBounds]);
}

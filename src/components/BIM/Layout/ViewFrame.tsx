import React, { useEffect, useRef, useState } from 'react';
import { Frame, LABEL_H, scalesFor, snap } from './layoutGeometry';

export interface ViewFrameProps {
  frame: Frame;
  pxPerMm: number;
  onMove: (x: number, y: number) => void;
  onResize: (w: number, h: number) => void;
  onSetScale: (scale: number) => void;
  onRemove: () => void;
  /** Draw the view's linework. Receives its true size on paper in CSS px. */
  renderView?: (frame: Frame, widthPx: number, heightPx: number) => React.ReactNode;
}

type Gesture = { mode: 'move' | 'resize'; px: number; py: number; dx: number; dy: number };

export function ViewFrame({ frame, pxPerMm, onMove, onResize, onSetScale, onRemove, renderView }: ViewFrameProps) {
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close); };
  }, [menu]);

  const start = (mode: Gesture['mode']) => (e: React.PointerEvent) => {
    if (e.button > 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setGesture({ mode, px: e.clientX, py: e.clientY, dx: 0, dy: 0 });
  };
  const move = (e: React.PointerEvent) => {
    if (gesture) setGesture({ ...gesture, dx: snap((e.clientX - gesture.px) / pxPerMm), dy: snap((e.clientY - gesture.py) / pxPerMm) });
  };
  const end = () => {
    if (!gesture) return;
    const { mode, dx, dy } = gesture;
    setGesture(null);
    if (!dx && !dy) return;
    if (mode === 'move') onMove(frame.x + dx, frame.y + dy);
    else onResize(frame.w + dx, frame.h + dy);
  };

  const g = gesture;
  const x = frame.x + (g?.mode === 'move' ? g.dx : 0);
  const y = frame.y + (g?.mode === 'move' ? g.dy : 0);
  const w = Math.max(20, frame.w + (g?.mode === 'resize' ? g.dx : 0));
  const h = Math.max(20, frame.h + (g?.mode === 'resize' ? g.dy : 0));
  const px = (mm: number) => mm * pxPerMm;
  const vw = px(frame.extent.width / frame.scale);
  const vh = px(frame.extent.height / frame.scale);

  return (
    <div
      ref={root}
      data-testid="view-frame"
      data-scale={frame.scale}
      onPointerDown={start('move')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={() => setGesture(null)}
      onContextMenu={(e) => { e.preventDefault(); setGesture(null); setMenu(true); }}
      style={{ position: 'absolute', left: px(x), top: px(y), width: px(w), height: px(h), border: '1px dashed #2563eb', cursor: 'move', touchAction: 'none', userSelect: 'none', color: '#000' }}
    >
      <div style={{ position: 'absolute', inset: 0, bottom: px(LABEL_H), display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
        {renderView ? renderView(frame, vw, vh) : <div style={{ width: vw, height: vh, border: '1px solid #999' }} />}
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: px(LABEL_H), fontSize: Math.max(9, px(3.5)), textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden' }}>
        {frame.name.toUpperCase()} 1:{frame.scale}
      </div>
      {/* Visible menu button: long-press is not dependable on every Android WebView. */}
      <button type="button" aria-label={`Options for ${frame.name}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => setMenu((m) => !m)} style={{ position: 'absolute', top: 0, right: 0 }}>⋮</button>
      <div aria-label="Resize view" role="separator" onPointerDown={start('resize')} style={{ position: 'absolute', right: -6, bottom: -6, width: 14, height: 14, background: '#2563eb', cursor: 'nwse-resize' }} />
      {menu && (
        <div role="menu" onPointerDown={(e) => e.stopPropagation()} style={{ position: 'absolute', top: 24, right: 0, zIndex: 10, background: '#fff', border: '1px solid #999', display: 'flex', flexDirection: 'column', minWidth: 130 }}>
          <span style={{ padding: 4, fontSize: 12 }}>Set Scale</span>
          {scalesFor(frame.viewType).map((s) => (
            <button key={s} role="menuitemradio" aria-checked={s === frame.scale} onClick={() => { onSetScale(s); setMenu(false); }}>1:{s}</button>
          ))}
          <button role="menuitem" onClick={onRemove}>Remove View</button>
        </div>
      )}
    </div>
  );
}

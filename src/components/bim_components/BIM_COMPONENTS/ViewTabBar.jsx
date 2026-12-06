import React, { useEffect, useRef, useState } from 'react';
import { useBIMEvent } from './BIMCore';

const ACCENT = '#3b82f6';
const TAB_EVENTS = [
  'view:added', 'view:removed', 'view:opened', 'view:closed',
  'view:activated', 'view:updated', 'view:reordered', 'project:reset',
];

const css = `
.vtb-bar { height:36px; background:#111318; display:flex; align-items:stretch; border-bottom:1px solid #1f232b;
  box-sizing:border-box; user-select:none; font:12.5px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
.vtb-scroll { display:flex; align-items:stretch; overflow-x:auto; overflow-y:hidden; flex:1; min-width:0;
  scrollbar-width:none; -ms-overflow-style:none; }
.vtb-scroll::-webkit-scrollbar { display:none; }
.vtb-tab { position:relative; display:flex; align-items:center; gap:7px; padding:0 8px 0 12px; flex:none;
  color:#6b7280; cursor:pointer; border-bottom:2px solid transparent; box-sizing:border-box; }
.vtb-tab:hover { color:#d1d5db; background:#171a21; }
.vtb-tab.vtb-active { color:#fff; border-bottom-color:${ACCENT}; background:#171a21; }
.vtb-tab.vtb-preview .vtb-label { font-style:italic; }
.vtb-tab.vtb-drop { box-shadow:inset 2px 0 0 ${ACCENT}; }
.vtb-tab.vtb-dragging { opacity:.45; }
.vtb-tab:focus-visible { outline:2px solid ${ACCENT}; outline-offset:-2px; }
.vtb-icon { flex:none; display:block; }
.vtb-label { white-space:nowrap; }
.vtb-close { width:18px; height:18px; display:flex; align-items:center; justify-content:center; border:0;
  background:none; color:inherit; border-radius:4px; font-size:15px; line-height:1; cursor:pointer; padding:0;
  opacity:0; }
.vtb-tab:hover .vtb-close, .vtb-close:focus-visible { opacity:1; }
.vtb-close:hover { background:#2a2f3a; color:#fff; }
.vtb-close[disabled] { display:none; }
`;

const svgProps = {
  width: 14,
  height: 14,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  className: 'vtb-icon',
  'aria-hidden': true,
};

const GridIcon = () => (
  <svg {...svgProps}>
    <rect x="2" y="2" width="12" height="12" rx="1" />
    <path d="M6 2v12M10 2v12M2 6h12M2 10h12" />
  </svg>
);
const ScissorsIcon = () => (
  <svg {...svgProps}>
    <circle cx="4" cy="12" r="2" />
    <circle cx="4" cy="4" r="2" />
    <path d="M5.6 5.2L14 12M5.6 10.8L14 4" />
  </svg>
);
const ArrowIcon = () => (
  <svg {...svgProps}>
    <path d="M2 8h11M9 4l4 4-4 4" />
  </svg>
);
const CubeIcon = () => (
  <svg {...svgProps}>
    <path d="M8 1.5l5.5 3v7L8 14.5l-5.5-3v-7z" />
    <path d="M2.5 4.5L8 7.5l5.5-3M8 7.5v7" />
  </svg>
);
const DetailIcon = () => (
  <svg {...svgProps}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5L14 14" />
  </svg>
);

const ICONS = {
  plan: GridIcon,
  section: ScissorsIcon,
  elevation: ArrowIcon,
  interior_elevation: ArrowIcon,
  '3d': CubeIcon,
  detail: DetailIcon,
};

const truncate = (s, n = 16) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function ViewTabBar() {
  const core = useBIMEvent(TAB_EVENTS);
  const scrollRef = useRef(null);
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);

  const { openViews, activeViewId } = core;
  const activeView = core.getActiveView();
  const previewView = activeView && !core.isViewOpen(activeView.id) ? activeView : null;
  const tabs = previewView ? [...openViews, previewView] : openViews;

  // Keep the active tab visible when it changes.
  useEffect(() => {
    const el = scrollRef.current?.querySelector('[data-active="true"]');
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeViewId]);

  const onWheel = (e) => {
    const el = scrollRef.current;
    if (el && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
  };

  const endDrag = () => { setDragId(null); setOverId(null); };

  return (
    <div className="vtb-bar" role="tablist" aria-label="Open views">
      <style>{css}</style>
      <div className="vtb-scroll" ref={scrollRef} onWheel={onWheel}>
        {tabs.map((view) => {
          const active = view.id === activeViewId;
          const isPreview = previewView?.id === view.id;
          const Icon = ICONS[view.type] || GridIcon;
          const canClose = isPreview || openViews.length > 1;
          const cls = [
            'vtb-tab',
            active && 'vtb-active',
            isPreview && 'vtb-preview',
            dragId === view.id && 'vtb-dragging',
            overId === view.id && dragId !== view.id && 'vtb-drop',
          ].filter(Boolean).join(' ');

          return (
            <div
              key={view.id}
              role="tab"
              tabIndex={0}
              aria-selected={active}
              data-active={active ? 'true' : 'false'}
              className={cls}
              title={isPreview ? `${view.label} (preview — double-click to keep open)` : view.label}
              draggable={!isPreview}
              onClick={() => core.setActiveView(view.id)}
              onDoubleClick={() => { if (isPreview) core.openView(view.id); }}
              onAuxClick={(e) => { if (e.button === 1 && canClose) core.closeView(view.id); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); core.setActiveView(view.id); }
              }}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', view.id);
                setDragId(view.id);
              }}
              onDragOver={(e) => {
                if (!dragId || isPreview) return;
                e.preventDefault();
                if (overId !== view.id) setOverId(view.id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId && dragId !== view.id) {
                  const to = openViews.findIndex((v) => v.id === view.id);
                  if (to >= 0) core.moveOpenView(dragId, to);
                }
                endDrag();
              }}
              onDragEnd={endDrag}
            >
              <Icon />
              <span className="vtb-label">{truncate(view.label)}</span>
              <button
                type="button"
                className="vtb-close"
                aria-label={`Close ${view.label}`}
                disabled={!canClose}
                onClick={(e) => { e.stopPropagation(); core.closeView(view.id); }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default ViewTabBar;

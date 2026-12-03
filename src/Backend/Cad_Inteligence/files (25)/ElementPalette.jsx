import React from 'react';

const ICON = {
  viewBox: '0 0 24 24',
  width: 22,
  height: 22,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const ITEMS = [
  { id: 'select', label: 'Select', key: 'V', icon: <path d="M5 3l6.5 17 2.6-7.4L21.5 10z" /> },
  {
    id: 'column',
    label: 'Column',
    key: 'C',
    icon: (
      <>
        <rect x="6" y="6" width="12" height="12" fill="currentColor" fillOpacity="0.25" />
        <path d="M6 6l12 12M18 6L6 18" />
      </>
    ),
  },
  {
    id: 'beam',
    label: 'Beam',
    key: 'B',
    icon: (
      <>
        <rect x="3" y="9" width="18" height="6" fill="currentColor" fillOpacity="0.25" />
        <path d="M3 12h18" strokeDasharray="3 2" />
      </>
    ),
  },
  {
    id: 'slab',
    label: 'Slab',
    key: 'S',
    icon: (
      <>
        <rect x="4" y="5" width="16" height="14" strokeDasharray="3 2" fill="currentColor" fillOpacity="0.15" />
        <path d="M4 5l16 14" />
      </>
    ),
  },
  {
    id: 'wall',
    label: 'Wall',
    key: 'W',
    icon: (
      <>
        <rect x="3" y="9" width="18" height="6" />
        <path d="M6 15l3-6M11 15l3-6M16 15l3-6" />
      </>
    ),
  },
  {
    id: 'footing',
    label: 'Footing',
    key: 'F',
    icon: (
      <>
        <rect x="4" y="4" width="16" height="16" strokeDasharray="3 2" />
        <rect x="9" y="9" width="6" height="6" fill="currentColor" fillOpacity="0.4" />
      </>
    ),
  },
];

/**
 * ElementPalette
 *
 * Sidebar palette. Clicking an item makes it the active tool; the parent owns
 * the activeTool state and passes it to both this palette and WorkspaceCanvas.
 *
 * Props:
 *   activeTool    'select' | 'column' | 'beam' | 'slab' | 'wall' | 'footing'
 *   onToolChange  (toolId: string) => void
 *   isDark        theme flag
 *   className     extra classes for the container
 */
export default function ElementPalette({ activeTool = 'select', onToolChange, isDark = false, className = '' }) {
  const shell = isDark ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-200 bg-slate-50 text-slate-900';
  const idle = isDark ? 'text-slate-300 hover:bg-slate-700' : 'text-slate-700 hover:bg-slate-200';
  const active = 'bg-sky-600 text-white shadow';
  const kbd = isDark ? 'border-slate-600' : 'border-slate-300';

  return (
    <nav
      aria-label="Element palette"
      className={`flex w-32 shrink-0 flex-col gap-1 border-r p-2 ${shell} ${className}`}
    >
      {ITEMS.map((item) => {
        const on = activeTool === item.id;
        return (
          <button
            key={item.id}
            type="button"
            title={`${item.label} (${item.key})`}
            aria-pressed={on}
            onClick={() => onToolChange?.(item.id)}
            className={`flex h-10 items-center gap-2 rounded-md px-2 transition-colors ${on ? active : idle}`}
          >
            <svg {...ICON}>{item.icon}</svg>
            <span className="flex-1 text-left text-sm">{item.label}</span>
            <kbd className={`rounded border px-1 text-[10px] leading-4 opacity-70 ${on ? 'border-white/60' : kbd}`}>
              {item.key}
            </kbd>
          </button>
        );
      })}
    </nav>
  );
}

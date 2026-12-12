import React, { useCallback, useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  TOOL_DRAW_MODES,
  selectActiveTool,
  selectSyncStatus,
  setActiveTool,
  type AuthorToolId,
} from '../../../store/bimAuthorSlice';

interface ToolDef {
  id: AuthorToolId;
  label: string;
  shortcut?: string; // display label
  key?: string; // KeyboardEvent.key (lower-case)
  icon: string; // SVG path data, 18x18 viewBox
}

export const AUTHOR_TOOLS: readonly ToolDef[] = [
  { id: 'select', label: 'Select', shortcut: 'Esc', key: 'escape', icon: 'M4 3l9 5-4 1.2L7.5 14z' },
  { id: 'wall', label: 'Wall', shortcut: 'W', key: 'w', icon: 'M2 7h14v4H2z' },
  { id: 'door', label: 'Door', shortcut: 'D', key: 'd', icon: 'M4 15V3h8v12M4 15h10M10 9h.01' },
  { id: 'window', label: 'Window', shortcut: 'N', key: 'n', icon: 'M3 4h12v10H3zM9 4v10M3 9h12' },
  { id: 'column', label: 'Column', shortcut: 'C', key: 'c', icon: 'M5 3h8v2H5zM7 5v8M11 5v8M5 13h8v2H5z' },
  { id: 'beam', label: 'Beam', shortcut: 'B', key: 'b', icon: 'M2 8h14v2H2zM2 6v6M16 6v6' },
  { id: 'slab', label: 'Slab', shortcut: 'S', key: 's', icon: 'M2 11l7-4 7 4-7 4z' },
  { id: 'room', label: 'Room', shortcut: 'R', key: 'r', icon: 'M3 3h12v12H3zM3 9h6V3' },
  { id: 'dimension', label: 'Dimension', icon: 'M3 6v6M15 6v6M3 9h12M5 7.5L3 9l2 1.5M13 7.5L15 9l-2 1.5' },
  { id: 'text', label: 'Text', icon: 'M4 4h10M9 4v11M7 15h4' },
];

const KEY_TO_TOOL = new Map<string, AuthorToolId>(
  AUTHOR_TOOLS.filter((t) => t.key).map((t) => [t.key as string, t.id])
);

const isEditable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable === true
  );
};

const STATUS_TEXT = {
  idle: '',
  pending: 'Changes queued',
  syncing: 'Updating model…',
  error: 'Sync failed. Retrying.',
} as const;

const CSS = `
.bim-author-toolbar{display:flex;flex-direction:column;gap:2px;padding:6px;background:var(--surface-2,#1f2329);border:1px solid var(--surface-border,#323843);border-radius:6px;width:max-content}
.bim-author-toolbar button{display:grid;grid-template-columns:18px 1fr auto;align-items:center;gap:10px;min-width:150px;padding:6px 8px;border:0;border-radius:4px;background:transparent;color:var(--text-secondary,#aab2bf);font:inherit;font-size:13px;text-align:left;cursor:pointer}
.bim-author-toolbar button:hover{background:var(--surface-3,#2a2f37);color:var(--text-primary,#e8ebf0)}
.bim-author-toolbar button[aria-pressed="true"]{background:var(--color-primary,#e08a1e);color:var(--color-on-primary,#14171b)}
.bim-author-toolbar button:focus-visible{outline:2px solid var(--color-primary,#e08a1e);outline-offset:1px}
.bim-author-toolbar kbd{font:inherit;font-size:11px;opacity:.7}
.bim-author-toolbar svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.4;stroke-linejoin:round;stroke-linecap:round}
.bim-author-toolbar__status{min-height:16px;padding:4px 8px 2px;font-size:11px;color:var(--text-secondary,#aab2bf)}
.bim-author-toolbar__status[data-status="error"]{color:var(--color-danger,#e5534b)}
`;

export interface BIMAuthorToolbarProps {
  /** Called with the MLightCAD draw mode string whenever the active tool changes. */
  onDrawModeChange?: (drawMode: string) => void;
}

export const BIMAuthorToolbar: React.FC<BIMAuthorToolbarProps> = ({ onDrawModeChange }) => {
  const dispatch = useDispatch();
  const activeTool = useSelector(selectActiveTool);
  const syncStatus = useSelector(selectSyncStatus);
  const onModeRef = useRef(onDrawModeChange);
  onModeRef.current = onDrawModeChange;

  useEffect(() => {
    onModeRef.current?.(TOOL_DRAW_MODES[activeTool]);
  }, [activeTool]);

  const choose = useCallback((id: AuthorToolId) => dispatch(setActiveTool(id)), [dispatch]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditable(e.target)) return;
      const tool = KEY_TO_TOOL.get(e.key.toLowerCase());
      if (!tool) return;
      e.preventDefault();
      choose(tool);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [choose]);

  return (
    <div className="bim-author-toolbar" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
      <style>{CSS}</style>
      {AUTHOR_TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-pressed={activeTool === t.id}
          title={t.shortcut ? `${t.label} (${t.shortcut})` : t.label}
          onClick={() => choose(t.id)}
        >
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <path d={t.icon} />
          </svg>
          <span>{t.label}</span>
          {t.shortcut ? <kbd>{t.shortcut}</kbd> : <span />}
        </button>
      ))}
      <div className="bim-author-toolbar__status" role="status" aria-live="polite" data-status={syncStatus}>
        {STATUS_TEXT[syncStatus]}
      </div>
    </div>
  );
};

export default BIMAuthorToolbar;

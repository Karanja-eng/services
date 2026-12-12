import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { BIMView, BIMViewType } from '../../../types/bim';
import {
  NAVIGATOR_GROUPS,
  deleteView,
  duplicateView,
  formatStoreyLabel,
  renameView,
  reorderViews,
  selectBreadcrumb,
  selectNavigator,
  setActiveView,
} from '../../../store/bimNavigatorSlice';
import './ProjectNavigator.css';

type Row =
  | { kind: 'group'; key: string; type: BIMViewType }
  | { kind: 'view'; key: string; view: BIMView };

interface MenuState {
  x: number;
  y: number;
  viewId: string;
}

const groupKey = (t: BIMViewType) => `group:${t}`;
const viewKey = (id: string) => `view:${id}`;
const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

export const ProjectNavigator: React.FC = () => {
  const dispatch = useDispatch();
  const { storeys, views, activeView } = useSelector(selectNavigator);

  const [expanded, setExpanded] = useState<Set<BIMViewType>>(
    () => new Set(NAVIGATOR_GROUPS.map((g) => g.type)),
  );
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const itemRefs = useRef(new Map<string, HTMLElement>());
  const renamingRef = useRef<string | null>(null);
  const restoreFocus = useRef<string | null>(null);

  const storeyById = useMemo(() => new Map(storeys.map((s) => [s.id, s])), [storeys]);

  const viewsByType = useMemo(() => {
    const map = new Map<BIMViewType, BIMView[]>();
    NAVIGATOR_GROUPS.forEach((g) => map.set(g.type, []));
    views.forEach((v) => map.get(v.type)?.push(v));
    return map;
  }, [views]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    NAVIGATOR_GROUPS.forEach((g) => {
      out.push({ kind: 'group', key: groupKey(g.type), type: g.type });
      if (expanded.has(g.type)) {
        viewsByType.get(g.type)!.forEach((v) => out.push({ kind: 'view', key: viewKey(v.id), view: v }));
      }
    });
    return out;
  }, [expanded, viewsByType]);

  const currentKey = useMemo(() => {
    if (focusKey && rows.some((r) => r.key === focusKey)) return focusKey;
    if (activeView && rows.some((r) => r.key === viewKey(activeView.id))) return viewKey(activeView.id);
    return rows[0].key;
  }, [focusKey, rows, activeView]);

  // Return focus to the row after a rename ends.
  useEffect(() => {
    if (renamingId === null && restoreFocus.current) {
      itemRefs.current.get(restoreFocus.current)?.focus();
      restoreFocus.current = null;
    }
  }, [renamingId]);

  // Dismiss context menu on outside click / Escape.
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const setRef = (key: string) => (el: HTMLElement | null) => {
    if (el) itemRefs.current.set(key, el);
    else itemRefs.current.delete(key);
  };

  const openView = (v: BIMView) =>
    dispatch(setActiveView({ type: v.type, id: v.id, storeyId: v.storeyId ?? null }));

  const toggleGroup = (t: BIMViewType, force?: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      const open = force ?? !next.has(t);
      if (open) next.add(t);
      else next.delete(t);
      return next;
    });

  const focusRow = (key: string) => {
    setFocusKey(key);
    itemRefs.current.get(key)?.focus();
  };

  const startRename = (v: BIMView) => {
    renamingRef.current = v.id;
    setDraft(v.label);
    setRenamingId(v.id);
    setMenu(null);
  };

  const finishRename = (commit: boolean) => {
    const id = renamingRef.current;
    if (!id) return;
    renamingRef.current = null;
    if (commit) dispatch(renameView({ id, label: draft }));
    restoreFocus.current = viewKey(id);
    setRenamingId(null);
  };

  const rowLabel = (v: BIMView): string => {
    if (v.type !== 'floor_plan') return v.label;
    const storey = v.storeyId ? storeyById.get(v.storeyId) : undefined;
    return storey ? formatStoreyLabel(v.label, storey.elevation_mm) : v.label;
  };

  const onTreeKeyDown = (e: React.KeyboardEvent) => {
    if (renamingRef.current) return;
    const idx = rows.findIndex((r) => r.key === currentKey);
    const row = rows[idx];
    if (!row) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusRow(rows[Math.min(idx + 1, rows.length - 1)].key);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusRow(rows[Math.max(idx - 1, 0)].key);
        break;
      case 'Home':
        e.preventDefault();
        focusRow(rows[0].key);
        break;
      case 'End':
        e.preventDefault();
        focusRow(rows[rows.length - 1].key);
        break;
      case 'ArrowRight':
        if (row.kind === 'group' && !expanded.has(row.type)) {
          e.preventDefault();
          toggleGroup(row.type, true);
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (row.kind === 'group') toggleGroup(row.type, false);
        else focusRow(groupKey(row.view.type));
        break;
      case 'Enter':
        e.preventDefault();
        if (row.kind === 'view') openView(row.view);
        else toggleGroup(row.type);
        break;
      case 'F2':
        if (row.kind === 'view') {
          e.preventDefault();
          startRename(row.view);
        }
        break;
      default:
    }
  };

  const draggedType = dragId ? views.find((v) => v.id === dragId)?.type : undefined;

  const renderView = (v: BIMView) => {
    const key = viewKey(v.id);
    const isActive = activeView?.id === v.id;
    const isRenaming = renamingId === v.id;
    return (
      <li key={v.id} role="none">
        <div
          role="treeitem"
          aria-level={2}
          aria-selected={isActive}
          data-testid={`nav-view-${v.id}`}
          ref={setRef(key)}
          tabIndex={currentKey === key ? 0 : -1}
          draggable={!isRenaming}
          className={cx(
            'bim-nav__row',
            'bim-nav__row--view',
            isActive && 'is-active',
            overId === v.id && dragId !== v.id && 'is-drop-target',
            dragId === v.id && 'is-dragging',
          )}
          onClick={() => {
            setFocusKey(key);
            openView(v);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setFocusKey(key);
            setMenu({ x: e.clientX, y: e.clientY, viewId: v.id });
          }}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', v.id);
            setDragId(v.id);
          }}
          onDragOver={(e) => {
            if (dragId && dragId !== v.id && draggedType === v.type) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setOverId(v.id);
            }
          }}
          onDragLeave={() => setOverId((cur) => (cur === v.id ? null : cur))}
          onDrop={(e) => {
            e.preventDefault();
            if (dragId && dragId !== v.id && draggedType === v.type) {
              dispatch(reorderViews({ fromId: dragId, toId: v.id }));
            }
            setDragId(null);
            setOverId(null);
          }}
          onDragEnd={() => {
            setDragId(null);
            setOverId(null);
          }}
        >
          {isRenaming ? (
            <input
              className="bim-nav__rename"
              aria-label={`Rename ${v.label}`}
              value={draft}
              autoFocus
              onFocus={(e) => e.target.select()}
              onChange={(e) => setDraft(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  finishRename(true);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  finishRename(false);
                }
              }}
              onBlur={() => finishRename(true)}
            />
          ) : (
            <span className="bim-nav__label">{rowLabel(v)}</span>
          )}
        </div>
      </li>
    );
  };

  const menuView = menu ? views.find((v) => v.id === menu.viewId) : undefined;

  return (
    <nav className="bim-nav" aria-label="Project Navigator">
      <div className="bim-nav__header">Navigator</div>
      <ul
        role="tree"
        aria-label="Project views"
        className="bim-nav__tree"
        onKeyDown={onTreeKeyDown}
      >
        {NAVIGATOR_GROUPS.map((g) => {
          const key = groupKey(g.type);
          const open = expanded.has(g.type);
          const children = viewsByType.get(g.type)!;
          return (
            <li key={g.type} role="none">
              <div
                role="treeitem"
                aria-level={1}
                aria-expanded={open}
                aria-selected={false}
                data-testid={`nav-group-${g.type}`}
                ref={setRef(key)}
                tabIndex={currentKey === key ? 0 : -1}
                className="bim-nav__row bim-nav__row--group"
                onClick={() => {
                  setFocusKey(key);
                  toggleGroup(g.type);
                }}
                onContextMenu={(e) => e.preventDefault()}
              >
                <span className={cx('bim-nav__chevron', open && 'is-open')} aria-hidden="true">
                  ▸
                </span>
                <span className="bim-nav__label">{g.label}</span>
                <span className="bim-nav__count">{children.length}</span>
              </div>
              {open && (
                <ul role="group" className="bim-nav__children">
                  {children.map(renderView)}
                </ul>
              )}
            </li>
          );
        })}
      </ul>

      {menu && menuView && (
        <ul
          role="menu"
          className="bim-nav__menu"
          style={{
            left: Math.min(menu.x, window.innerWidth - 170),
            top: Math.min(menu.y, window.innerHeight - 120),
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <li role="none">
            <button type="button" role="menuitem" onClick={() => startRename(menuView)}>
              Rename
            </button>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                dispatch(duplicateView(menuView.id));
                setMenu(null);
              }}
            >
              Duplicate
            </button>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() => {
                dispatch(deleteView(menuView.id));
                setMenu(null);
              }}
            >
              Delete
            </button>
          </li>
        </ul>
      )}
    </nav>
  );
};

/** Top-bar breadcrumb: mounts anywhere under the same Redux Provider. */
export const NavigatorBreadcrumb: React.FC = () => {
  const crumbs = useSelector(selectBreadcrumb);
  if (crumbs.length === 0) return null;
  return (
    <nav aria-label="Active view" className="bim-breadcrumb">
      <ol>
        {crumbs.map((c, i) => (
          <li key={`${i}-${c}`} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>
            {c}
          </li>
        ))}
      </ol>
    </nav>
  );
};

export default ProjectNavigator;

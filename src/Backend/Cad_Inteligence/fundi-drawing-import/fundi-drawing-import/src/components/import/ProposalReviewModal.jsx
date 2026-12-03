import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { commitImportedElements, summarizeByType } from '../../utils/canonicalToWorkspace';

const styles = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.5)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
    padding: 16,
  },
  dialog: {
    background: 'var(--fs-surface, #fff)',
    color: 'var(--fs-text, #1a1a1a)',
    borderRadius: 8,
    width: 'min(900px, 100%)',
    maxHeight: '85vh',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
    outline: 'none',
  },
  header: {
    padding: '14px 18px',
    borderBottom: '1px solid var(--fs-border, #ddd)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: { margin: 0, fontSize: 16, fontWeight: 600 },
  toolbar: {
    padding: '10px 18px',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    borderBottom: '1px solid var(--fs-border, #ddd)',
    fontSize: 13,
  },
  tableWrap: { overflow: 'auto', flex: 1, minHeight: 120 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: {
    position: 'sticky',
    top: 0,
    background: 'var(--fs-surface-alt, #f5f5f5)',
    textAlign: 'left',
    padding: '8px 12px',
    fontWeight: 600,
    borderBottom: '1px solid var(--fs-border, #ddd)',
  },
  td: { padding: '6px 12px', borderBottom: '1px solid var(--fs-border-soft, #eee)' },
  footer: {
    padding: '12px 18px',
    borderTop: '1px solid var(--fs-border, #ddd)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  btn: {
    padding: '7px 14px',
    borderRadius: 6,
    border: '1px solid var(--fs-border, #ccc)',
    background: 'var(--fs-surface, #fff)',
    color: 'inherit',
    cursor: 'pointer',
    fontSize: 13,
  },
  btnPrimary: {
    padding: '7px 14px',
    borderRadius: 6,
    border: '1px solid var(--fs-accent, #2563eb)',
    background: 'var(--fs-accent, #2563eb)',
    color: '#fff',
    cursor: 'pointer',
    fontSize: 13,
    fontWeight: 600,
  },
  error: { color: 'var(--fs-danger, #b91c1c)', fontSize: 13, margin: 0 },
  muted: { color: 'var(--fs-text-muted, #666)' },
};

const fmt = (n) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '–');

export default function ProposalReviewModal({ open, proposals, ws, onClose, onConfirmed }) {
  const [selected, setSelected] = useState(() => new Set());
  const [typeFilter, setTypeFilter] = useState('all');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState(null);
  const dialogRef = useRef(null);
  const headerCheckboxRef = useRef(null);

  const list = Array.isArray(proposals) ? proposals : [];

  useEffect(() => {
    if (open) {
      setSelected(new Set(list.map((p) => p.id)));
      setTypeFilter('all');
      setError(null);
      setIsSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, proposals]);

  const typeOptions = useMemo(() => summarizeByType(list), [list]);

  const visible = useMemo(
    () => (typeFilter === 'all' ? list : list.filter((p) => p.type === typeFilter)),
    [list, typeFilter]
  );

  const visibleSelectedCount = useMemo(
    () => visible.reduce((n, p) => n + (selected.has(p.id) ? 1 : 0), 0),
    [visible, selected]
  );
  const allVisibleSelected = visible.length > 0 && visibleSelectedCount === visible.length;
  const someVisibleSelected = visibleSelectedCount > 0 && !allVisibleSelected;

  useEffect(() => {
    if (headerCheckboxRef.current) headerCheckboxRef.current.indeterminate = someVisibleSelected;
  }, [someVisibleSelected]);

  const requestClose = useCallback(() => {
    if (!isSaving && typeof onClose === 'function') onClose();
  }, [isSaving, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    dialogRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape') requestClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
    };
  }, [open, requestClose]);

  const toggleOne = useCallback((id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleVisible = useCallback(() => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (visible.every((p) => next.has(p.id))) visible.forEach((p) => next.delete(p.id));
      else visible.forEach((p) => next.add(p.id));
      return next;
    });
  }, [visible]);

  const handleConfirm = useCallback(async () => {
    const chosen = list.filter((p) => selected.has(p.id));
    if (chosen.length === 0 || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await commitImportedElements(ws, chosen);
      if (typeof onConfirmed === 'function') onConfirmed(chosen);
      if (typeof onClose === 'function') onClose();
    } catch (err) {
      setError(err?.message || 'Failed to save imported elements.');
    } finally {
      setIsSaving(false);
    }
  }, [list, selected, isSaving, ws, onConfirmed, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      style={styles.backdrop}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="proposal-review-title"
        tabIndex={-1}
        style={styles.dialog}
      >
        <div style={styles.header}>
          <h2 id="proposal-review-title" style={styles.title}>
            Review proposed elements
          </h2>
          <button type="button" style={styles.btn} onClick={requestClose} disabled={isSaving} aria-label="Close">
            ✕
          </button>
        </div>

        <div style={styles.toolbar}>
          <label>
            <span style={styles.muted}>Type: </span>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} disabled={isSaving}>
              <option value="all">All ({list.length})</option>
              {typeOptions.map(({ type, count }) => (
                <option key={type} value={type}>
                  {type} ({count})
                </option>
              ))}
            </select>
          </label>
          <button type="button" style={styles.btn} onClick={toggleVisible} disabled={isSaving || visible.length === 0}>
            {allVisibleSelected ? 'Reject shown' : 'Accept shown'}
          </button>
          <span style={styles.muted} aria-live="polite">
            {selected.size} of {list.length} selected
          </span>
        </div>

        <div style={styles.tableWrap}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={{ ...styles.th, width: 36 }}>
                  <input
                    ref={headerCheckboxRef}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleVisible}
                    disabled={isSaving || visible.length === 0}
                    aria-label="Toggle all shown elements"
                  />
                </th>
                <th style={styles.th}>Label</th>
                <th style={styles.th}>Type</th>
                <th style={styles.th}>Story</th>
                <th style={styles.th}>Position</th>
                <th style={styles.th}>Size</th>
                <th style={styles.th}>Rotation</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td style={{ ...styles.td, ...styles.muted }} colSpan={7}>
                    No elements to show.
                  </td>
                </tr>
              )}
              {visible.map((el) => {
                const isSelected = selected.has(el.id);
                return (
                  <tr key={el.id} style={{ opacity: isSelected ? 1 : 0.5 }}>
                    <td style={styles.td}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleOne(el.id)}
                        disabled={isSaving}
                        aria-label={`${isSelected ? 'Reject' : 'Accept'} ${el.label}`}
                      />
                    </td>
                    <td style={styles.td}>{el.label}</td>
                    <td style={styles.td}>{el.type}</td>
                    <td style={styles.td}>{el.storyId ?? '–'}</td>
                    <td style={styles.td}>
                      {fmt(el.x)}, {fmt(el.y)}
                    </td>
                    <td style={styles.td}>
                      {fmt(el.width)} × {fmt(el.height)}
                    </td>
                    <td style={styles.td}>{fmt(el.rotation)}°</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={styles.footer}>
          <div style={{ minHeight: 18, flex: 1 }}>
            {error && (
              <p role="alert" style={styles.error}>
                {error}
              </p>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={styles.btn} onClick={requestClose} disabled={isSaving}>
              Cancel
            </button>
            <button
              type="button"
              style={{ ...styles.btnPrimary, opacity: selected.size === 0 || isSaving ? 0.6 : 1 }}
              onClick={handleConfirm}
              disabled={selected.size === 0 || isSaving}
            >
              {isSaving ? 'Importing…' : `Import ${selected.size} element${selected.size === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

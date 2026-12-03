import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useDrawingImport } from '../../hooks/useDrawingImport';
import { commitImportedElements, summarizeByType } from '../../utils/canonicalToWorkspace';
import ProposalReviewModal from './ProposalReviewModal';

const ACCEPTED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.dxf', '.dwg'];
const MAX_FILE_BYTES = 50 * 1024 * 1024;

const styles = {
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    padding: 12,
    fontSize: 13,
    color: 'var(--fs-text, #1a1a1a)',
  },
  drop: (active, disabled) => ({
    border: `2px dashed ${active ? 'var(--fs-accent, #2563eb)' : 'var(--fs-border, #bbb)'}`,
    background: active ? 'var(--fs-accent-soft, rgba(37,99,235,0.08))' : 'transparent',
    borderRadius: 8,
    padding: '24px 16px',
    textAlign: 'center',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.6 : 1,
    outline: 'none',
  }),
  barTrack: {
    height: 8,
    borderRadius: 4,
    background: 'var(--fs-border-soft, #e5e5e5)',
    overflow: 'hidden',
  },
  barFill: (pct) => ({
    height: '100%',
    width: `${pct}%`,
    background: 'var(--fs-accent, #2563eb)',
    transition: 'width 200ms ease',
  }),
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 },
  row: {
    display: 'flex',
    justifyContent: 'space-between',
    padding: '4px 8px',
    borderRadius: 4,
    background: 'var(--fs-surface-alt, #f5f5f5)',
  },
  actions: { display: 'flex', gap: 8 },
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
  error: {
    color: 'var(--fs-danger, #b91c1c)',
    border: '1px solid var(--fs-danger, #b91c1c)',
    borderRadius: 6,
    padding: '8px 10px',
    margin: 0,
  },
  success: { color: 'var(--fs-success, #15803d)', margin: 0 },
  muted: { color: 'var(--fs-text-muted, #666)' },
};

function validateFile(file) {
  const name = file?.name?.toLowerCase() ?? '';
  if (!ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return `Unsupported file type. Accepted: ${ACCEPTED_EXTENSIONS.join(', ')}`;
  }
  if (file.size === 0) return 'The selected file is empty.';
  if (file.size > MAX_FILE_BYTES) {
    return `File is too large. Maximum size is ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB.`;
  }
  return null;
}

export default function DrawingImportPanel({ ws, onImported }) {
  const { uploadDrawing, isProcessing, progress, proposals, importError, reset, clearError } =
    useDrawingImport();

  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [importedCount, setImportedCount] = useState(null);
  const inputRef = useRef(null);
  const dragDepth = useRef(0);

  const summary = useMemo(() => summarizeByType(proposals), [proposals]);
  const hasProposals = proposals.length > 0;
  const busy = isProcessing || isCommitting;
  const error = localError || importError;

  const handleFile = useCallback(
    (file) => {
      if (!file) return;
      setImportedCount(null);
      const problem = validateFile(file);
      if (problem) {
        setLocalError(problem);
        return;
      }
      setLocalError(null);
      uploadDrawing(file);
    },
    [uploadDrawing]
  );

  const onDrop = useCallback(
    (e) => {
      e.preventDefault();
      dragDepth.current = 0;
      setIsDragging(false);
      if (busy || hasProposals) return;
      const files = e.dataTransfer?.files;
      if (files && files.length > 1) {
        setLocalError('Please drop a single drawing file.');
        return;
      }
      handleFile(files?.[0]);
    },
    [busy, hasProposals, handleFile]
  );

  const onInputChange = useCallback(
    (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      handleFile(file);
    },
    [handleFile]
  );

  const openPicker = useCallback(() => {
    if (!busy && !hasProposals) inputRef.current?.click();
  }, [busy, hasProposals]);

  const handleAcceptAll = useCallback(async () => {
    if (!hasProposals || isCommitting) return;
    setIsCommitting(true);
    setLocalError(null);
    try {
      const count = await commitImportedElements(ws, proposals);
      setImportedCount(count);
      if (typeof onImported === 'function') onImported(proposals);
      reset();
    } catch (err) {
      setLocalError(err?.message || 'Failed to save imported elements.');
    } finally {
      setIsCommitting(false);
    }
  }, [hasProposals, isCommitting, ws, proposals, onImported, reset]);

  const handleReviewConfirmed = useCallback(
    (chosen) => {
      setImportedCount(chosen.length);
      if (typeof onImported === 'function') onImported(chosen);
      reset();
    },
    [onImported, reset]
  );

  const handleDiscard = useCallback(() => {
    setLocalError(null);
    setImportedCount(null);
    reset();
  }, [reset]);

  const dismissError = useCallback(() => {
    setLocalError(null);
    clearError();
  }, [clearError]);

  return (
    <section style={styles.panel} aria-label="Drawing import">
      {!hasProposals && (
        <div
          role="button"
          tabIndex={busy ? -1 : 0}
          aria-disabled={busy}
          aria-label="Upload a drawing. Drop a file here or press Enter to browse."
          style={styles.drop(isDragging, busy)}
          onClick={openPicker}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openPicker();
            }
          }}
          onDragEnter={(e) => {
            e.preventDefault();
            dragDepth.current += 1;
            if (!busy) setIsDragging(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => {
            e.preventDefault();
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setIsDragging(false);
          }}
          onDrop={onDrop}
        >
          <div style={{ fontWeight: 600 }}>
            {isDragging ? 'Release to upload' : 'Drop a drawing here, or click to browse'}
          </div>
          <div style={styles.muted}>
            {ACCEPTED_EXTENSIONS.join(' ')} · up to {Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB
          </div>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS.join(',')}
            onChange={onInputChange}
            style={{ display: 'none' }}
            tabIndex={-1}
          />
        </div>
      )}

      {isProcessing && (
        <div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label="Drawing import progress"
            style={styles.barTrack}
          >
            <div style={styles.barFill(progress)} />
          </div>
          <div style={{ ...styles.muted, marginTop: 4, display: 'flex', justifyContent: 'space-between' }}>
            <span>{progress < 35 ? 'Uploading…' : progress < 92 ? 'Analysing drawing…' : 'Loading proposals…'}</span>
            <span>{progress}%</span>
          </div>
          <div style={{ marginTop: 8 }}>
            <button type="button" style={styles.btn} onClick={handleDiscard}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" style={styles.error}>
          {error}{' '}
          <button type="button" style={{ ...styles.btn, padding: '2px 8px', marginLeft: 6 }} onClick={dismissError}>
            Dismiss
          </button>
        </p>
      )}

      {importedCount !== null && !hasProposals && !isProcessing && (
        <p role="status" style={styles.success}>
          Imported {importedCount} element{importedCount === 1 ? '' : 's'}.
        </p>
      )}

      {hasProposals && (
        <div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>
            {proposals.length} proposed element{proposals.length === 1 ? '' : 's'}
          </div>
          <ul style={styles.list}>
            {summary.map(({ type, count }) => (
              <li key={type} style={styles.row}>
                <span>{type}</span>
                <span style={styles.muted}>{count}</span>
              </li>
            ))}
          </ul>
          <div style={{ ...styles.actions, marginTop: 12 }}>
            <button type="button" style={styles.btnPrimary} onClick={handleAcceptAll} disabled={isCommitting}>
              {isCommitting ? 'Importing…' : 'Accept All'}
            </button>
            <button type="button" style={styles.btn} onClick={() => setReviewOpen(true)} disabled={isCommitting}>
              Review
            </button>
            <button type="button" style={styles.btn} onClick={handleDiscard} disabled={isCommitting}>
              Discard
            </button>
          </div>
        </div>
      )}

      <ProposalReviewModal
        open={reviewOpen}
        proposals={proposals}
        ws={ws}
        onClose={() => setReviewOpen(false)}
        onConfirmed={handleReviewConfirmed}
      />
    </section>
  );
}

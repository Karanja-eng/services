/**
 * Fundi Studio — Stage: Design Panel
 * Guard state when analysis missing or stale; member capacity table when current.
 */
import React from 'react';
import { AlertTriangle, ExternalLink, Play } from 'lucide-react';
import styles from './StructuralWorkspace.module.css';

export default function StageDesignPanel({
  members = [],
  hasAnalysis = false,
  isStale = false,
  onRunAnalysis,
  onOpenDesigner,
}) {
  const designable = members.filter((m) => m.type === 'beam' || m.type === 'column');

  if (!hasAnalysis || isStale) {
    return (
      <div style={{ padding: 14 }}>
        <div className={styles.wsResultsCard} style={{ margin: 0, borderColor: 'var(--ws-warn)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ws-warn)', fontSize: 12 }}>
            <AlertTriangle size={15} />
            <span>
              {isStale
                ? 'Model changed since last analysis. Re-run analysis before running design checks.'
                : 'Design checks require analysis results.'}
            </span>
          </div>
          <button type="button" onClick={onRunAnalysis} className={styles.wsActionBtn}>
            <Play size={13} /> Run Analysis Now
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ padding: 12 }}>
      <div style={{ overflowX: 'auto', maxHeight: 210, border: '1px solid var(--ws-border)', borderRadius: 6 }}>
        <table className={styles.wsMemberTable}>
          <thead>
            <tr>
              <th>ID</th>
              <th>Type</th>
              <th>Story</th>
              <th>M (kNm)</th>
              <th>V (kN)</th>
              <th>Utilization</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {designable.map((m) => {
              const ar = m.analysisResults || {};
              const util = typeof ar.utilization === 'number' ? ar.utilization : null;
              const utilColor = util === null ? 'var(--ws-text-muted)' : util > 1 ? 'var(--ws-danger)' : util >= 0.8 ? 'var(--ws-warn)' : 'var(--ws-ok)';
              return (
                <tr key={m.id}>
                  <td>{m.id}</td>
                  <td>{m.type}</td>
                  <td>{m.layer || '—'}</td>
                  <td>{ar.M?.toFixed?.(1) ?? ar.Mmax?.toFixed?.(1) ?? '—'}</td>
                  <td>{ar.V?.toFixed?.(1) ?? ar.Vmax?.toFixed?.(1) ?? '—'}</td>
                  <td style={{ color: utilColor }}>{util !== null ? `${(util * 100).toFixed(0)}%` : '—'}</td>
                  <td>
                    <button
                      type="button"
                      onClick={() => onOpenDesigner?.(m)}
                      className={styles.wsStripBtn}
                      style={{ color: 'var(--ws-accent-hi)' }}
                    >
                      <ExternalLink size={12} /> Design
                    </button>
                  </td>
                </tr>
              );
            })}
            {designable.length === 0 && (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', color: 'var(--ws-text-muted)', padding: 16 }}>
                  No beams or columns in model.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

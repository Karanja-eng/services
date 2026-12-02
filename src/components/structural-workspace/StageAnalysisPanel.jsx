/**
 * Fundi Studio — Stage: Analysis Panel
 * Full-width Run Analysis button, 4-step progress stepper, results summary card, error card with Copy Error.
 */
import React, { useState } from 'react';
import { Play, RefreshCw, CheckCircle2, AlertTriangle, Copy, Check } from 'lucide-react';
import styles from './StructuralWorkspace.module.css';

const STEPS = ['Build Model', 'Assign Loads', 'Solve', 'Extract Results'];

function extractSummaryMetrics(analysisResults, elements = []) {
  if (!analysisResults) return null;
  const forces = analysisResults.member_forces || analysisResults.results?.member_forces || {};
  let maxM = 0;
  let maxMId = '—';
  let maxV = 0;
  Object.entries(forces).forEach(([id, f]) => {
    const m = Math.abs(Number(f?.M ?? f?.Mmax ?? f?.Mz ?? 0));
    const v = Math.abs(Number(f?.V ?? f?.Vmax ?? f?.Vy ?? 0));
    if (m > maxM) {
      maxM = m;
      maxMId = id;
    }
    if (v > maxV) maxV = v;
  });
  const maxDefl = Number(analysisResults.max_displacement_mm ?? analysisResults.max_deflection_mm ?? 0);
  return {
    memberCount: Object.keys(forces).length || elements.length,
    maxM,
    maxMId,
    maxV,
    maxDefl,
  };
}

export default function StageAnalysisPanel({
  analysisMethod,
  onMethodChange,
  onRunAnalysis,
  isAnalyzing,
  isStale,
  diagnostics = [],
  analysisResults,
  elements = [],
}) {
  const [copied, setCopied] = useState(false);
  const errorLine = diagnostics.find((d) => String(d).startsWith('ERROR:'));
  const summary = extractSummaryMetrics(analysisResults, elements);

  const activeStep = isAnalyzing
    ? 2
    : analysisResults && !errorLine
    ? 4
    : 0;

  const copyError = async () => {
    if (!errorLine) return;
    try {
      await navigator.clipboard.writeText(errorLine);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={onRunAnalysis}
          disabled={isAnalyzing}
          className={styles.wsActionBtn}
          style={{ height: 40, flex: '1 1 220px', fontSize: 13 }}
        >
          {isAnalyzing ? (
            <><RefreshCw size={15} /> Solving Frame...</>
          ) : (
            <><Play size={15} /> Run Analysis</>
          )}
        </button>

        <select
          value={analysisMethod}
          onChange={(e) => onMethodChange?.(e.target.value)}
          className={styles.wsStripSelect}
          style={{ height: 40, padding: '0 10px' }}
        >
          <option value="orchestrator_auto">Auto Orchestrator</option>
          <option value="anastruct">anaStruct (2D)</option>
          <option value="pynite">PyNiteFEA (3D)</option>
          <option value="opensees">OpenSeesPy</option>
          <option value="stiffness">Direct Stiffness</option>
        </select>
      </div>

      {/* Progress Stepper */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
        {STEPS.map((label, idx) => {
          const done = activeStep > idx;
          const current = isAnalyzing && idx === 2;
          return (
            <div
              key={label}
              style={{
                padding: '5px 8px',
                borderRadius: 4,
                border: `1px solid ${done || current ? 'var(--ws-accent)' : 'var(--ws-border)'}`,
                background: done ? 'var(--ws-accent-dim)' : 'var(--ws-surface-2)',
                color: done || current ? 'var(--ws-text)' : 'var(--ws-text-muted)',
                fontSize: 11,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <CheckCircle2 size={12} color={done ? 'var(--ws-ok)' : current ? 'var(--ws-accent-hi)' : 'var(--ws-text-dim)'} />
              <span>{label}</span>
            </div>
          );
        })}
      </div>

      {/* Results Summary Card */}
      {summary && !errorLine && (
        <div className={styles.wsResultsCard} style={{ margin: 0, display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', fontFamily: 'var(--ws-mono)', fontSize: 12 }}>
          <span>Members analysed <strong style={{ color: '#fff' }}>{summary.memberCount}</strong></span>
          <span>Max M <strong style={{ color: 'var(--ws-accent-hi)' }}>{summary.maxM.toFixed(1)} kNm</strong> ({summary.maxMId})</span>
          <span>Max V <strong style={{ color: 'var(--ws-ok)' }}>{summary.maxV.toFixed(1)} kN</strong></span>
          <span>Max Defl <strong style={{ color: 'var(--ws-purple)' }}>{summary.maxDefl.toFixed(1)} mm</strong></span>
          {isStale && <span className={styles.wsBadgeStale}>⚠ Stale</span>}
        </div>
      )}

      {/* Error Card */}
      {errorLine && (
        <div
          className={styles.wsResultsCard}
          style={{ margin: 0, borderColor: 'var(--ws-danger)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ws-danger)', fontSize: 12, fontFamily: 'var(--ws-mono)' }}>
            <AlertTriangle size={14} />
            <span>{errorLine}</span>
          </div>
          <button type="button" onClick={copyError} className={`${styles.wsActionBtn} ${styles.secondary}`}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy Error'}</span>
          </button>
        </div>
      )}
    </div>
  );
}

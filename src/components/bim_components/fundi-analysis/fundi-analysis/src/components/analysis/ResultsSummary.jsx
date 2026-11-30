import React, { useCallback, useMemo } from 'react';
import { utilisationColour } from './ResultsOverlay';

const PRINT_STYLE_ID = 'analysis-results-print-style';

function ensurePrintStyles() {
  if (typeof document === 'undefined' || document.getElementById(PRINT_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = PRINT_STYLE_ID;
  style.textContent = `
    @media print {
      body * { visibility: hidden !important; }
      .analysis-results-summary, .analysis-results-summary * { visibility: visible !important; }
      .analysis-results-summary { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: none !important; }
      .analysis-results-summary .no-print { display: none !important; }
    }
  `;
  document.head.appendChild(style);
}

export function summarise(results) {
  if (!results || !Array.isArray(results.members) || results.members.length === 0) {
    return { max: null, governingMemberId: null, failing: 0, total: 0 };
  }
  let max = -Infinity;
  let governingMemberId = null;
  let failing = 0;
  for (const m of results.members) {
    const u = m.utilisation;
    if (!Number.isFinite(u)) continue;
    if (u > 1) failing += 1;
    if (u > max) {
      max = u;
      governingMemberId = m.id;
    }
  }
  return {
    max: max === -Infinity ? null : max,
    governingMemberId,
    failing,
    total: results.members.length,
  };
}

function formatNumber(v) {
  return Number.isFinite(v) ? v.toFixed(2) : 'n/a';
}

const panelStyle = {
  display: 'flex', flexDirection: 'column', gap: 10, padding: 12, fontSize: 13,
  border: '1px solid #d0d5dd', borderRadius: 6, background: '#fff',
};
const titleStyle = { margin: 0, fontSize: 15, fontWeight: 600 };
const btnStyle = { padding: '4px 10px', border: '1px solid #d0d5dd', borderRadius: 4, background: '#f9fafb', cursor: 'pointer' };
const dtStyle = { color: '#475467' };
const ddStyle = { margin: 0 };
const cellStyle = { padding: '3px 6px', borderBottom: '1px solid #f2f4f7' };

export default function ResultsSummary({ results, projectName, loadCombinations }) {
  const summary = useMemo(() => summarise(results), [results]);

  const governingMember = useMemo(
    () => (results?.members || []).find((m) => m.id === summary.governingMemberId) || null,
    [results, summary.governingMemberId]
  );

  const governingCombination = useMemo(() => {
    if (!results) return null;
    return (
      governingMember?.governingCombination ??
      results.governingCombination ??
      (loadCombinations && loadCombinations.length === 1 ? loadCombinations[0].name : null)
    );
  }, [results, governingMember, loadCombinations]);

  const handleExport = useCallback(() => {
    ensurePrintStyles();
    window.print();
  }, []);

  if (!results) {
    return (
      <section style={panelStyle} aria-label="Analysis summary">
        <h3 style={titleStyle}>Analysis Summary</h3>
        <p style={{ margin: 0, color: '#667085' }}>No results yet. Run an analysis to see the summary.</p>
      </section>
    );
  }

  const warnings = results.warnings || [];
  const passing = summary.max !== null && summary.max <= 1;

  return (
    <section className="analysis-results-summary" style={panelStyle} aria-label="Analysis summary">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={titleStyle}>Analysis Summary{projectName ? ` — ${projectName}` : ''}</h3>
        <button type="button" className="no-print" onClick={handleExport} style={btnStyle}>
          Export to PDF
        </button>
      </div>

      <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 16px', margin: 0 }}>
        <dt style={dtStyle}>Max utilisation</dt>
        <dd style={ddStyle}>
          {summary.max === null ? (
            'n/a'
          ) : (
            <span style={{ color: utilisationColour(summary.max), fontWeight: 700 }}>
              {summary.max.toFixed(2)} {passing ? '(OK)' : '(FAIL)'}
            </span>
          )}
        </dd>

        <dt style={dtStyle}>Governing member</dt>
        <dd style={ddStyle}>{summary.governingMemberId ?? 'n/a'}</dd>

        <dt style={dtStyle}>Governing combination</dt>
        <dd style={ddStyle}>{governingCombination ?? 'Not reported'}</dd>

        <dt style={dtStyle}>Members over capacity</dt>
        <dd style={ddStyle}>
          {summary.failing} of {summary.total}
        </dd>

        {governingMember?.forceEnvelope && (
          <>
            <dt style={dtStyle}>Governing envelope</dt>
            <dd style={ddStyle}>
              {['M', 'V', 'N']
                .map((k) => `${k} = ${formatNumber(governingMember.forceEnvelope[k])}`)
                .join('   ')}
            </dd>
          </>
        )}
      </dl>

      <div>
        <h4 style={{ margin: '8px 0 4px', fontSize: 13 }}>Warnings ({warnings.length})</h4>
        {warnings.length === 0 ? (
          <p style={{ margin: 0, color: '#667085' }}>No warnings.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {warnings.map((w, i) => (
              <li key={`${i}-${typeof w === 'string' ? w : w?.message ?? ''}`} style={{ color: '#b54708' }}>
                {typeof w === 'string' ? w : w?.message ?? JSON.stringify(w)}
              </li>
            ))}
          </ul>
        )}
      </div>

      {results.members.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr>
              {['Member', 'M', 'V', 'N', 'Utilisation'].map((h) => (
                <th key={h} style={{ textAlign: 'left', borderBottom: '1px solid #d0d5dd', padding: '4px 6px' }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...results.members]
              .sort((a, b) => (b.utilisation ?? -Infinity) - (a.utilisation ?? -Infinity))
              .map((m) => (
                <tr key={m.id}>
                  <td style={cellStyle}>{m.id}</td>
                  <td style={cellStyle}>{formatNumber(m.forceEnvelope?.M)}</td>
                  <td style={cellStyle}>{formatNumber(m.forceEnvelope?.V)}</td>
                  <td style={cellStyle}>{formatNumber(m.forceEnvelope?.N)}</td>
                  <td style={{ ...cellStyle, color: utilisationColour(m.utilisation), fontWeight: 600 }}>
                    {Number.isFinite(m.utilisation) ? m.utilisation.toFixed(2) : 'n/a'}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

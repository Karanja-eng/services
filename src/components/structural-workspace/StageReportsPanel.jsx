/**
 * Fundi Studio — Stage: Reports Panel
 * Section checklist + client-side printable HTML/JSON report generator.
 */
import React, { useState } from 'react';
import { FileText, Printer } from 'lucide-react';
import styles from './StructuralWorkspace.module.css';

export default function StageReportsPanel({
  projectName = 'Fundi Tower',
  buildingName = 'Building A',
  stories = [],
  elements = [],
  slabLoad = { dead: 5.0, live: 2.5 },
  hasAnalysis = false,
  analysisResults = null,
}) {
  const [sections, setSections] = useState({
    summary: true,
    geometry: true,
    materials: true,
    sections: true,
    loads: true,
    analysis: hasAnalysis,
    design: false,
  });
  const [format, setFormat] = useState('pdf');

  const toggle = (key) => setSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const generateReport = () => {
    const payload = {
      projectName,
      buildingName,
      generatedAt: new Date().toISOString(),
      stories: sections.geometry ? stories : undefined,
      elementCount: elements.length,
      loads: sections.loads ? slabLoad : undefined,
      elements: sections.geometry ? elements : undefined,
      analysisResults: sections.analysis ? analysisResults : undefined,
    };

    if (format === 'json') {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${projectName.replace(/\s+/g, '_')}_report.json`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) return;
    const rowsHtml = elements
      .map((el) => `<tr><td>${el.id}</td><td>${el.type}</td><td>${el.layer || '—'}</td><td>${el.properties?.material || 'C30'}</td><td>${el.analysisResults?.M?.toFixed?.(1) ?? '—'}</td><td>${el.analysisResults?.N?.toFixed?.(1) ?? '—'}</td></tr>`)
      .join('');
    win.document.write(`<!doctype html><html><head><title>${projectName} — Structural Report</title>
      <style>body{font-family:Inter,Segoe UI,sans-serif;padding:32px;color:#111}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #cbd5e1;padding:6px 10px;font-size:12px;text-align:left}th{background:#f1f5f9}</style>
      </head><body>
      <h1>${projectName} — Structural Engineering Report</h1>
      <p>${buildingName} · Generated ${new Date().toLocaleString()}</p>
      ${sections.summary ? `<p>Stories: ${stories.length} · Total Elements: ${elements.length}</p>` : ''}
      ${sections.loads ? `<p>Gravity Loads: Dead Gk = ${slabLoad.dead} kN/m², Live Qk = ${slabLoad.live} kN/m²</p>` : ''}
      ${sections.geometry ? `<table><thead><tr><th>ID</th><th>Type</th><th>Story</th><th>Material</th><th>M (kNm)</th><th>N (kN)</th></tr></thead><tbody>${rowsHtml}</tbody></table>` : ''}
      </body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  const items = [
    { key: 'summary', label: 'Project Summary', disabled: false },
    { key: 'geometry', label: 'Geometry', disabled: false },
    { key: 'materials', label: 'Materials', disabled: false },
    { key: 'sections', label: 'Sections', disabled: false },
    { key: 'loads', label: 'Loads', disabled: false },
    { key: 'analysis', label: 'Analysis Results', disabled: !hasAnalysis, req: 'requires analysis' },
    { key: 'design', label: 'Design Checks', disabled: !hasAnalysis, req: 'requires design' },
  ];

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        {items.map((item) => (
          <label
            key={item.key}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: item.disabled ? 'var(--ws-text-dim)' : 'var(--ws-text)',
              cursor: item.disabled ? 'not-allowed' : 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(sections[item.key])}
              disabled={item.disabled}
              onChange={() => toggle(item.key)}
              style={{ accentColor: 'var(--ws-accent)' }}
            />
            <span>{item.label}</span>
            {item.disabled && item.req && <span style={{ fontSize: 10, color: 'var(--ws-text-muted)' }}>[{item.req}]</span>}
          </label>
        ))}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button type="button" onClick={generateReport} className={styles.wsActionBtn}>
          <Printer size={14} /> Generate Report
        </button>
        <select value={format} onChange={(e) => setFormat(e.target.value)} className={styles.wsStripSelect}>
          <option value="pdf">format: PDF / Print</option>
          <option value="json">format: JSON</option>
        </select>
        <span style={{ fontSize: 11, color: 'var(--ws-text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <FileText size={12} /> Client-side export ready
        </span>
      </div>
    </div>
  );
}

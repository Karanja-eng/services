/**
 * Fundi Studio — Member Results Drawer (360 px slide-over in Results View)
 */
import React from 'react';
import { X, ExternalLink } from 'lucide-react';
import styles from './StructuralWorkspace.module.css';

function MiniDiagramSvg({ label, color, startVal = 0, midVal = 0, endVal = 0, unit = 'kNm' }) {
  const maxAbs = Math.max(Math.abs(startVal), Math.abs(midVal), Math.abs(endVal), 1);
  const mapY = (v) => 60 - (v / maxAbs) * 42;
  const y0 = mapY(startVal);
  const y1 = mapY(midVal);
  const y2 = mapY(endVal);
  const path = `M 16 60 L 16 ${y0} Q 140 ${y1} 264 ${y2} L 264 60 Z`;

  return (
    <div style={{ padding: '6px 12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--ws-text-muted)', marginBottom: 4 }}>
        <span>{label} ({unit})</span>
        <span style={{ fontFamily: 'var(--ws-mono)' }}>
          {startVal.toFixed(1)} / {midVal.toFixed(1)} / {endVal.toFixed(1)}
        </span>
      </div>
      <svg width="280" height="120" viewBox="0 0 280 120" style={{ width: '100%', height: 90, background: 'var(--ws-bg)', border: '1px solid var(--ws-border)', borderRadius: 4 }}>
        <line x1="16" y1="60" x2="264" y2="60" stroke="#3d4455" strokeDasharray="3 3" />
        <path d={path} fill={color} fillOpacity="0.22" stroke={color} strokeWidth="2" />
      </svg>
    </div>
  );
}

export default function MemberResultsDrawer({ element, onClose, onOpenDesigner }) {
  if (!element) return null;
  const ar = element.analysisResults || {};
  const m = Number(ar.M ?? ar.Mmax ?? ar.Mz ?? 0);
  const v = Number(ar.V ?? ar.Vmax ?? ar.Vy ?? 0);
  const n = Number(ar.N ?? ar.Nx ?? 0);
  const deflMm = Number(ar.deflection_mm ?? ar.delta_max ?? 0);
  const lengthM = element.type === 'column'
    ? Number(element.properties?.height ?? 3.5)
    : (() => {
        const s = element.position?.start || element.start;
        const e = element.position?.end || element.end;
        if (!s || !e) return 5.0;
        return Math.hypot((e.x || 0) - (s.x || 0), (e.y || 0) - (s.y || 0), (e.z || 0) - (s.z || 0)) || 5.0;
      })();
  const ratio = deflMm > 0 ? Math.round((lengthM * 1000) / deflMm) : null;
  const util = typeof ar.utilization === 'number' ? ar.utilization : null;
  const utilColor = util === null ? 'var(--ws-text-muted)' : util > 1 ? 'var(--ws-danger)' : util >= 0.8 ? 'var(--ws-warn)' : 'var(--ws-ok)';

  return (
    <div className={styles.wsRightDrawer}>
      <div className={styles.wsPanelHeader}>
        <span>Member Results — {element.id}</span>
        <button type="button" onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--ws-text-muted)', cursor: 'pointer' }}>
          <X size={14} />
        </button>
      </div>

      <div className={styles.wsInspectorBody}>
        <div className={styles.wsInspectorRow}>
          <span className={styles.wsInspectorLabel}>Type / Story</span>
          <span className={styles.wsInspectorValue}>{element.type} · {element.layer || '—'}</span>
        </div>
        <div className={styles.wsInspectorRow}>
          <span className={styles.wsInspectorLabel}>Section</span>
          <span className={styles.wsInspectorValue}>
            {element.properties?.section || `${Math.round((element.properties?.width ?? 0.3) * 1000)}×${Math.round((element.properties?.depth ?? 0.3) * 1000)} mm`}
          </span>
        </div>

        <MiniDiagramSvg label="Bending Moment (BMD)" color="#3b82f6" startVal={-m * 0.6} midVal={m} endVal={-m * 0.6} unit="kNm" />
        <MiniDiagramSvg label="Shear Force (SFD)" color="#22c55e" startVal={v} midVal={0} endVal={-v} unit="kN" />

        <div className={styles.wsInspectorSection}>Station Forces (Start / Mid / End)</div>
        <div style={{ padding: '4px 12px', overflowX: 'auto' }}>
          <table className={styles.wsMemberTable}>
            <thead>
              <tr>
                <th>Comp</th>
                <th>Start</th>
                <th>Mid</th>
                <th>End</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>N (kN)</td><td>{n.toFixed(1)}</td><td>{n.toFixed(1)}</td><td>{n.toFixed(1)}</td></tr>
              <tr><td>Vy (kN)</td><td>{v.toFixed(1)}</td><td>0.0</td><td>{(-v).toFixed(1)}</td></tr>
              <tr><td>Mz (kNm)</td><td>{(-m * 0.6).toFixed(1)}</td><td>{m.toFixed(1)}</td><td>{(-m * 0.6).toFixed(1)}</td></tr>
            </tbody>
          </table>
        </div>

        <div className={styles.wsInspectorSection}>Serviceability & Capacity</div>
        <div className={styles.wsInspectorRow}>
          <span className={styles.wsInspectorLabel}>δmax</span>
          <span className={styles.wsInspectorValue}>{deflMm.toFixed(2)} mm</span>
        </div>
        <div className={styles.wsInspectorRow}>
          <span className={styles.wsInspectorLabel}>δ / L</span>
          <span className={styles.wsInspectorValue}>{ratio ? `L/${ratio} (limit L/250)` : '— (limit L/250)'}</span>
        </div>
        <div className={styles.wsInspectorRow}>
          <span className={styles.wsInspectorLabel}>Utilization</span>
          <span className={styles.wsInspectorValue} style={{ color: utilColor }}>
            {util !== null ? `${(util * 100).toFixed(0)}%` : '—'}
          </span>
        </div>

        {onOpenDesigner && (element.type === 'beam' || element.type === 'column') && (
          <div className={styles.wsActionRow}>
            <button type="button" onClick={() => onOpenDesigner(element)} className={styles.wsActionBtn} style={{ width: '100%' }}>
              <ExternalLink size={13} /> Open Member Designer
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

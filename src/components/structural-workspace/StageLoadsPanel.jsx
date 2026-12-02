/**
 * Fundi Studio — Stage: Loads Panel
 * Wires selfWeight toggle, slab gravity loads, combinations & per-member load editor.
 */
import React from 'react';
import { Weight } from 'lucide-react';
import { DEFAULT_LOAD_COMBINATIONS } from './types';
import styles from './StructuralWorkspace.module.css';

export default function StageLoadsPanel({
  slabDeadLoad = 5.0,
  slabLiveLoad = 2.5,
  onSlabLoadChange,
  selfWeight = true,
  onToggleSelfWeight,
  selectedElement,
  onPropertyChange,
}) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, padding: 12 }}>
      <div className={styles.wsResultsCard} style={{ margin: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ws-text-dim)', marginBottom: 8 }}>
          <Weight size={12} color="var(--ws-purple)" /> Gravity Area Loads
        </div>
        <div className={styles.wsInspectorRow} style={{ padding: '3px 0' }}>
          <span className={styles.wsInspectorLabel}>Dead Gk (kN/m²)</span>
          <input
            type="number"
            step="0.25"
            value={slabDeadLoad}
            onChange={(e) => onSlabLoadChange?.('dead', parseFloat(e.target.value) || 0)}
            className={styles.wsInspectorInput}
          />
        </div>
        <div className={styles.wsInspectorRow} style={{ padding: '3px 0' }}>
          <span className={styles.wsInspectorLabel}>Live Qk (kN/m²)</span>
          <input
            type="number"
            step="0.25"
            value={slabLiveLoad}
            onChange={(e) => onSlabLoadChange?.('live', parseFloat(e.target.value) || 0)}
            className={styles.wsInspectorInput}
          />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 11, color: 'var(--ws-text)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={Boolean(selfWeight)}
            onChange={(e) => onToggleSelfWeight?.(e.target.checked)}
            style={{ accentColor: 'var(--ws-accent)' }}
          />
          <span>Include element self-weight (24 kN/m³)</span>
        </label>
      </div>

      <div className={styles.wsResultsCard} style={{ margin: 0 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ws-text-dim)', marginBottom: 8 }}>
          Load Combinations
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {DEFAULT_LOAD_COMBINATIONS.map((c) => (
            <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, padding: '4px 6px', background: 'var(--ws-bg)', borderRadius: 4, border: '1px solid var(--ws-border)' }}>
              <span>{c.name}</span>
              <span style={{ fontFamily: 'var(--ws-mono)', color: 'var(--ws-ok)', fontSize: 10 }}>ACTIVE</span>
            </div>
          ))}
        </div>
      </div>

      {selectedElement && (selectedElement.type === 'beam' || selectedElement.type === 'column') && (
        <div className={styles.wsResultsCard} style={{ margin: 0 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ws-text-dim)', marginBottom: 8 }}>
            Member Load — {selectedElement.id}
          </div>
          <div className={styles.wsInspectorRow} style={{ padding: '3px 0' }}>
            <span className={styles.wsInspectorLabel}>UDL DL (kN/m)</span>
            <input
              type="number"
              step="0.5"
              defaultValue={selectedElement.properties?.udlDead ?? 0}
              onBlur={(e) => onPropertyChange?.(selectedElement.id, 'udlDead', parseFloat(e.target.value) || 0)}
              className={styles.wsInspectorInput}
            />
          </div>
          <div className={styles.wsInspectorRow} style={{ padding: '3px 0' }}>
            <span className={styles.wsInspectorLabel}>UDL LL (kN/m)</span>
            <input
              type="number"
              step="0.5"
              defaultValue={selectedElement.properties?.udlLive ?? 0}
              onBlur={(e) => onPropertyChange?.(selectedElement.id, 'udlLive', parseFloat(e.target.value) || 0)}
              className={styles.wsInspectorInput}
            />
          </div>
        </div>
      )}
    </div>
  );
}

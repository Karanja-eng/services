/**
 * Fundi Studio — Properties Inspector Panel (Right Panel)
 */
import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  PanelRightClose,
  Trash2,
  Check,
} from 'lucide-react';
import { SECTIONS } from './steelAdapter';
import styles from './StructuralWorkspace.module.css';

function computeElementLength(el) {
  if (!el) return 0;
  if (el.type === 'column') return Number(el.properties?.height ?? 3.5);
  const s = el.position?.start || el.start;
  const e = el.position?.end || el.end;
  if (s && e) {
    const dx = (e.x || 0) - (s.x || 0);
    const dy = (e.y || 0) - (s.y || 0);
    const dz = (e.z || 0) - (s.z || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  return 0;
}

function fmtCoord(pt) {
  if (!pt) return '—';
  return `(${Number(pt.x || 0).toFixed(2)}, ${Number(pt.y || 0).toFixed(2)}, ${Number(pt.z || 0).toFixed(2)})`;
}

export default function PropertiesInspectorPanel({
  selectedElement,
  stories = [],
  elements = [],
  projectName = 'Fundi Tower',
  buildingName = 'Building A',
  units = 'm',
  hasAnalysis = false,
  isStale = false,
  onPropertyChange,
  onDeleteElement,
  onCopyElement,
  onOpenDesigner,
  onManageSections,
  onCollapse,
}) {
  const [draftWidthMm, setDraftWidthMm] = useState(300);
  const [draftDepthMm, setDraftDepthMm] = useState(300);
  const [draftHeightM, setDraftHeightM] = useState(3.5);

  useEffect(() => {
    if (!selectedElement) return;
    const p = selectedElement.properties || {};
    setDraftWidthMm(Math.round((p.width ?? 0.3) * 1000));
    setDraftDepthMm(Math.round((p.depth ?? (selectedElement.type === 'beam' ? 0.5 : 0.3)) * 1000));
    setDraftHeightM(p.height ?? 3.5);
  }, [selectedElement]);

  const totalHeight = stories.reduce((acc, s) => acc + Number(s.height || 3.5), 0);
  const designedCount = elements.filter((e) => typeof e.analysisResults?.utilization === 'number').length;

  const commitDim = (prop, mmVal) => {
    if (!selectedElement) return;
    const mVal = Math.max(0.05, (Number(mmVal) || 100) / 1000);
    onPropertyChange?.(selectedElement.id, prop, +mVal.toFixed(3));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div className={styles.wsPanelHeader}>
        <span>Properties Inspector</span>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse inspector"
            style={{ background: 'transparent', border: 'none', color: 'var(--ws-text-muted)', cursor: 'pointer', padding: 2 }}
          >
            <PanelRightClose size={13} />
          </button>
        )}
      </div>

      {!selectedElement ? (
        <div className={styles.wsInspectorBody}>
          <div className={styles.wsInspectorSection}>Project</div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Name</span>
            <span className={styles.wsInspectorValue}>{projectName}</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Description</span>
            <span className={styles.wsInspectorValue}>{buildingName}</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Code</span>
            <span className={styles.wsInspectorValue}>Eurocode 2 / 3</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Units</span>
            <span className={styles.wsInspectorValue}>SI ({units}, kN)</span>
          </div>

          <div className={styles.wsInspectorSection}>Building</div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Stories</span>
            <span className={styles.wsInspectorValue}>{stories.length}</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Height</span>
            <span className={styles.wsInspectorValue}>{totalHeight.toFixed(2)} m</span>
          </div>

          <div className={styles.wsInspectorSection}>Status</div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Elements</span>
            <span className={styles.wsInspectorValue}>{elements.length}</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Analysed</span>
            <span className={styles.wsInspectorValue} style={{ color: hasAnalysis ? (isStale ? 'var(--ws-warn)' : 'var(--ws-ok)') : 'var(--ws-text-muted)' }}>
              {hasAnalysis ? (isStale ? '⚠ Stale' : '● Yes') : '○ No'}
            </span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Designed</span>
            <span className={styles.wsInspectorValue}>
              {designedCount > 0 ? `● ${designedCount}/${elements.length}` : '○ No'}
            </span>
          </div>
        </div>
      ) : (
        <div className={styles.wsInspectorBody}>
          <div className={styles.wsInspectorSection}>
            <span>Element — {selectedElement.type}</span>
            <span style={{ fontFamily: 'var(--ws-mono)', color: 'var(--ws-accent-hi)' }}>{selectedElement.id}</span>
          </div>

          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Story</span>
            <select
              value={selectedElement.layer || stories[0]?.name || 'Floor 1'}
              onChange={(e) => onPropertyChange?.(selectedElement.id, 'layer', e.target.value)}
              className={styles.wsInspectorInput}
            >
              {stories.map((s) => (
                <option key={s.name} value={s.name}>{s.name}</option>
              ))}
            </select>
          </div>

          <div className={styles.wsInspectorSection}>Geometry</div>
          {selectedElement.type === 'column' ? (
            <>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>Base</span>
                <span className={styles.wsInspectorValue}>{fmtCoord(selectedElement.position)}</span>
              </div>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>Height (m)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  value={draftHeightM}
                  onChange={(e) => setDraftHeightM(e.target.value)}
                  onBlur={() => onPropertyChange?.(selectedElement.id, 'height', Math.max(0.5, Number(draftHeightM) || 3.5))}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  className={styles.wsInspectorInput}
                />
              </div>
            </>
          ) : (
            <>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>Start</span>
                <span className={styles.wsInspectorValue}>{fmtCoord(selectedElement.position?.start || selectedElement.start)}</span>
              </div>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>End</span>
                <span className={styles.wsInspectorValue}>{fmtCoord(selectedElement.position?.end || selectedElement.end)}</span>
              </div>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>Length</span>
                <span className={styles.wsInspectorValue}>{computeElementLength(selectedElement).toFixed(3)} m</span>
              </div>
            </>
          )}

          <div className={styles.wsInspectorSection}>
            <span>Section</span>
            {onManageSections && (
              <button
                type="button"
                onClick={onManageSections}
                style={{ background: 'transparent', border: 'none', color: 'var(--ws-accent-hi)', fontSize: 10, cursor: 'pointer', textTransform: 'none', letterSpacing: 0 }}
              >
                Manage →
              </button>
            )}
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>b (mm)</span>
            <input
              type="number"
              step="25"
              min="50"
              value={draftWidthMm}
              onChange={(e) => setDraftWidthMm(e.target.value)}
              onBlur={() => commitDim('width', draftWidthMm)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              className={styles.wsInspectorInput}
            />
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>h (mm)</span>
            <input
              type="number"
              step="25"
              min="50"
              value={draftDepthMm}
              onChange={(e) => setDraftDepthMm(e.target.value)}
              onBlur={() => commitDim('depth', draftDepthMm)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              className={styles.wsInspectorInput}
            />
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Material</span>
            <select
              value={selectedElement.properties?.material || 'C30'}
              onChange={(e) => onPropertyChange?.(selectedElement.id, 'material', e.target.value)}
              className={styles.wsInspectorInput}
            >
              <option value="C25">C25/30 Concrete</option>
              <option value="C30">C30/37 Concrete</option>
              <option value="C35">C35/45 Concrete</option>
              <option value="C40">C40/50 Concrete</option>
              <option value="S275">S275 Steel</option>
              <option value="S355">S355 Steel</option>
            </select>
          </div>
          {(/^(S\d{3}|steel)/i.test(selectedElement.properties?.material || '') || selectedElement.properties?.section) && (
            <div className={styles.wsInspectorRow}>
              <span className={styles.wsInspectorLabel}>Profile</span>
              <select
                value={selectedElement.properties?.section || 'UB 254x146x37'}
                onChange={(e) => {
                  const secName = e.target.value;
                  onPropertyChange?.(selectedElement.id, 'section', secName);
                  const sec = SECTIONS[secName];
                  if (sec) {
                    const w = (sec.bf || sec.b || sec.od || 150) / 1000;
                    const d = (sec.d || sec.od || sec.b || 200) / 1000;
                    onPropertyChange?.(selectedElement.id, 'width', +w.toFixed(3));
                    onPropertyChange?.(selectedElement.id, 'depth', +d.toFixed(3));
                  }
                }}
                className={styles.wsInspectorInput}
              >
                {Object.keys(SECTIONS).map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
          )}

          {selectedElement.type === 'column' && (
            <>
              <div className={styles.wsInspectorSection}>Reinforcement</div>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>Bars</span>
                <input
                  type="text"
                  defaultValue={selectedElement.properties?.bars || '4T16'}
                  onBlur={(e) => onPropertyChange?.(selectedElement.id, 'bars', e.target.value)}
                  className={styles.wsInspectorInput}
                />
              </div>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>Links</span>
                <input
                  type="text"
                  defaultValue={selectedElement.properties?.links || 'T8@200'}
                  onBlur={(e) => onPropertyChange?.(selectedElement.id, 'links', e.target.value)}
                  className={styles.wsInspectorInput}
                />
              </div>
            </>
          )}

          {selectedElement.type === 'beam' && (
            <>
              <div className={styles.wsInspectorSection}>Loads on Member</div>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>UDL DL (kN/m)</span>
                <input
                  type="number"
                  step="0.5"
                  defaultValue={selectedElement.properties?.udlDead ?? 12.0}
                  onBlur={(e) => onPropertyChange?.(selectedElement.id, 'udlDead', parseFloat(e.target.value) || 0)}
                  className={styles.wsInspectorInput}
                />
              </div>
              <div className={styles.wsInspectorRow}>
                <span className={styles.wsInspectorLabel}>UDL LL (kN/m)</span>
                <input
                  type="number"
                  step="0.5"
                  defaultValue={selectedElement.properties?.udlLive ?? 5.0}
                  onBlur={(e) => onPropertyChange?.(selectedElement.id, 'udlLive', parseFloat(e.target.value) || 0)}
                  className={styles.wsInspectorInput}
                />
              </div>
            </>
          )}

          <div className={styles.wsInspectorSection}>
            <span>Analysis Results</span>
            {isStale && (
              <span className={styles.wsBadgeStale} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <AlertTriangle size={10} /> stale
              </span>
            )}
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>N (kN)</span>
            <span className={styles.wsInspectorValue}>{selectedElement.analysisResults?.N?.toFixed?.(1) ?? '—'}</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Vmax (kN)</span>
            <span className={styles.wsInspectorValue}>{selectedElement.analysisResults?.V?.toFixed?.(1) ?? selectedElement.analysisResults?.Vmax?.toFixed?.(1) ?? '—'}</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Mmax (kNm)</span>
            <span className={styles.wsInspectorValue}>{selectedElement.analysisResults?.M?.toFixed?.(1) ?? selectedElement.analysisResults?.Mmax?.toFixed?.(1) ?? '—'}</span>
          </div>
          <div className={styles.wsInspectorRow}>
            <span className={styles.wsInspectorLabel}>Util</span>
            <span
              className={styles.wsInspectorValue}
              style={{
                color: typeof selectedElement.analysisResults?.utilization === 'number'
                  ? (selectedElement.analysisResults.utilization > 1 ? 'var(--ws-danger)' : 'var(--ws-ok)')
                  : 'var(--ws-text-muted)',
              }}
            >
              {typeof selectedElement.analysisResults?.utilization === 'number'
                ? `${(selectedElement.analysisResults.utilization * 100).toFixed(0)}%`
                : '—'}
            </span>
          </div>

          <div className={styles.wsActionRow}>
            <button
              type="button"
              className={styles.wsActionBtn}
              onClick={() => {
                commitDim('width', draftWidthMm);
                commitDim('depth', draftDepthMm);
              }}
            >
              <Check size={13} /> Apply
            </button>
            {(selectedElement.type === 'beam' || selectedElement.type === 'column') && onOpenDesigner && (
              <button
                type="button"
                className={styles.wsActionBtn}
                onClick={() => onOpenDesigner(selectedElement)}
              >
                <ExternalLink size={13} /> Design
              </button>
            )}
            <button
              type="button"
              className={`${styles.wsActionBtn} ${styles.secondary}`}
              onClick={() => onCopyElement?.(selectedElement.id)}
            >
              <Copy size={13} /> Duplicate
            </button>
            <button
              type="button"
              className={`${styles.wsActionBtn} ${styles.danger}`}
              onClick={() => onDeleteElement?.(selectedElement.id)}
            >
              <Trash2 size={13} /> Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

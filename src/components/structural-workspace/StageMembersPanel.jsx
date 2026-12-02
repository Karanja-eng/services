/**
 * Fundi Studio — Stage: Members Schedule Table
 */
import React, { useMemo, useState } from 'react';
import { ExternalLink, Layers } from 'lucide-react';
import styles from './StructuralWorkspace.module.css';

const TYPE_FILTERS = ['all', 'column', 'beam', 'slab', 'wall'];

export default function StageMembersPanel({
  members = [],
  selectedId,
  onSelectMember,
  onOpenDesigner,
}) {
  const [typeFilter, setTypeFilter] = useState('all');
  const [storyFilter, setStoryFilter] = useState('all');
  const [sortBy, setSortBy] = useState('story');
  const [sortAsc, setSortAsc] = useState(true);

  const stories = useMemo(
    () => ['all', ...new Set(members.map((m) => m.layer || '—'))],
    [members]
  );

  const rows = useMemo(() => {
    const filtered = members.filter((m) => {
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (storyFilter !== 'all' && (m.layer || '—') !== storyFilter) return false;
      return true;
    });
    return filtered.slice().sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortBy === 'id') return String(a.id).localeCompare(String(b.id)) * dir;
      if (sortBy === 'type') return String(a.type).localeCompare(String(b.type)) * dir;
      if (sortBy === 'util') {
        return ((a.analysisResults?.utilization ?? -1) - (b.analysisResults?.utilization ?? -1)) * dir;
      }
      return String(a.layer || '').localeCompare(String(b.layer || '')) * dir;
    });
  }, [members, typeFilter, storyFilter, sortBy, sortAsc]);

  const toggleSort = (col) => {
    if (sortBy === col) setSortAsc((v) => !v);
    else {
      setSortBy(col);
      setSortAsc(true);
    }
  };

  return (
    <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {TYPE_FILTERS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTypeFilter(t)}
            className={`${styles.wsStripBtn} ${typeFilter === t ? styles.active : ''}`}
          >
            {t === 'all' ? 'All' : `${t.charAt(0).toUpperCase()}${t.slice(1)}s`}
          </button>
        ))}
        <select
          value={storyFilter}
          onChange={(e) => setStoryFilter(e.target.value)}
          className={styles.wsStripSelect}
        >
          {stories.map((s) => (
            <option key={s} value={s}>{s === 'all' ? 'All Stories' : s}</option>
          ))}
        </select>
        <span style={{ marginLeft: 'auto', fontFamily: 'var(--ws-mono)', fontSize: 11, color: 'var(--ws-text-muted)' }}>
          {rows.length} / {members.length} members
        </span>
      </div>

      <div style={{ overflowX: 'auto', maxHeight: 200, border: '1px solid var(--ws-border)', borderRadius: 6 }}>
        <table className={styles.wsMemberTable}>
          <thead>
            <tr>
              <th onClick={() => toggleSort('id')}>ID</th>
              <th onClick={() => toggleSort('story')}>Story</th>
              <th onClick={() => toggleSort('type')}>Type</th>
              <th>Section</th>
              <th>Material</th>
              <th>N (kN)</th>
              <th>M (kNm)</th>
              <th onClick={() => toggleSort('util')}>Util</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const ar = m.analysisResults || {};
              const util = typeof ar.utilization === 'number' ? ar.utilization : null;
              const status = util === null ? 'Modelled' : util > 1 ? 'FAIL' : 'OK';
              const statusColor = util === null ? 'var(--ws-text-muted)' : util > 1 ? 'var(--ws-danger)' : 'var(--ws-ok)';
              const secLabel = m.properties?.section
                || `${Math.round((m.properties?.width ?? 0.3) * 1000)}×${Math.round((m.properties?.depth ?? 0.3) * 1000)}`;
              return (
                <tr
                  key={m.id}
                  className={selectedId === m.id ? styles.selected : ''}
                  onClick={() => onSelectMember?.(m.id)}
                  style={{ cursor: 'pointer' }}
                >
                  <td>{m.id}</td>
                  <td>{m.layer || '—'}</td>
                  <td>{m.type}</td>
                  <td>{secLabel}</td>
                  <td>{m.properties?.material || 'C30'}</td>
                  <td>{ar.N?.toFixed?.(1) ?? '—'}</td>
                  <td>{ar.M?.toFixed?.(1) ?? ar.Mmax?.toFixed?.(1) ?? '—'}</td>
                  <td style={{ color: statusColor }}>{util !== null ? `${(util * 100).toFixed(0)}%` : '—'}</td>
                  <td style={{ color: statusColor }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {status}
                      {(m.type === 'beam' || m.type === 'column') && onOpenDesigner && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDesigner(m);
                          }}
                          className={styles.wsStripBtn}
                          style={{ height: 20, padding: '0 4px', color: 'var(--ws-accent-hi)' }}
                          title="Open Designer"
                        >
                          <ExternalLink size={11} />
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} style={{ textAlign: 'center', color: 'var(--ws-text-muted)', padding: 16 }}>
                  <Layers size={14} style={{ display: 'inline', marginRight: 6 }} />
                  No members match current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

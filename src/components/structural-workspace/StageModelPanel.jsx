/**
 * Fundi Studio — Stage: Model Panel
 * 2x2 Element Palette, Inline Stories Editor, X/Y Grid Spacing Editor
 */
import React, { useState } from 'react';
import { Columns, Box, Square, Layers, Plus, Trash2, Grid3x3 } from 'lucide-react';
import { StructuralGrid } from '../ReinforcedConcrete/FramedandTall/StructuralClasses';
import styles from './StructuralWorkspace.module.css';

const PALETTE = [
  { id: 'column', label: 'Column', icon: Columns, color: 'var(--ws-orange)' },
  { id: 'beam', label: 'Beam', icon: Box, color: 'var(--ws-accent)' },
  { id: 'slab', label: 'Slab', icon: Square, color: 'var(--ws-purple)' },
  { id: 'wall', label: 'Wall', icon: Layers, color: 'var(--ws-text-muted)' },
];

export default function StageModelPanel({
  stories = [],
  activeStory,
  onSelectStory,
  onStoriesChange,
  grid,
  onGridUpdate,
  placementMode,
  onSelectElementType,
  onOpenTemplates,
}) {
  const [xSpacingStr, setXSpacingStr] = useState(() => {
    const sp = grid?.spacing || 5;
    const count = Math.max(2, (grid?.xLines?.length || 4) - 1);
    return Array(count).fill(sp).join(', ');
  });
  const [ySpacingStr, setYSpacingStr] = useState(() => {
    const sp = grid?.spacing || 5;
    const count = Math.max(2, (grid?.yLines?.length || 4) - 1);
    return Array(count).fill(sp).join(', ');
  });

  const applyGridArrays = () => {
    const parseArr = (str) =>
      str.split(',').map((s) => Math.max(0.5, parseFloat(s.trim()) || 5));
    const xs = parseArr(xSpacingStr);
    const ys = parseArr(ySpacingStr);
    const avgSp = xs[0] || 5;
    const next = new StructuralGrid(avgSp);
    const totalX = xs.reduce((a, b) => a + b, 0);
    const totalY = ys.reduce((a, b) => a + b, 0);
    next.generateDefaultGrid(totalX, totalY);
    onGridUpdate?.(next);
  };

  const addStory = () => {
    const last = stories[stories.length - 1];
    const elev = last ? +(Number(last.elevation) + Number(last.height || 3.5)).toFixed(3) : 0;
    const name = `Level ${stories.length + 1}`;
    onStoriesChange?.([...stories, { name, elevation: elev, height: 3.5 }]);
    onSelectStory?.(name);
  };

  const updateStoryHeight = (idx, h) => {
    const nextH = Math.max(1.5, Number(h) || 3.5);
    const updated = stories.map((s, i) => (i === idx ? { ...s, height: nextH } : { ...s }));
    for (let i = 1; i < updated.length; i += 1) {
      updated[i].elevation = +(Number(updated[i - 1].elevation) + Number(updated[i - 1].height)).toFixed(3);
    }
    onStoriesChange?.(updated);
  };

  const deleteStory = (idx) => {
    if (stories.length <= 1) return;
    const updated = stories.filter((_, i) => i !== idx);
    for (let i = 1; i < updated.length; i += 1) {
      updated[i].elevation = +(Number(updated[i - 1].elevation) + Number(updated[i - 1].height)).toFixed(3);
    }
    onStoriesChange?.(updated);
    if (!updated.some((s) => s.name === activeStory)) {
      onSelectStory?.(updated[0].name);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, padding: 12 }}>
      {/* 2x2 Element Palette */}
      <div className={styles.wsResultsCard} style={{ margin: 0 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ws-text-dim)', marginBottom: 8 }}>
          Place Structural Element {placementMode?.isPlacing ? `(${placementMode.state})` : ''}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {PALETTE.map(({ id, label, icon: Icon, color }) => {
            const active = placementMode?.elementType === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectElementType?.(active ? 'select' : id)}
                className={`${styles.wsActionBtn} ${active ? '' : styles.secondary}`}
                style={{ justifyContent: 'flex-start', padding: '7px 10px' }}
              >
                <Icon size={14} color={active ? '#fff' : color} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        {onOpenTemplates && (
          <button
            type="button"
            onClick={onOpenTemplates}
            className={`${styles.wsActionBtn} ${styles.secondary}`}
            style={{ width: '100%', marginTop: 8 }}
          >
            <Grid3x3 size={13} /> Frame Wizard / Templates
          </button>
        )}
      </div>

      {/* Stories Inline List */}
      <div className={styles.wsResultsCard} style={{ margin: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ws-text-dim)' }}>
            Stories ({stories.length})
          </span>
          <button type="button" onClick={addStory} className={styles.wsStripBtn} style={{ color: 'var(--ws-accent-hi)' }}>
            <Plus size={12} /> Add
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 110, overflowY: 'auto' }}>
          {stories.map((s, idx) => (
            <div key={s.name} style={{ display: 'grid', gridTemplateColumns: '1fr 64px 56px 22px', gap: 4, alignItems: 'center', fontSize: 11 }}>
              <button
                type="button"
                onClick={() => onSelectStory?.(s.name)}
                style={{
                  textAlign: 'left',
                  background: activeStory === s.name ? 'var(--ws-accent-dim)' : 'transparent',
                  border: 'none',
                  color: 'var(--ws-text)',
                  padding: '2px 6px',
                  borderRadius: 3,
                  cursor: 'pointer',
                  fontSize: 11,
                }}
              >
                {s.name}
              </button>
              <span style={{ fontFamily: 'var(--ws-mono)', color: 'var(--ws-text-muted)', fontSize: 10 }}>
                z={Number(s.elevation || 0).toFixed(1)}m
              </span>
              <input
                type="number"
                step="0.1"
                min="1.5"
                value={s.height ?? 3.5}
                onChange={(e) => updateStoryHeight(idx, e.target.value)}
                className={styles.wsInspectorInput}
                title="Story height (m)"
              />
              <button
                type="button"
                onClick={() => deleteStory(idx)}
                disabled={stories.length <= 1}
                style={{ background: 'transparent', border: 'none', color: 'var(--ws-text-muted)', cursor: 'pointer', padding: 2 }}
                title="Delete story"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Grid Editor */}
      <div className={styles.wsResultsCard} style={{ margin: 0 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ws-text-dim)', marginBottom: 8 }}>
          Grid Spacing (m)
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 6, alignItems: 'center' }}>
            <span className={styles.wsInspectorLabel}>X Bays</span>
            <input
              type="text"
              value={xSpacingStr}
              onChange={(e) => setXSpacingStr(e.target.value)}
              className={styles.wsInspectorInput}
              placeholder="5, 5, 5"
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 6, alignItems: 'center' }}>
            <span className={styles.wsInspectorLabel}>Y Bays</span>
            <input
              type="text"
              value={ySpacingStr}
              onChange={(e) => setYSpacingStr(e.target.value)}
              className={styles.wsInspectorInput}
              placeholder="5, 5, 5"
            />
          </div>
          <button type="button" onClick={applyGridArrays} className={`${styles.wsActionBtn} ${styles.secondary}`}>
            Apply Grid
          </button>
        </div>
      </div>
    </div>
  );
}

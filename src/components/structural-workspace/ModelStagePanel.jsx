/**
 * Fundi Studio — Model Stage Panel (Build the Structure)
 * Provides drawing tool selection, storey/elevation setup, grid configuration, and units.
 */
import React, { useState } from 'react';
import { Grid3x3, Plus, RotateCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { StructuralGrid } from '../ReinforcedConcrete/FramedandTall/StructuralClasses';

export default function ModelStagePanel({
  elements,
  stories = [],
  activeLayer,
  onLayerChange,
  onStoriesChange,
  units = 'm',
  onUnitsChange,
  grid,
  onGridUpdate,
  onGenerateTemplate,
  onReset,
  tool,
  onToolChange,
}) {
  const [showSetup, setShowSetup] = useState(false);
  const [gridSpacing, setGridSpacing] = useState(grid?.spacing || 5);
  const [gridCols, setGridCols] = useState(Math.max(2, (grid?.xLines?.length || 6) - 1));
  const [gridRows, setGridRows] = useState(Math.max(2, (grid?.yLines?.length || 6) - 1));

  const tools = [
    { id: 'select', label: 'Select' },
    { id: 'column', label: 'Column' },
    { id: 'beam', label: 'Beam' },
    { id: 'slab', label: 'Slab' },
    { id: 'wall', label: 'Wall' },
  ];

  const applyGridConfig = () => {
    const sp = Math.max(0.5, Number(gridSpacing) || 5);
    const next = new StructuralGrid(sp);
    next.generateDefaultGrid(sp * Math.max(1, Number(gridCols) || 4), sp * Math.max(1, Number(gridRows) || 4));
    onGridUpdate && onGridUpdate(next);
  };

  const addStorey = () => {
    if (!onStoriesChange) return;
    const last = stories[stories.length - 1];
    const nextElev = last ? +(Number(last.elevation) + Number(last.height || 3.5)).toFixed(3) : 0;
    const nextName = `Floor ${stories.length + 1}`;
    onStoriesChange([...stories, { name: nextName, elevation: nextElev, height: 3.5 }]);
    onLayerChange(nextName);
  };

  const updateStoreyHeight = (idx, h) => {
    if (!onStoriesChange) return;
    const nextH = Math.max(1, Number(h) || 3.5);
    const updated = stories.map((s, i) => (i === idx ? { ...s, height: nextH } : { ...s }));
    for (let i = 1; i < updated.length; i += 1) {
      updated[i].elevation = +(updated[i - 1].elevation + updated[i - 1].height).toFixed(3);
    }
    onStoriesChange(updated);
  };

  const removeLastStorey = () => {
    if (!onStoriesChange || stories.length <= 1) return;
    const next = stories.slice(0, -1);
    onStoriesChange(next);
    if (!next.some((s) => s.name === activeLayer)) {
      onLayerChange(next[next.length - 1].name);
    }
  };

  return (
    <div className="flex flex-col select-none">
      {/* Model stage quick-tools bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-gray-200 bg-white px-3 py-1.5 dark:border-[#1E305C] dark:bg-[#0B132B]">
        {/* Draw tools */}
        <div className="flex items-center gap-1 rounded bg-gray-100 dark:bg-[#111C38] p-0.5">
          {tools.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onToolChange(t.id)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                tool === t.id
                  ? 'bg-blue-600 text-white font-semibold shadow-sm'
                  : 'text-gray-600 hover:bg-gray-200 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Active storey */}
        <div className="flex items-center gap-1.5 ml-2">
          <span className="text-[11px] text-gray-500 font-medium">Active storey:</span>
          <select
            value={activeLayer}
            onChange={(e) => onLayerChange(e.target.value)}
            className="h-7 rounded border border-gray-300 px-1.5 text-xs dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
          >
            {stories.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} ({Number(s.elevation || 0).toFixed(1)}m)
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setShowSetup((v) => !v)}
          className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs border font-medium ${
            showSetup
              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
              : 'border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-[#1E305C] dark:text-slate-300'
          }`}
        >
          <SlidersHorizontal size={12} /> Building Setup
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onGenerateTemplate}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs bg-blue-600 text-white font-semibold hover:bg-blue-700"
          >
            <Grid3x3 size={12} /> Generate Frame
          </button>
          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs text-red-600 border border-red-200 hover:bg-red-50 font-medium"
          >
            <RotateCw size={12} /> Reset
          </button>
        </div>
      </div>

      {/* Building Setup Drawer: Units, Grid, Storeys */}
      {showSetup && (
        <div className="flex flex-wrap items-start gap-4 border-b border-gray-200 bg-gray-50 px-3 py-2.5 text-xs dark:border-[#1E305C] dark:bg-[#111C38]/60">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-gray-700 dark:text-slate-300">Units:</span>
            <select
              value={units}
              onChange={(e) => onUnitsChange && onUnitsChange(e.target.value)}
              className="h-7 rounded border border-gray-300 px-1.5 text-xs dark:border-[#1E305C] dark:bg-[#0B132B] dark:text-white"
            >
              <option value="m">Metres (m)</option>
              <option value="mm">Millimetres (mm)</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-gray-700 dark:text-slate-300">Grid:</span>
            <label className="text-[11px] text-gray-500">Spacing (m)</label>
            <input type="number" step="0.5" min="1" value={gridSpacing} onChange={(e) => setGridSpacing(e.target.value)} className="w-14 h-7 rounded border border-gray-300 px-1.5 font-mono dark:border-[#1E305C] dark:bg-[#0B132B] dark:text-white" />
            <label className="text-[11px] text-gray-500">X-Bays</label>
            <input type="number" min="1" max="20" value={gridCols} onChange={(e) => setGridCols(e.target.value)} className="w-12 h-7 rounded border border-gray-300 px-1.5 font-mono dark:border-[#1E305C] dark:bg-[#0B132B] dark:text-white" />
            <label className="text-[11px] text-gray-500">Y-Bays</label>
            <input type="number" min="1" max="20" value={gridRows} onChange={(e) => setGridRows(e.target.value)} className="w-12 h-7 rounded border border-gray-300 px-1.5 font-mono dark:border-[#1E305C] dark:bg-[#0B132B] dark:text-white" />
            <button type="button" onClick={applyGridConfig} className="h-7 px-2.5 rounded bg-blue-600 text-white font-semibold hover:bg-blue-700">Apply Grid</button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-700 dark:text-slate-300">Storeys ({stories.length}):</span>
            {stories.map((s, idx) => (
              <div key={s.name} className="flex items-center gap-1 rounded border border-gray-200 bg-white px-1.5 py-0.5 dark:border-[#1E305C] dark:bg-[#0B132B]">
                <span className="text-[11px] font-medium">{s.name}</span>
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  title="Storey height (m)"
                  value={s.height}
                  onChange={(e) => updateStoreyHeight(idx, e.target.value)}
                  className="w-12 h-5 rounded border border-gray-200 px-1 text-[11px] font-mono dark:border-[#1E305C] dark:bg-[#111C38]"
                />
                <span className="text-[10px] text-gray-400">m</span>
              </div>
            ))}
            <button type="button" onClick={addStorey} className="inline-flex items-center gap-0.5 h-7 px-2 rounded border border-blue-600 text-blue-600 hover:bg-blue-50 font-medium">
              <Plus size={12} /> Add Storey
            </button>
            {stories.length > 1 && (
              <button type="button" onClick={removeLastStorey} className="inline-flex items-center gap-0.5 h-7 px-2 rounded border border-red-200 text-red-600 hover:bg-red-50 font-medium" title="Remove top storey">
                <Trash2 size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Summary bar */}
      <div className="flex items-center gap-4 px-3 py-1.5 bg-gray-50 border-b border-gray-200 text-[11px] text-gray-600 dark:border-[#1E305C] dark:bg-[#0B132B] dark:text-slate-400 font-mono">
        <span>Elements: <strong className="text-gray-900 dark:text-white">{elements.length}</strong></span>
        <span>Columns: <strong className="text-gray-900 dark:text-white">{elements.filter(e => e.type === 'column').length}</strong></span>
        <span>Beams: <strong className="text-gray-900 dark:text-white">{elements.filter(e => e.type === 'beam').length}</strong></span>
        <span>Slabs: <strong className="text-gray-900 dark:text-white">{elements.filter(e => e.type === 'slab').length}</strong></span>
        <span className="ml-auto text-gray-400">{activeLayer} · {units} · Snap active</span>
      </div>
    </div>
  );
}

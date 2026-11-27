/**
 * Fundi Studio — Model Stage Panel (Build the Structure)
 * Delegates drawing / element interaction to InteractiveStructureBuilder internals
 * while the workspace manages tabs and context. <= 100 lines.
 */
import React from 'react';
import { Box, Grid3x3, Plus, RotateCw } from 'lucide-react';

export default function ModelStagePanel({
  elements,
  activeLayer,
  onLayerChange,
  onGenerateTemplate,
  onReset,
  tool,
  onToolChange,
}) {
  const layers = ['Floor 1', 'Floor 2', 'Floor 3', 'Floor 4', 'Floor 5', 'Floor 6'];

  const tools = [
    { id: 'select', label: 'Select' },
    { id: 'column', label: 'Column' },
    { id: 'beam', label: 'Beam' },
    { id: 'slab', label: 'Slab' },
    { id: 'wall', label: 'Wall' },
  ];

  return (
    <div className="flex h-full flex-col select-none">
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
                  ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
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
            className="h-7 rounded border border-gray-300 px-1.5 text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
          >
            {layers.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onGenerateTemplate}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs bg-amber-500 text-slate-950 font-semibold hover:bg-amber-600 font-semibold"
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

      {/* Summary bar */}
      <div className="flex items-center gap-4 px-3 py-1.5 bg-gray-50 border-b border-gray-200 text-[11px] text-gray-600 dark:border-[#1E305C] dark:bg-[#0B132B] dark:text-slate-400 font-mono">
        <span>Elements: <strong className="text-gray-900 dark:text-white">{elements.length}</strong></span>
        <span>Columns: <strong className="text-gray-900 dark:text-white">{elements.filter(e => e.type === 'column').length}</strong></span>
        <span>Beams: <strong className="text-gray-900 dark:text-white">{elements.filter(e => e.type === 'beam').length}</strong></span>
        <span>Slabs: <strong className="text-gray-900 dark:text-white">{elements.filter(e => e.type === 'slab').length}</strong></span>
        <span className="ml-auto text-gray-400">{activeLayer} · Use 2D view to draw</span>
      </div>
    </div>
  );
}

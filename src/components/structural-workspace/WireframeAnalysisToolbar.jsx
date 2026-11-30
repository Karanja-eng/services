/**
 * Fundi Studio — Dedicated Wireframe Analysis Toolbar
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { Activity, AlertTriangle, Sliders, ChevronDown } from 'lucide-react';
import { ANALYSIS_RESULT_MODES, DEFAULT_LOAD_COMBINATIONS } from './types';

export default function WireframeAnalysisToolbar({
  resultMode,
  onResultModeChange,
  activeCombination,
  onCombinationChange,
  scale,
  onScaleChange,
  isStale = false,
  hasResults = false,
}) {
  const modes = [
    { id: ANALYSIS_RESULT_MODES.MOMENT, label: 'Bending Moment (Mz)' },
    { id: ANALYSIS_RESULT_MODES.SHEAR, label: 'Shear Force (Vy)' },
    { id: ANALYSIS_RESULT_MODES.AXIAL, label: 'Axial Force (N)' },
    { id: ANALYSIS_RESULT_MODES.DEFORMED, label: 'Deformed Shape' },
    { id: ANALYSIS_RESULT_MODES.REACTIONS, label: 'Reactions' },
    { id: ANALYSIS_RESULT_MODES.UNDEFORMED, label: 'Analytical Frame' },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between border-b border-gray-200 bg-white px-3 py-1.5 text-xs dark:border-[#1E305C] dark:bg-[#0B132B] gap-2 select-none">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 font-medium text-gray-700 dark:text-slate-300">
          <Activity size={14} className="text-blue-600 dark:text-blue-400" />
          <span>Results:</span>
        </div>

        <select
          value={resultMode}
          onChange={(e) => onResultModeChange(e.target.value)}
          className="rounded border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-900 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-slate-100"
        >
          {modes.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>

        <select
          value={activeCombination}
          onChange={(e) => onCombinationChange(e.target.value)}
          className="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-slate-100"
        >
          {DEFAULT_LOAD_COMBINATIONS.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>

        {isStale && (
          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 font-semibold text-[11px]">
            <AlertTriangle size={12} /> Results Stale
          </div>
        )}

        {!hasResults && (
          <span className="text-gray-400 italic">No analysis run loaded</span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[11px] text-gray-500 font-mono">Diag Scale:</span>
        <input
          type="range"
          min="5"
          max="50"
          value={scale}
          onChange={(e) => onScaleChange(Number(e.target.value))}
          className="w-20 accent-blue-600 h-1.5 cursor-pointer"
          title="Visualization scale factor"
        />
        <span className="font-mono text-[11px] text-gray-700 dark:text-slate-300 w-6 text-right">{scale}x</span>
      </div>
    </div>
  );
}

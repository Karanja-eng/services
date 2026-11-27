/**
 * Fundi Studio — Contextual Properties Panel
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { X, ExternalLink, Settings, ShieldCheck, Ruler, Layers } from 'lucide-react';
import { action, control, status } from '../shared/ui/tokens';

export default function ContextualPropertiesPanel({
  selectedElement,
  onClose,
  onPropertyChange,
  onOpenDesigner,
}) {
  if (!selectedElement) {
    return (
      <aside className="w-72 shrink-0 border-l border-gray-200 bg-white p-4 dark:border-[#1E305C] dark:bg-[#0B132B] select-none text-center text-xs text-gray-500">
        <div className="py-12">
          <Settings size={28} className="mx-auto mb-2 opacity-30" />
          <p className="font-medium text-gray-700 dark:text-slate-300">No Member Selected</p>
          <p className="mt-1 text-[11px]">Select a column, beam or slab in the viewport or tree to inspect its structural properties.</p>
        </div>
      </aside>
    );
  }

  const { id, type, properties = {}, analysisResults } = selectedElement;
  const isBeamOrColumn = type === 'beam' || type === 'column';

  return (
    <aside className="w-72 shrink-0 border-l border-gray-200 bg-white flex flex-col text-xs dark:border-[#1E305C] dark:bg-[#0B132B] select-none overflow-y-auto">
      <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2.5 bg-gray-50 dark:border-[#1E305C] dark:bg-[#111C38]/50">
        <div className="flex items-center gap-1.5 font-bold uppercase tracking-wide text-gray-900 dark:text-white">
          <Layers size={13} className="text-amber-500" />
          <span>{type} {id}</span>
        </div>
        <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={14} /></button>
      </div>

      <div className="p-3 space-y-3 flex-1">
        <div>
          <label className="block text-[11px] font-semibold text-gray-600 dark:text-slate-400 mb-1">Section Dimensions</label>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="text-[10px] text-gray-400">Width (m)</span>
              <input
                type="number"
                step="0.05"
                value={properties.width ?? 0.3}
                onChange={(e) => onPropertyChange(id, 'width', parseFloat(e.target.value) || 0)}
                className="w-full h-8 px-2 rounded border border-gray-300 text-xs font-mono dark:border-[#1E305C] dark:bg-[#111C38]"
              />
            </div>
            <div>
              <span className="text-[10px] text-gray-400">Depth (m)</span>
              <input
                type="number"
                step="0.05"
                value={properties.depth ?? 0.3}
                onChange={(e) => onPropertyChange(id, 'depth', parseFloat(e.target.value) || 0)}
                className="w-full h-8 px-2 rounded border border-gray-300 text-xs font-mono dark:border-[#1E305C] dark:bg-[#111C38]"
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-gray-600 dark:text-slate-400 mb-1">Material Grade</label>
          <select
            value={properties.material || 'C30'}
            onChange={(e) => onPropertyChange(id, 'material', e.target.value)}
            className="w-full h-8 px-2 rounded border border-gray-300 text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
          >
            <option value="C25">C25/30 Concrete</option>
            <option value="C30">C30/37 Concrete</option>
            <option value="C35">C35/45 Concrete</option>
            <option value="C40">C40/50 Concrete</option>
          </select>
        </div>

        {analysisResults && (
          <div className="rounded border border-blue-100 bg-amber-500/10/60 p-2.5 dark:border-[#1E305C] dark:bg-[#111C38]/40">
            <span className="font-semibold text-blue-900 dark:text-blue-300 text-[11px] uppercase tracking-wider block mb-1.5">Governing Actions</span>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono">
              <div>N: <strong className="text-gray-900 dark:text-white">{analysisResults.N?.toFixed(1) ?? '—'} kN</strong></div>
              <div>M: <strong className="text-gray-900 dark:text-white">{analysisResults.M?.toFixed(1) ?? '—'} kNm</strong></div>
              <div>V: <strong className="text-gray-900 dark:text-white">{analysisResults.V?.toFixed(1) ?? '—'} kN</strong></div>
              <div>Util: <strong className={analysisResults.utilization > 1 ? 'text-red-600' : 'text-emerald-600'}>{((analysisResults.utilization || 0) * 100).toFixed(0)}%</strong></div>
            </div>
          </div>
        )}

        {isBeamOrColumn && (
          <button
            type="button"
            onClick={() => onOpenDesigner(selectedElement)}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded bg-amber-500 text-slate-950 font-semibold font-semibold text-xs hover:bg-amber-600 shadow-sm transition-colors mt-2"
          >
            <ExternalLink size={13} />
            <span>Open {type === 'column' ? 'Column' : 'Beam'} Designer</span>
          </button>
        )}
      </div>
    </aside>
  );
}

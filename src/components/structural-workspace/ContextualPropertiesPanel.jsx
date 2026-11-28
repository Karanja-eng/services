/**
 * Fundi Studio — Contextual Properties Panel
 * Edits canonical structural member dimensions, material, storey, copy & delete.
 */
import React from 'react';
import { X, ExternalLink, Settings, Layers, Copy, Trash2 } from 'lucide-react';
import { SECTIONS } from './steelAdapter';

export default function ContextualPropertiesPanel({
  selectedElement,
  stories = [],
  onClose,
  onPropertyChange,
  onDeleteElement,
  onCopyElement,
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

  const { id, type, layer, properties = {}, analysisResults } = selectedElement;
  const isBeamOrColumn = type === 'beam' || type === 'column';
  const isSlab = type === 'slab';

  return (
    <aside className="w-72 shrink-0 border-l border-gray-200 bg-white flex flex-col text-xs dark:border-[#1E305C] dark:bg-[#0B132B] select-none overflow-y-auto">
      <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2.5 bg-gray-50 dark:border-[#1E305C] dark:bg-[#111C38]/50">
        <div className="flex items-center gap-1.5 font-bold uppercase tracking-wide text-gray-900 dark:text-white">
          <Layers size={13} className="text-blue-600 dark:text-blue-400" />
          <span>{type} {id}</span>
        </div>
        <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700 dark:hover:text-white" aria-label="Close properties">
          <X size={14} />
        </button>
      </div>

      <div className="p-3 space-y-3 flex-1">
        {stories.length > 0 && (
          <div>
            <label className="block text-[11px] font-semibold text-gray-600 dark:text-slate-400 mb-1">Storey / Level</label>
            <select
              value={layer || stories[0]?.name || 'Floor 1'}
              onChange={(e) => onPropertyChange(id, 'layer', e.target.value)}
              className="w-full h-8 px-2 rounded border border-gray-300 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
            >
              {stories.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name} ({Number(s.elevation || 0).toFixed(1)}m)
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-[11px] font-semibold text-gray-600 dark:text-slate-400 mb-1">Section Dimensions</label>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <span className="text-[10px] text-gray-500 dark:text-slate-400">Width (m)</span>
              <input
                type="number"
                step="0.05"
                min="0.05"
                value={properties.width ?? 0.3}
                onChange={(e) => onPropertyChange(id, 'width', parseFloat(e.target.value) || 0.1)}
                className="w-full h-8 px-2 rounded border border-gray-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
              />
            </div>
            <div>
              <span className="text-[10px] text-gray-500 dark:text-slate-400">Depth (m)</span>
              <input
                type="number"
                step="0.05"
                min="0.05"
                value={properties.depth ?? 0.3}
                onChange={(e) => onPropertyChange(id, 'depth', parseFloat(e.target.value) || 0.1)}
                className="w-full h-8 px-2 rounded border border-gray-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
              />
            </div>
            {type === 'column' && (
              <div className="col-span-2">
                <span className="text-[10px] text-gray-500 dark:text-slate-400">Column Height (m)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  value={properties.height ?? 3.5}
                  onChange={(e) => onPropertyChange(id, 'height', parseFloat(e.target.value) || 3.5)}
                  className="w-full h-8 px-2 rounded border border-gray-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
                />
              </div>
            )}
            {isSlab && (
              <div className="col-span-2">
                <span className="text-[10px] text-gray-500 dark:text-slate-400">Slab Thickness (m)</span>
                <input
                  type="number"
                  step="0.025"
                  min="0.08"
                  value={properties.thickness ?? 0.2}
                  onChange={(e) => onPropertyChange(id, 'thickness', parseFloat(e.target.value) || 0.2)}
                  className="w-full h-8 px-2 rounded border border-gray-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
                />
              </div>
            )}
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-gray-600 dark:text-slate-400 mb-1">Material Grade</label>
          <select
            value={properties.material || 'C30'}
            onChange={(e) => onPropertyChange(id, 'material', e.target.value)}
            className="w-full h-8 px-2 rounded border border-gray-300 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
          >
            <optgroup label="Reinforced Concrete">
              <option value="C25">C25/30 Concrete</option>
              <option value="C30">C30/37 Concrete</option>
              <option value="C35">C35/45 Concrete</option>
              <option value="C40">C40/50 Concrete</option>
            </optgroup>
            <optgroup label="Structural Steel">
              <option value="S275">S275 Structural Steel</option>
              <option value="S355">S355 Structural Steel</option>
              <option value="S420">S420 Structural Steel</option>
              <option value="steel">S275 / S355 Steel</option>
            </optgroup>
          </select>
        </div>

        {(Boolean(properties.section) || /^(S\d{3}|steel)/i.test(properties.material || '')) && isBeamOrColumn && (
          <div>
            <label className="block text-[11px] font-semibold text-gray-600 dark:text-slate-400 mb-1">Steel Profile (BS/EN)</label>
            <select
              value={properties.section || (type === 'column' ? 'UC 203x203x46' : 'UB 254x146x37')}
              onChange={(e) => {
                const secName = e.target.value;
                onPropertyChange(id, 'section', secName);
                const sec = SECTIONS[secName];
                if (sec) {
                  const w = (sec.bf || sec.b || sec.od || sec.a || 150) / 1000;
                  const d = (sec.d || sec.od || sec.b || 200) / 1000;
                  onPropertyChange(id, 'width', +w.toFixed(3));
                  onPropertyChange(id, 'depth', +d.toFixed(3));
                }
              }}
              className="w-full h-8 px-2 rounded border border-gray-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
            >
              {Object.keys(SECTIONS).map((secKey) => (
                <option key={secKey} value={secKey}>{secKey}</option>
              ))}
            </select>
          </div>
        )}

        {analysisResults && (
          <div className="rounded border border-blue-200 bg-blue-50/70 p-2.5 dark:border-[#1E305C] dark:bg-[#111C38]/40">
            <span className="font-semibold text-blue-900 dark:text-blue-300 text-[11px] uppercase tracking-wider block mb-1.5">Governing Actions</span>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono">
              <div>N: <strong className="text-gray-900 dark:text-white">{analysisResults.N?.toFixed(1) ?? '—'} kN</strong></div>
              <div>M: <strong className="text-gray-900 dark:text-white">{analysisResults.M?.toFixed(1) ?? '—'} kNm</strong></div>
              <div>V: <strong className="text-gray-900 dark:text-white">{analysisResults.V?.toFixed(1) ?? '—'} kN</strong></div>
              <div>Util: <strong className={analysisResults.utilization > 1 ? 'text-red-600' : 'text-emerald-600'}>{((analysisResults.utilization || 0) * 100).toFixed(0)}%</strong></div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1">
          {onCopyElement && (
            <button
              type="button"
              onClick={() => onCopyElement(id)}
              className="flex items-center justify-center gap-1 py-1.5 px-2 rounded border border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-[#1E305C] dark:text-slate-200 dark:hover:bg-[#111C38] font-medium"
            >
              <Copy size={12} /> Copy
            </button>
          )}
          {onDeleteElement && (
            <button
              type="button"
              onClick={() => onDeleteElement(id)}
              className="flex items-center justify-center gap-1 py-1.5 px-2 rounded border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/40 dark:hover:bg-red-950/30 font-medium"
            >
              <Trash2 size={12} /> Delete
            </button>
          )}
        </div>

        {isBeamOrColumn && (
          <button
            type="button"
            onClick={() => onOpenDesigner(selectedElement)}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded bg-blue-600 text-white font-semibold text-xs hover:bg-blue-700 shadow-sm transition-colors mt-2"
          >
            <ExternalLink size={13} />
            <span>Open {properties.material === 'steel' ? 'Steel' : type === 'column' ? 'Column' : 'Beam'} Designer</span>
          </button>
        )}
      </div>
    </aside>
  );
}

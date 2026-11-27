/**
 * Fundi Studio — Mobile Workspace Shell
 * Compact adaptation of the desktop shell for phones (360–430 px).
 * Preserves identity, adapts arrangement. <= 100 lines.
 */
import React, { useState } from 'react';
import { Menu, X, ChevronUp } from 'lucide-react';
import { WORKSPACE_STAGES } from './types';

export default function MobileWorkspaceShell({
  activeStage,
  onSelectStage,
  buildingName,
  saveStatus,
  isStale,
  selectedElement,
  onOpenDesigner,
  children,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isPropsOpen, setIsPropsOpen] = useState(false);

  return (
    <div className="flex flex-col h-full w-full overflow-hidden bg-gray-900 text-white">
      {/* Compact Header */}
      <header className="flex h-11 items-center justify-between px-3 bg-gray-900 border-b border-slate-800 select-none">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <div className="h-5 w-5 rounded bg-amber-500 flex items-center justify-center text-[10px] font-bold shrink-0">FS</div>
          <span className="text-xs font-semibold truncate">{buildingName}</span>
          {isStale && <span className="h-2 w-2 rounded-full bg-amber-400 shrink-0" title="Results stale" />}
        </div>
        <button type="button" onClick={() => setIsMenuOpen(!isMenuOpen)} className="p-1.5">
          {isMenuOpen ? <X size={18} /> : <Menu size={18} />}
        </button>
      </header>

      {/* Stage navigation — scrollable pill row */}
      <nav className="flex items-center gap-1 overflow-x-auto px-2 py-1.5 bg-gray-800 border-b border-slate-800 no-scrollbar">
        {WORKSPACE_STAGES.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => { onSelectStage(s.id); setIsMenuOpen(false); }}
            className={`shrink-0 px-3 py-1 rounded-full text-[11px] font-semibold transition-colors ${
              activeStage === s.id
                ? 'bg-amber-500 text-slate-950 font-semibold'
                : 'text-slate-400 hover:text-white hover:bg-slate-700'
            }`}
          >
            {s.label}
          </button>
        ))}
      </nav>

      {/* Main viewport area */}
      <div className="flex-1 relative overflow-hidden">
        {children}
      </div>

      {/* Bottom sheet for selected member */}
      {selectedElement && (
        <div className={`bg-gray-900 border-t border-slate-800 transition-all ${isPropsOpen ? 'h-56' : 'h-12'}`}>
          <button
            type="button"
            onClick={() => setIsPropsOpen(!isPropsOpen)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="font-mono font-semibold text-amber-400">{selectedElement.id}</span>
              <span className="capitalize text-slate-400">{selectedElement.type}</span>
              <span className="text-[10px] text-slate-500">{selectedElement.layer}</span>
            </div>
            <ChevronUp size={14} className={`text-slate-400 transition-transform ${isPropsOpen ? 'rotate-180' : ''}`} />
          </button>

          {isPropsOpen && (
            <div className="px-4 pb-3 space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-400">
                <div>Width: <strong className="text-white">{selectedElement.properties?.width ?? '—'} m</strong></div>
                <div>Depth: <strong className="text-white">{selectedElement.properties?.depth ?? '—'} m</strong></div>
                <div>Material: <strong className="text-white">{selectedElement.properties?.material || 'C30'}</strong></div>
                <div>Util: <strong className="text-white">{selectedElement.analysisResults?.utilization != null ? `${(selectedElement.analysisResults.utilization * 100).toFixed(0)}%` : '—'}</strong></div>
              </div>
              {(selectedElement.type === 'beam' || selectedElement.type === 'column') && (
                <button
                  type="button"
                  onClick={() => { onOpenDesigner(selectedElement); setIsPropsOpen(false); }}
                  className="w-full py-2 rounded bg-amber-500 text-slate-950 font-semibold text-xs font-semibold"
                >
                  Open {selectedElement.type === 'column' ? 'Column' : 'Beam'} Designer
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Fundi Studio — Collapsible Bottom Information & Results Panel
 * Strictly <= 100 lines per code modularity rule.
 */
import React, { useState } from 'react';
import { ChevronUp, ChevronDown, Terminal, AlertCircle, CheckCircle2, X } from 'lucide-react';

export default function BottomResultsPanel({
  diagnostics = [],
  warnings = [],
  memberSummary = null,
  isAnalyzing = false,
}) {
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <footer className="border-t border-gray-200 bg-gray-50 dark:border-[#1E305C] dark:bg-[#0B132B] select-none">
      <div
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex h-7 cursor-pointer items-center justify-between px-3 text-[11px] font-medium text-gray-700 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <div className="flex items-center gap-2">
          <Terminal size={12} className="text-blue-600 dark:text-blue-400" />
          <span>Solver Output & Diagnostics</span>
          {isAnalyzing && <span className="animate-pulse text-blue-600 dark:text-blue-400 font-semibold">(Running...)</span>}
          {warnings.length > 0 && (
            <span className="flex items-center gap-1 text-amber-600 font-semibold">
              <AlertCircle size={11} /> {warnings.length} warnings
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 text-gray-400">
          <span>{isExpanded ? 'Collapse' : 'Expand'}</span>
          {isExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </div>
      </div>

      {isExpanded && (
        <div className="h-32 overflow-y-auto border-t border-gray-200 bg-white p-2 font-mono text-[11px] text-gray-800 dark:border-[#1E305C] dark:bg-[#070D1E] dark:text-slate-200 space-y-1">
          {diagnostics.length === 0 ? (
            <div className="text-gray-400 italic">No solver output yet. Execute analysis to see execution logs.</div>
          ) : (
            diagnostics.map((diag, idx) => (
              <div key={idx} className="flex items-start gap-1.5">
                <span className="text-gray-400">[{idx + 1}]</span>
                <span className={diag.startsWith('ERROR') ? 'text-red-500 font-bold' : ''}>{diag}</span>
              </div>
            ))
          )}
        </div>
      )}
    </footer>
  );
}

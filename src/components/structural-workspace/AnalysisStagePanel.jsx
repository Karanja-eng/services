/**
 * Fundi Studio — Analysis Execution Panel (Stage: Analysis)
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { Play, AlertCircle, CheckCircle2, RefreshCw, Info } from 'lucide-react';
import { ANALYSIS_RESULT_MODES } from './types';
import ResultsSummary from '../bim_components/fundi-analysis/fundi-analysis/src/components/analysis/ResultsSummary';

export default function AnalysisStagePanel({
  analysisMethod,
  onMethodChange,
  onRunAnalysis,
  isAnalyzing,
  isStale,
  diagnostics = [],
  analysisResults,
  analysisStamp,
}) {
  const hasResults = Boolean(analysisResults);
  const runTime = analysisStamp?.timestamp
    ? new Date(analysisStamp.timestamp).toLocaleTimeString()
    : null;

  return (
    <div className="p-4 space-y-4 max-w-4xl mx-auto text-xs text-gray-800 dark:text-slate-200">
      <div className="border-b pb-2 dark:border-[#1E305C]">
        <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
          <Play size={14} className="text-blue-600 dark:text-blue-400" />
          <span>Structural Analysis</span>
        </h2>
        <p className="text-[11px] text-gray-500">Configure and execute the frame solver. Results are stamped to the current model revision.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded border border-gray-200 bg-white p-3 space-y-3 dark:border-[#1E305C] dark:bg-[#0B132B]">
          <span className="block font-bold uppercase tracking-wider text-[11px]">Solver Configuration</span>
          <div>
            <label className="block text-[11px] font-medium text-gray-600 mb-1">Analysis Method</label>
            <select
              value={analysisMethod}
              onChange={(e) => onMethodChange(e.target.value)}
              className="w-full h-8 rounded border border-gray-300 px-2 text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
            >
              <option value="orchestrator_auto">Multi-Solver Orchestrator (Auto: anaStruct / PyNiteFEA / OpenSees)</option>
              <option value="anastruct">anaStruct (2D Frame & Truss)</option>
              <option value="pynite">PyNiteFEA (3D Elastic / P-Delta)</option>
              <option value="opensees">OpenSeesPy (Advanced / Nonlinear)</option>
              <option value="moment_distribution">Moment Distribution (Hardy Cross)</option>
              <option value="stiffness">Direct Stiffness Method</option>
            </select>
          </div>
          <div className="flex items-start gap-2 p-2 rounded bg-blue-600/10 text-blue-800 dark:bg-[#111C38] dark:text-blue-300">
            <Info size={13} className="mt-0.5 shrink-0" />
            <p className="text-[11px]">Analysis is linear-elastic. A successful solver run <strong>does not imply</strong> all members are adequately designed. Proceed to the Design stage for code checks.</p>
          </div>
        </div>

        <div className="rounded border border-gray-200 bg-white p-3 space-y-3 dark:border-[#1E305C] dark:bg-[#0B132B]">
          <span className="block font-bold uppercase tracking-wider text-[11px]">Run Status</span>
          {hasResults && !isStale && (
            <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 size={14} />
              <span className="font-semibold">Converged — results current</span>
            </div>
          )}
          {isStale && (
            <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-semibold">
              <AlertCircle size={14} />
              <span>Model changed since last run — results stale</span>
            </div>
          )}
          {!hasResults && (
            <div className="text-gray-400 italic">No analysis has been executed yet.</div>
          )}
          {runTime && (
            <p className="text-[11px] text-gray-500 font-mono">Last run: {runTime}</p>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onRunAnalysis}
        disabled={isAnalyzing}
        className="flex items-center gap-2 px-5 py-2.5 rounded bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-50 transition-colors"
      >
        {isAnalyzing
          ? <><RefreshCw size={15} className="animate-spin" /> Solving Frame...</>
          : <><Play size={15} /> Run Structural Analysis</>
        }
      </button>

      {hasResults && (
        <ResultsSummary results={analysisResults} />
      )}

      {diagnostics.length > 0 && (
        <div className="rounded border border-gray-200 bg-gray-50 p-3 dark:border-[#1E305C] dark:bg-[#0B132B]">
          <span className="block font-bold uppercase tracking-wider text-[11px] mb-2">Solver Output</span>
          <div className="space-y-0.5 font-mono text-[11px] text-gray-700 dark:text-slate-300">
            {diagnostics.map((d, i) => (
              <div key={i} className={d.startsWith('ERROR') ? 'text-red-600 font-bold' : ''}>
                [{i + 1}] {d}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

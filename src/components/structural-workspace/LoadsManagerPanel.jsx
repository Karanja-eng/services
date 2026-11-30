/**
 * Fundi Studio — Loads Management Workflow Panel
 * Strictly <= 100 lines per code modularity rule.
 */
import React, { useState } from 'react';
import { Weight, Plus, Trash2, CheckCircle2 } from 'lucide-react';
import { DEFAULT_LOAD_COMBINATIONS } from './types';
import LoadCombinationPanel from '../bim_components/fundi-analysis/fundi-analysis/src/components/analysis/LoadCombinationPanel';

export default function LoadsManagerPanel({
  slabDeadLoad = 1.5,
  slabLiveLoad = 3.0,
  onSlabLoadChange,
  includeSelfWeight = true,
  onToggleSelfWeight,
}) {
  const [loadCases, setLoadCases] = useState([
    { id: 'DL', name: 'Dead Load (Gk)', type: 'Dead', factor: 1.4 },
    { id: 'LL', name: 'Live / Imposed Load (Qk)', type: 'Imposed', factor: 1.6 },
    { id: 'WL', name: 'Wind Load (Wk)', type: 'Lateral', factor: 1.4 },
  ]);

  return (
    <div className="p-4 space-y-4 max-w-4xl mx-auto text-xs text-gray-800 dark:text-slate-200">
      <div className="flex items-center justify-between border-b pb-2 dark:border-[#1E305C]">
        <div>
          <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
            <Weight size={15} className="text-blue-600 dark:text-blue-400" />
            <span>Structural Loading & Load Combinations</span>
          </h2>
          <p className="text-[11px] text-gray-500">Define gravity, member actions and code-governed combinations.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded border border-gray-200 bg-white p-3 dark:border-[#1E305C] dark:bg-[#0B132B] space-y-3">
          <span className="font-bold text-gray-900 dark:text-white uppercase tracking-wider text-[11px]">Slab Gravity Loads</span>
          <div className="space-y-2">
            <div>
              <label className="block text-[11px] font-medium text-gray-600 dark:text-slate-400">Finishes & Partitions Gk (kN/m²)</label>
              <input
                type="number"
                step="0.1"
                value={slabDeadLoad}
                onChange={(e) => onSlabLoadChange('dead', parseFloat(e.target.value) || 0)}
                className="w-full h-8 px-2 rounded border border-gray-300 font-mono text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-gray-600 dark:text-slate-400">Imposed Office/Residential Qk (kN/m²)</label>
              <input
                type="number"
                step="0.1"
                value={slabLiveLoad}
                onChange={(e) => onSlabLoadChange('live', parseFloat(e.target.value) || 0)}
                className="w-full h-8 px-2 rounded border border-gray-300 font-mono text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
              />
            </div>
            <label className="flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSelfWeight}
                onChange={(e) => onToggleSelfWeight(e.target.checked)}
                className="rounded accent-blue-600"
              />
              <span className="text-[11px] font-medium">Auto-include structural element self-weight (24 kN/m³)</span>
            </label>
          </div>
        </div>

        <div className="rounded border border-gray-200 bg-white p-3 dark:border-[#1E305C] dark:bg-[#0B132B] space-y-2">
          <span className="font-bold text-gray-900 dark:text-white uppercase tracking-wider text-[11px]">Code Combinations</span>
          <div className="space-y-1.5">
            {DEFAULT_LOAD_COMBINATIONS.map((c) => (
              <div key={c.id} className="flex items-center justify-between p-2 rounded bg-gray-50 border border-gray-100 dark:bg-[#111C38]/60 dark:border-[#1E305C]">
                <span className="font-medium text-[11px]">{c.name}</span>
                <span className="text-[10px] text-emerald-600 font-mono font-semibold">ACTIVE</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded border border-gray-200 bg-white dark:border-[#1E305C] dark:bg-[#0B132B]">
        <LoadCombinationPanel />
      </div>
    </div>
  );
}

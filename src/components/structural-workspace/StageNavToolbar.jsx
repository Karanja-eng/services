/**
 * Fundi Studio — Stage Navigation Toolbar
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { Box, Weight, Activity, CheckSquare, Layers, FileSpreadsheet } from 'lucide-react';
import { WORKSPACE_STAGES } from './types';

const STAGE_ICONS = {
  model: Box,
  loads: Weight,
  analysis: Activity,
  design: CheckSquare,
  members: Layers,
  reports: FileSpreadsheet,
};

export default function StageNavToolbar({ activeStage, onSelectStage, isStale = false }) {
  return (
    <nav className="flex items-center gap-1 border-b border-gray-200 bg-gray-50/80 px-2 py-1 overflow-x-auto no-scrollbar dark:border-[#1E305C] dark:bg-[#0B132B]/60">
      {WORKSPACE_STAGES.map((s) => {
        const Icon = STAGE_ICONS[s.id] || Box;
        const isActive = activeStage === s.id;
        const showStaleBadge = s.id === 'analysis' && isStale;

        return (
          <button
            key={s.id}
            type="button"
            onClick={() => onSelectStage(s.id)}
            className={`group relative flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors min-h-[36px] sm:min-h-[32px] ${
              isActive
                ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                : 'text-gray-700 hover:bg-gray-200/70 hover:text-gray-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Icon size={14} className={isActive ? 'text-white' : 'text-gray-500 dark:text-slate-400'} />
            <span>{s.label}</span>
            {showStaleBadge && (
              <span className="ml-1 inline-block h-2 w-2 rounded-full bg-amber-400 ring-2 ring-white dark:ring-slate-900" title="Analysis results are stale" />
            )}
          </button>
        );
      })}
    </nav>
  );
}

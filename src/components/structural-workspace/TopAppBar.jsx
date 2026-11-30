/**
 * Fundi Studio — Persistent Top Application Bar
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { Undo2, Redo2, Settings, Building2, CheckCircle2, AlertCircle, RefreshCw, FileUp, FolderOpen, Save } from 'lucide-react';
import { SAVE_STATUSES } from './types';

function renderSaveBadge(status) {
  switch (status) {
    case SAVE_STATUSES.SAVING:
      return <span className="inline-flex items-center gap-1 text-xs text-amber-500"><RefreshCw size={12} className="animate-spin" /> Saving</span>;
    case SAVE_STATUSES.UNSAVED:
      return <span className="inline-flex items-center gap-1 text-xs text-amber-600"><AlertCircle size={12} /> Unsaved edits</span>;
    case SAVE_STATUSES.CONFLICT:
      return <span className="inline-flex items-center gap-1 text-xs text-red-600"><AlertCircle size={12} /> Sync conflict</span>;
    case SAVE_STATUSES.FAILED:
      return <span className="inline-flex items-center gap-1 text-xs text-red-600"><AlertCircle size={12} /> Save failed</span>;
    default:
      return <span className="inline-flex items-center gap-1 text-xs text-emerald-600"><CheckCircle2 size={12} /> Synchronized</span>;
  }
}

export default function TopAppBar({
  projectName = 'Standard Commercial Center',
  buildingName = 'Building A (6 Storeys)',
  stageLabel = 'Model',
  saveStatus = SAVE_STATUSES.SAVED,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  onToggleSettings,
  onImportDrawing,
  onOpenDrawing,
  onSaveProject,
}) {
  return (
    <header className="flex h-11 w-full items-center justify-between border-b border-gray-200 bg-white px-3 dark:border-[#1E305C] dark:bg-[#0B132B] select-none">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-1.5 font-bold text-gray-900 dark:text-white text-sm tracking-tight">
          <div className="flex h-6 w-6 items-center justify-center rounded bg-blue-600 text-white font-semibold font-mono text-xs">FS</div>
          <span className="hidden sm:inline">Fundi Studio</span>
        </div>
        <span className="text-gray-300 dark:text-slate-700">|</span>
        <div className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-slate-300 min-w-0 truncate">
          <Building2 size={13} className="text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="font-medium text-gray-900 dark:text-white truncate">{buildingName}</span>
          <span className="text-gray-400">·</span>
          <span className="text-gray-500 truncate">{projectName}</span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        {onSaveProject && (
          <button
            type="button"
            onClick={onSaveProject}
            className="inline-flex items-center gap-1 rounded border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#162344] hover:bg-gray-100 dark:hover:bg-[#1E305C] px-2.5 py-1 text-[11px] font-semibold text-gray-700 dark:text-slate-100 shadow-sm"
            title="Save Project Revision"
          >
            <Save size={13} />
            <span className="hidden sm:inline">Save</span>
          </button>
        )}
        {onOpenDrawing && (
          <button
            type="button"
            onClick={onOpenDrawing}
            className="inline-flex items-center gap-1.5 rounded border border-blue-600/40 bg-blue-600/10 hover:bg-blue-600/20 px-2.5 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400"
            title="Open IFC or DWG/DXF Drawing"
          >
            <FolderOpen size={13} />
            <span className="hidden sm:inline">Open Drawing</span>
          </button>
        )}
        {onImportDrawing && (
          <button
            type="button"
            onClick={onImportDrawing}
            className="inline-flex items-center gap-1.5 rounded bg-blue-600 hover:bg-blue-700 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm"
            title="Import DXF / PDF / Image Plan"
          >
            <FileUp size={13} />
            <span className="hidden sm:inline">Import Plan</span>
          </button>
        )}
        <div className="hidden md:flex items-center px-2 py-0.5 rounded bg-gray-100 dark:bg-[#111C38] text-[11px] font-mono text-gray-600 dark:text-slate-300">
          Stage: <strong className="ml-1 text-blue-600 dark:text-blue-400 uppercase">{stageLabel}</strong>
        </div>

        <div className="hidden sm:flex items-center pl-2 border-l border-gray-200 dark:border-[#1E305C]">
          {renderSaveBadge(saveStatus)}
        </div>

        <div className="flex items-center gap-1 pl-2 border-l border-gray-200 dark:border-[#1E305C]">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="p-1.5 text-gray-500 hover:text-gray-800 disabled:opacity-30 dark:text-slate-400"
            title="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="p-1.5 text-gray-500 hover:text-gray-800 disabled:opacity-30 dark:text-slate-400"
            title="Redo"
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            onClick={onToggleSettings}
            className="p-1.5 text-gray-500 hover:text-gray-800 dark:text-slate-400"
            title="Project Settings"
          >
            <Settings size={14} />
          </button>
        </div>
      </div>
    </header>
  );
}

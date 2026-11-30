/**
 * Fundi Studio — Model Tree Sidebar
 * Strictly <= 100 lines per code modularity rule.
 */
import React, { useState } from 'react';
import { ChevronRight, ChevronDown, Layers, Box, Columns, Grid3x3, Weight, Activity, FileText } from 'lucide-react';

function TreeGroup({ label, icon: Icon, count, isOpen, onToggle, children }) {
  return (
    <div className="border-b border-gray-100 dark:border-[#1E305C]/80 last:border-0">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        <span className="flex items-center gap-1.5 truncate">
          {isOpen ? <ChevronDown size={13} className="text-gray-400" /> : <ChevronRight size={13} className="text-gray-400" />}
          <Icon size={13} className="text-blue-600 dark:text-blue-400" />
          <span className="truncate">{label}</span>
        </span>
        {count !== undefined && <span className="text-[10px] text-gray-400 font-mono">({count})</span>}
      </button>
      {isOpen && <div className="pb-1.5 pl-6 pr-2 space-y-0.5">{children}</div>}
    </div>
  );
}

export default function ModelTreeSidebar({
  stories = ['Floor 1', 'Floor 2', 'Floor 3', 'Floor 4', 'Floor 5', 'Floor 6'],
  activeStory,
  onSelectStory,
  members = [],
  selectedId,
  onSelectMember,
  analysisRunCount = 1,
}) {
  const [openSections, setOpenSections] = useState({ stories: true, columns: true, beams: false, analysis: true });

  const toggle = (key) => setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const columns = members.filter((m) => m.type === 'column');
  const beams = members.filter((m) => m.type === 'beam');

  return (
    <aside className="w-52 lg:w-60 shrink-0 border-r border-gray-200 bg-white flex flex-col text-xs dark:border-[#1E305C] dark:bg-[#0B132B] select-none min-h-0">
      <div className="px-3 py-2 border-b border-gray-200 dark:border-[#1E305C] font-semibold text-gray-900 dark:text-white flex items-center justify-between">
        <span className="uppercase text-[11px] tracking-wide text-gray-500 dark:text-slate-400">Model Tree</span>
        <span className="text-[10px] text-blue-600 dark:text-blue-400 font-mono">{members.length} elements</span>
      </div>

      <div className="flex-1 overflow-y-auto">
        <TreeGroup label="Storeys & Grids" icon={Layers} count={stories.length} isOpen={openSections.stories} onToggle={() => toggle('stories')}>
          {stories.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onSelectStory(st)}
              className={`block w-full text-left px-2 py-1 rounded truncate text-[11px] ${
                activeStory === st ? 'bg-blue-600/10 text-blue-600 font-semibold dark:bg-[#111C38] dark:text-blue-400' : 'text-gray-600 hover:bg-gray-50 dark:text-slate-400'
              }`}
            >
              {st} (Z = +{((parseInt(st.replace(/\D/g, '') || 1) - 1) * 3.5).toFixed(1)}m)
            </button>
          ))}
        </TreeGroup>

        <TreeGroup label="Columns" icon={Columns} count={columns.length} isOpen={openSections.columns} onToggle={() => toggle('columns')}>
          {columns.slice(0, 8).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onSelectMember(c.id)}
              className={`block w-full text-left px-2 py-0.5 rounded truncate text-[11px] font-mono ${
                selectedId === c.id ? 'bg-blue-600 text-white font-semibold' : 'text-gray-600 hover:bg-gray-50 dark:text-slate-400'
              }`}
            >
              {c.id} · {c.properties?.width ? `${c.properties.width}x${c.properties.depth}m` : '300x300'}
            </button>
          ))}
        </TreeGroup>

        <TreeGroup label="Beams" icon={Box} count={beams.length} isOpen={openSections.beams} onToggle={() => toggle('beams')}>
          {beams.slice(0, 8).map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => onSelectMember(b.id)}
              className={`block w-full text-left px-2 py-0.5 rounded truncate text-[11px] font-mono ${
                selectedId === b.id ? 'bg-blue-600 text-white font-semibold' : 'text-gray-600 hover:bg-gray-50 dark:text-slate-400'
              }`}
            >
              {b.id} · {b.properties?.width ? `${b.properties.width}x${b.properties.depth}m` : '200x450'}
            </button>
          ))}
        </TreeGroup>

        <TreeGroup label="Analysis Runs" icon={Activity} count={analysisRunCount} isOpen={openSections.analysis} onToggle={() => toggle('analysis')}>
          <div className="text-[11px] text-gray-500 py-0.5 px-2">Run #1 · Linear Static ULS</div>
        </TreeGroup>
      </div>
    </aside>
  );
}

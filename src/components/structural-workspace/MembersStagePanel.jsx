/**
 * Fundi Studio — Members Directory Stage Panel
 * Strictly <= 100 lines per code modularity rule.
 */
import React, { useState, useMemo } from 'react';
import { Layers, Search, ExternalLink, Filter } from 'lucide-react';

const TYPE_COLORS = {
  column: 'bg-blue-100 text-blue-800 dark:bg-[#111C38] dark:text-blue-300',
  beam: 'bg-emerald-100 text-emerald-800 dark:bg-[#111C38] dark:text-emerald-300',
  slab: 'bg-orange-100 text-orange-800 dark:bg-[#111C38] dark:text-orange-300',
  wall: 'bg-purple-100 text-purple-800 dark:bg-[#111C38] dark:text-purple-300',
};

export default function MembersStagePanel({
  members = [],
  selectedId,
  onSelectMember,
  onOpenDesigner,
}) {
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [filterStory, setFilterStory] = useState('all');

  const stories = useMemo(
    () => ['all', ...new Set(members.map((m) => m.layer || '—'))],
    [members]
  );

  const filtered = useMemo(
    () => members.filter((m) => {
      const matchQ = query === '' || String(m.id).toLowerCase().includes(query.toLowerCase());
      const matchT = filterType === 'all' || m.type === filterType;
      const matchS = filterStory === 'all' || m.layer === filterStory;
      return matchQ && matchT && matchS;
    }),
    [members, query, filterType, filterStory]
  );

  return (
    <div className="p-4 space-y-4 max-w-5xl mx-auto text-xs text-gray-800 dark:text-slate-200">
      <div className="border-b pb-2 dark:border-[#1E305C]">
        <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
          <Layers size={14} className="text-blue-600 dark:text-blue-400" /> Members Catalogue
        </h2>
        <p className="text-[11px] text-gray-500">Locate members by ID, type or storey. Open individual designers for code checks.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[160px]">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by ID…"
            className="w-full h-8 pl-7 pr-2 rounded border border-gray-300 text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
          />
        </div>
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="h-8 px-2 rounded border border-gray-300 text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
        >
          {['all', 'column', 'beam', 'slab', 'wall'].map((t) => (
            <option key={t} value={t}>{t === 'all' ? 'All Types' : t.charAt(0).toUpperCase() + t.slice(1)}</option>
          ))}
        </select>
        <select
          value={filterStory}
          onChange={(e) => setFilterStory(e.target.value)}
          className="h-8 px-2 rounded border border-gray-300 text-xs dark:border-[#1E305C] dark:bg-[#111C38]"
        >
          {stories.map((s) => (
            <option key={s} value={s}>{s === 'all' ? 'All Storeys' : s}</option>
          ))}
        </select>
        <span className="text-[11px] text-gray-400 font-mono">{filtered.length} / {members.length}</span>
      </div>

      <div className="rounded border border-gray-200 overflow-hidden bg-white dark:border-[#1E305C] dark:bg-[#0B132B]">
        <div className="overflow-x-auto max-h-[56vh]">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-gray-50 dark:bg-[#111C38]/80 border-b border-gray-200 dark:border-[#1E305C]">
              <tr className="text-[10px] text-left text-gray-500 uppercase tracking-wide">
                <th className="pl-3 py-2">ID</th>
                <th className="px-2 py-2">Type</th>
                <th className="px-2 py-2">Storey</th>
                <th className="px-2 py-2">Section (m)</th>
                <th className="px-2 py-2">Material</th>
                <th className="px-2 py-2">Utilisation</th>
                <th className="pr-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((m) => {
                const util = m.analysisResults?.utilization ?? null;
                const isSelected = selectedId === m.id;
                return (
                  <tr
                    key={m.id}
                    onClick={() => onSelectMember(m.id)}
                    className={`border-b border-gray-100 dark:border-[#1E305C]/60 cursor-pointer transition-colors ${isSelected ? 'bg-blue-600/10 dark:bg-[#111C38]' : 'hover:bg-gray-50 dark:hover:bg-slate-800/40'}`}
                  >
                    <td className="pl-3 py-1.5 font-mono font-semibold text-gray-900 dark:text-white">{m.id}</td>
                    <td className="px-2 py-1.5">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${TYPE_COLORS[m.type] || 'bg-gray-100 text-gray-700'}`}>
                        {m.type}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-gray-500">{m.layer || '—'}</td>
                    <td className="px-2 py-1.5 font-mono">{m.properties?.width ?? '?'}×{m.properties?.depth ?? '?'}</td>
                    <td className="px-2 py-1.5 text-gray-600 dark:text-slate-300">{m.properties?.material || 'C30'}</td>
                    <td className="px-2 py-1.5">
                      {util !== null
                        ? <span className={util > 1 ? 'text-red-600 font-bold' : util >= 0.9 ? 'text-amber-600' : 'text-emerald-600'}>{(util * 100).toFixed(0)}%</span>
                        : <span className="text-gray-400">—</span>
                      }
                    </td>
                    <td className="pr-3 py-1.5">
                      {(m.type === 'beam' || m.type === 'column') && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); onOpenDesigner(m); }}
                          className="flex items-center gap-1 text-blue-600 hover:text-blue-800 dark:text-blue-400 font-medium"
                        >
                          <ExternalLink size={11} /> Design
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="py-8 text-center text-gray-400 italic">No members match filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

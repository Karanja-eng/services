/**
 * Fundi Studio — Design Stage Panel (global design checks overview)
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { ShieldCheck, AlertCircle, CheckCircle2, ExternalLink, Info } from 'lucide-react';

function MemberRow({ member, onOpenDesigner }) {
  const util = member.analysisResults?.utilization ?? null;
  const statusColor =
    util === null ? 'text-gray-400' :
    util > 1 ? 'text-red-600 font-bold' :
    util >= 0.9 ? 'text-amber-600' : 'text-emerald-600';
  const badge = util === null ? '—' : `${(util * 100).toFixed(0)}%`;

  return (
    <tr className="border-b border-gray-100 hover:bg-blue-600/10 dark:border-[#1E305C] dark:hover:bg-slate-800/40 text-[11px]">
      <td className="py-1.5 pl-3 font-mono text-gray-900 dark:text-white">{member.id}</td>
      <td className="py-1.5 px-2 capitalize text-gray-600 dark:text-slate-300">{member.type}</td>
      <td className="py-1.5 px-2 text-gray-500">{member.layer || '—'}</td>
      <td className={`py-1.5 px-2 font-semibold ${statusColor}`}>{badge}</td>
      <td className="py-1.5 pr-3">
        {(member.type === 'beam' || member.type === 'column') && (
          <button
            type="button"
            onClick={() => onOpenDesigner(member)}
            className="flex items-center gap-1 text-blue-600 hover:text-blue-800 dark:text-blue-400 font-medium"
          >
            <ExternalLink size={11} />
            <span>Design</span>
          </button>
        )}
      </td>
    </tr>
  );
}

export default function DesignStagePanel({ members = [], onOpenDesigner, hasAnalysis }) {
  const beamsCols = members.filter((m) => m.type === 'beam' || m.type === 'column');
  const overutilised = beamsCols.filter((m) => (m.analysisResults?.utilization ?? 0) > 1);

  return (
    <div className="p-4 space-y-4 max-w-5xl mx-auto text-xs text-gray-800 dark:text-slate-200">
      <div className="border-b pb-2 dark:border-[#1E305C]">
        <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
          <ShieldCheck size={14} className="text-blue-600 dark:text-blue-400" />
          <span>Design Checks & Member Capacity</span>
        </h2>
        <p className="text-[11px] text-gray-500">Select a critical member to open its individual designer and perform code checks.</p>
      </div>

      {!hasAnalysis && (
        <div className="flex items-center gap-2 p-3 rounded bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
          <AlertCircle size={14} className="shrink-0" />
          <span>Run a structural analysis first. Design checks require solver-derived member forces.</span>
        </div>
      )}

      {overutilised.length > 0 && (
        <div className="flex items-center gap-2 p-3 rounded bg-red-50 text-red-800 border border-red-200 dark:bg-red-900/20 dark:text-red-300 dark:border-red-900">
          <AlertCircle size={14} className="shrink-0" />
          <span><strong>{overutilised.length} member(s)</strong> exceed capacity. Open their designers to revise sections.</span>
        </div>
      )}

      <div className="rounded border border-gray-200 bg-white overflow-hidden dark:border-[#1E305C] dark:bg-[#0B132B]">
        <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 dark:border-[#1E305C] dark:bg-[#111C38]/50 font-bold text-[11px] uppercase tracking-wider flex items-center justify-between">
          <span>Structural Members</span>
          <span className="text-gray-400 font-mono font-normal">{beamsCols.length} designable</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="text-[10px] text-left text-gray-500 uppercase tracking-wide border-b border-gray-100 dark:border-[#1E305C]">
                <th className="pl-3 py-1.5">ID</th>
                <th className="px-2 py-1.5">Type</th>
                <th className="px-2 py-1.5">Storey</th>
                <th className="px-2 py-1.5">Utilisation</th>
                <th className="pr-3 py-1.5">Action</th>
              </tr>
            </thead>
            <tbody>
              {beamsCols.map((m) => (
                <MemberRow key={m.id} member={m} onOpenDesigner={onOpenDesigner} />
              ))}
              {beamsCols.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-center py-6 text-gray-400 italic">No beams or columns in model.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

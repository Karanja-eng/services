import React from 'react';
import { useSite } from '../../bim/ProjectContext';

/**
 * Compact "Use site soil" selector for structural & QS design modules.
 * Prefills inputs from a SiteModel SoilParamSet and tracks paramSet id/version.
 */
export default function SiteSoilSelector({
  selectedId = '',
  soilSource = 'manual',
  onSelectParamSet,
}) {
  const site = useSite();
  const paramSets = site?.geotech?.paramSets ?? [];
  const active = paramSets.find((p) => p.id === selectedId);

  if (!paramSets.length) {
    return (
      <div className="rounded border border-dashed border-gray-300 dark:border-gray-700 px-3 py-2 text-xs text-gray-500 dark:text-slate-400">
        Site Soil: no SoilParamSets defined yet (using manual inputs).
      </div>
    );
  }

  return (
    <div className="rounded border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30 p-3 text-xs space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="font-semibold text-blue-900 dark:text-blue-200 flex items-center gap-2">
          Use site soil:
          <select
            value={selectedId}
            onChange={(e) => {
              const ps = paramSets.find((p) => p.id === e.target.value);
              if (ps) onSelectParamSet(ps);
            }}
            className="px-2 py-1 rounded border border-blue-300 dark:border-blue-700 bg-white dark:bg-gray-900 text-xs font-normal"
          >
            <option value="">-- Select SoilParamSet --</option>
            {paramSets.map((ps) => (
              <option key={ps.id} value={ps.id}>
                {ps.name} (v:{ps.version})
              </option>
            ))}
          </select>
        </label>
        <span
          className={`px-2 py-0.5 rounded font-semibold ${
            soilSource === 'site'
              ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
          }`}
        >
          {soilSource === 'site' ? 'Site Linked' : 'Manual Override'}
        </span>
      </div>
      {active && (
        <div className="text-[11px] opacity-80">
          γ={active.gamma} kN/m³ | c&apos;={active.cPrime} kPa | φ&apos;={active.phiPrime}° | cu={active.cu} kPa
          {active.allowableBearingKpa !== undefined ? ` | qa=${active.allowableBearingKpa} kPa` : ''} | GWT={active.gwtDepthM} m (verify by engineer)
        </div>
      )}
    </div>
  );
}

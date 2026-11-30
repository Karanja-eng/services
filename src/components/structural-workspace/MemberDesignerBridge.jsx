/**
 * Fundi Studio — Member Designer Bridge
 *
 * Contract between the building model and individual member designers.
 * Extracts a transferable member context from the structure and routes
 * the user to the appropriate designer while preserving building context.
 *
 * Strictly <= 100 lines per code modularity rule.
 */
import React from 'react';
import { X, AlertCircle, Info, ArrowLeft } from 'lucide-react';

/**
 * Build the transferable member package from a builder element.
 * Returns {geometry, section, material, forces, assumptions}.
 */
export function buildMemberPackage(element) {
  const props = element?.properties || {};
  const ar = element?.analysisResults || null;

  const section = {
    width_mm: Math.round((props.width || 0.3) * 1000),
    depth_mm: Math.round((props.depth || 0.3) * 1000),
    cover_mm: 40,
  };

  const material = {
    grade: props.material || 'C30',
    fck: props.material ? parseInt(props.material.replace(/\D/g,'')) || 30 : 30,
    fy: 500,
  };

  const forces = ar ? {
    N_kN: ar.N ?? 0,
    M_kNm: ar.M ?? 0,
    V_kN: ar.V ?? 0,
    utilization: ar.utilization ?? null,
  } : null;

  const assumptions = [
    `Width × depth extracted from builder (${section.width_mm}×${section.depth_mm} mm).`,
    'Concrete cover assumed 40 mm — verify exposure class.',
    forces ? 'Actions from linear-elastic frame analysis (governing combination).' : 'No analysis results available — enter design forces manually.',
    'Element self-weight is NOT included in transferred forces.',
  ];

  return { element_id: element.id, type: element.type, layer: element.layer, section, material, forces, assumptions };
}

export default function MemberDesignerBridge({ element, onClose, DesignerComponent }) {
  if (!element) return null;

  const pkg = buildMemberPackage(element);
  const missingForces = !pkg.forces;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-gray-50 dark:bg-[#070D1E]">
      <header className="flex h-11 items-center justify-between border-b border-gray-200 bg-white px-4 dark:border-[#1E305C] dark:bg-[#0B132B]">
        <div className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 mr-2 font-medium"
          >
            <ArrowLeft size={13} /> Back to Building
          </button>
          <span className="text-gray-300">|</span>
          <span className="font-mono text-blue-600 dark:text-blue-400">{element.id}</span>
          <span className="capitalize text-gray-600 dark:text-slate-300">{element.type} Designer</span>
          <span className="text-[11px] px-2 py-0.5 rounded bg-gray-100 dark:bg-[#111C38] text-gray-500">
            {element.layer || '—'}
          </span>
        </div>
        <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700">
          <X size={16} />
        </button>
      </header>

      {missingForces && (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-900/20 dark:text-amber-300">
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span>No analysis results were found for this member. Design forces were not transferred. Run a frame analysis and reopen this designer to populate governing actions.</span>
        </div>
      )}

      <div className="flex-1 overflow-hidden">
        {DesignerComponent ? (
          <DesignerComponent
            designParams={{
              width: pkg.section.width_mm,
              depth: pkg.section.depth_mm,
              cover: pkg.section.cover_mm,
              concreteGrade: `C${pkg.material.fck}`,
            }}
            analysisResults={pkg.forces}
          />
        ) : (
          <div className="flex items-center justify-center h-full text-gray-400 italic text-sm">
            No designer component available for type: <strong className="ml-1">{element.type}</strong>
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useState } from 'react';
import UnifiedCadBimPanel from '../interop/UnifiedCadBimPanel';
import StructuralVisualizationComponent from '../Drawings/visualise_component';

/**
 * Shared modal for RC design modules (Beam, Column, Slab, Foundation, Wall, Retaining Wall).
 * Connects backend design inputs/results to the canonical MLightCAD (2D) + Open (3D BIM)
 * pipeline while preserving access to the legacy parametric rebar 3D view.
 */
export default function RcCadBimModal({
  buttonLabel = 'Show 2D/3D CAD & BIM',
  title,
  subtitle,
  generator,
  params,
  theme = 'light',
  legacyElementType,
  legacyElementData,
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('interop'); // 'interop' | 'rebar3d'

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full mt-3 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white font-bold py-3 px-6 rounded-xl transition-all shadow-lg"
      >
        {buttonLabel}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-stretch justify-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div className="relative m-3 sm:m-6 w-[calc(100%-1.5rem)] sm:w-[calc(100%-3rem)] h-[calc(100%-1.5rem)] sm:h-[calc(100%-3rem)] bg-white dark:bg-[#0B132B] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2 border-gray-200 dark:border-gray-700 shrink-0">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 dark:bg-[#111C38] hover:bg-gray-200 dark:hover:bg-[#1E305C] transition-colors"
                >
                  ← Back
                </button>
                <div>
                  <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>
                  {subtitle && (
                    <p className="text-xs text-gray-500 dark:text-gray-400">{subtitle}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('interop')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    mode === 'interop'
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 dark:bg-[#111C38] text-gray-700 dark:text-gray-300'
                  }`}
                >
                  MLightCAD &amp; Open BIM
                </button>
                {legacyElementType && (
                  <button
                    type="button"
                    onClick={() => setMode('rebar3d')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      mode === 'rebar3d'
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 dark:bg-[#111C38] text-gray-700 dark:text-gray-300'
                    }`}
                  >
                    Parametric Rebar 3D
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0 w-full">
              {mode === 'interop' ? (
                <UnifiedCadBimPanel
                  generator={generator}
                  params={params}
                  autoGenerate
                  title={title}
                  className="h-full rounded-none border-none"
                />
              ) : (
                <StructuralVisualizationComponent
                  theme={theme}
                  visible={open}
                  onClose={() => setOpen(false)}
                  elementType={legacyElementType}
                  elementData={legacyElementData}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { FileUp, Grid3x3, PlusSquare, FolderOpen, ArrowRight, Loader2 } from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import { STEEL_TEMPLATE_CATALOGUE, generateSteelTemplateElements } from './steelAdapter';

const STARTER_TEMPLATES = [
  {
    id: 'rc-2storey',
    name: '2-Storey RC Building Frame',
    system: 'Reinforced Concrete (BS 8110 / EC2)',
    storeys: 2,
    storeyHeight: 3.2,
    baysX: 3,
    baysY: 2,
    spacingX: 5.0,
    spacingY: 4.5,
    material: 'concrete',
  },
  {
    id: 'rc-4storey',
    name: '4-Storey Commercial RC Frame',
    system: 'Reinforced Concrete (BS 8110 / EC2)',
    storeys: 4,
    storeyHeight: 3.5,
    baysX: 4,
    baysY: 3,
    spacingX: 6.0,
    spacingY: 5.0,
    material: 'concrete',
  },
  {
    id: 'steel-portal',
    name: 'Steel Portal Warehouse Frame',
    system: 'Structural Steel (BS 5950 / EC3)',
    storeys: 1,
    storeyHeight: 6.0,
    baysX: 4,
    baysY: 1,
    spacingX: 6.0,
    spacingY: 15.0,
    material: 'steel',
  },
];

export function generateCanonicalFrameElements({
  storeys = 2,
  storeyHeight = 3.2,
  baysX = 3,
  baysY = 2,
  spacingX = 5.0,
  spacingY = 4.5,
  material = 'concrete',
}) {
  const elements = [];
  let colIdx = 1;
  let beamIdx = 1;
  let slabIdx = 1;

  for (let s = 0; s < storeys; s++) {
    const baseY = s * storeyHeight;
    const topY = (s + 1) * storeyHeight;
    const layer = `Floor ${s + 1}`;

    // Columns at every grid intersection (Z-up canonical coordinates)
    for (let ix = 0; ix <= baysX; ix++) {
      for (let iy = 0; iy <= baysY; iy++) {
        elements.push({
          id: `C${colIdx++}`,
          type: 'column',
          layer,
          position: { x: ix * spacingX, y: iy * spacingY, z: baseY },
          properties: {
            width: material === 'steel' ? 0.25 : 0.3,
            depth: material === 'steel' ? 0.25 : 0.3,
            height: storeyHeight,
            material,
            section: material === 'steel' ? '203x203x60 UC' : '300x300 RC',
          },
        });
      }
    }

    // X-direction beams (at each grid line in Y, spanning X bays, Z-up)
    for (let iy = 0; iy <= baysY; iy++) {
      for (let ix = 0; ix < baysX; ix++) {
        elements.push({
          id: `B${beamIdx++}`,
          type: 'beam',
          layer,
          position: {
            start: { x: ix * spacingX, y: iy * spacingY, z: topY },
            end: { x: (ix + 1) * spacingX, y: iy * spacingY, z: topY },
          },
          properties: {
            width: material === 'steel' ? 0.17 : 0.3,
            depth: material === 'steel' ? 0.31 : 0.5,
            material,
            section: material === 'steel' ? '305x165x54 UB' : '300x500 RC',
          },
        });
      }
    }

    // Y-direction beams (at each grid line in X, spanning Y bays, Z-up)
    for (let ix = 0; ix <= baysX; ix++) {
      for (let iy = 0; iy < baysY; iy++) {
        elements.push({
          id: `B${beamIdx++}`,
          type: 'beam',
          layer,
          position: {
            start: { x: ix * spacingX, y: iy * spacingY, z: topY },
            end: { x: ix * spacingX, y: (iy + 1) * spacingY, z: topY },
          },
          properties: {
            width: material === 'steel' ? 0.17 : 0.3,
            depth: material === 'steel' ? 0.31 : 0.5,
            material,
            section: material === 'steel' ? '305x165x54 UB' : '300x500 RC',
          },
        });
      }
    }

    // Slabs per bay (skip for steel portal frames, Z-up)
    if (material !== 'steel') {
      for (let ix = 0; ix < baysX; ix++) {
        for (let iy = 0; iy < baysY; iy++) {
          const x0 = ix * spacingX;
          const y0 = iy * spacingY;
          // Centre of this bay panel
          const cx = x0 + spacingX / 2;
          const cy = y0 + spacingY / 2;
          elements.push({
            id: `S${slabIdx++}`,
            type: 'slab',
            layer,
            // position is the panel centre at deck level (Z-up)
            position: { x: cx, y: cy, z: topY },
            properties: {
              width: spacingX,
              depth: spacingY,
              thickness: 0.18,
              material: 'concrete',
              elevation: topY,
            },
          });
        }
      }
    }
  }
  return elements;
}

export default function StructuralWelcomeScreen({
  onImportPlan,
  onStartFromTemplate,
  onStartBlank,
  onOpenSavedProject,
}) {
  const allTemplates = [...STARTER_TEMPLATES, ...STEEL_TEMPLATE_CATALOGUE];
  const [selectedTpl, setSelectedTpl] = useState(allTemplates[0]);
  const [blankName, setBlankName] = useState('New Structural Building');
  const [blankStoreys, setBlankStoreys] = useState(2);
  const [savedProjects, setSavedProjects] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(false);

  useEffect(() => {
    setLoadingProjects(true);
    axios
      .get(`${API_BASE}/api/projects`)
      .then((res) => setSavedProjects(res.data?.projects || []))
      .catch(() => setSavedProjects([]))
      .finally(() => setLoadingProjects(false));
  }, []);

  return (
    <div className="flex h-full w-full overflow-y-auto bg-gray-50 dark:bg-[#070D1E] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">
            Structure Builder — Start a Structural Project
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-gray-600 dark:text-slate-400">
            All three workflows create the same canonical structural model shared across 2D CAD, Structural 3D, IFC, Analysis &amp; Design.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Workflow A: Import Plan */}
          <div className="flex flex-col justify-between rounded-2xl border border-gray-200 dark:border-[#1E305C] bg-white dark:bg-[#111C38] p-5 shadow-sm">
            <div>
              <div className="mb-3 inline-flex rounded-xl bg-blue-600/10 p-2.5 text-blue-600 dark:text-blue-400">
                <FileUp size={22} />
              </div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Import an architectural or structural plan
              </h2>
              <p className="mt-1.5 text-xs text-gray-600 dark:text-slate-400 leading-relaxed">
                Load a DXF, DWG, IFC, PDF, or raster plan, verify units, review detected columns, beams &amp; slabs, and generate the structural model.
              </p>
            </div>
            <button
              type="button"
              onClick={onImportPlan}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors"
            >
              <span>Import Drawing</span>
              <ArrowRight size={14} />
            </button>
          </div>

          {/* Workflow B: Start from Template */}
          <div className="flex flex-col justify-between rounded-2xl border border-gray-200 dark:border-[#1E305C] bg-white dark:bg-[#111C38] p-5 shadow-sm">
            <div className="space-y-3">
              <div className="inline-flex rounded-xl bg-blue-600/10 p-2.5 text-blue-600 dark:text-blue-400">
                <Grid3x3 size={22} />
              </div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Start from a template
              </h2>
              <p className="text-xs text-gray-600 dark:text-slate-400">
                Generate an editable building frame with grids, storeys, columns, beams, and slabs.
              </p>
              <select
                value={selectedTpl.id}
                onChange={(e) => setSelectedTpl(allTemplates.find((t) => t.id === e.target.value) || allTemplates[0])}
                className="w-full rounded-lg border border-gray-300 dark:border-[#1E305C] bg-gray-50 dark:bg-[#0D1730] px-2.5 py-2 text-xs text-gray-900 dark:text-white"
              >
                <optgroup label="RC Concrete Frames">
                  {STARTER_TEMPLATES.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </optgroup>
                <optgroup label="Structural Steel Systems">
                  {STEEL_TEMPLATE_CATALOGUE.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </optgroup>
              </select>
              <div className="text-[11px] text-gray-500 dark:text-slate-400">
                {selectedTpl.generator ? selectedTpl.system : `${selectedTpl.storeys} storey(s) · ${selectedTpl.baysX}×${selectedTpl.baysY} bays · ${selectedTpl.system}`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const els = selectedTpl.generator
                  ? generateSteelTemplateElements(selectedTpl.id).elements
                  : generateCanonicalFrameElements(selectedTpl);
                onStartFromTemplate(selectedTpl, els);
              }}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors"
            >
              <span>Generate Template Model</span>
              <ArrowRight size={14} />
            </button>
          </div>

          {/* Workflow C: Start from Blank */}
          <div className="flex flex-col justify-between rounded-2xl border border-gray-200 dark:border-[#1E305C] bg-white dark:bg-[#111C38] p-5 shadow-sm">
            <div className="space-y-3">
              <div className="inline-flex rounded-xl bg-blue-600/10 p-2.5 text-blue-600 dark:text-blue-400">
                <PlusSquare size={22} />
              </div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Start from blank
              </h2>
              <p className="text-xs text-gray-600 dark:text-slate-400">
                Define project name &amp; storeys, then place columns, beams, and slabs interactively.
              </p>
              <input
                type="text"
                value={blankName}
                onChange={(e) => setBlankName(e.target.value)}
                placeholder="Project name"
                className="w-full rounded-lg border border-gray-300 dark:border-[#1E305C] bg-gray-50 dark:bg-[#0D1730] px-2.5 py-1.5 text-xs text-gray-900 dark:text-white"
              />
              <div className="flex items-center gap-2 text-xs">
                <label className="text-gray-600 dark:text-slate-300">Storeys:</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={blankStoreys}
                  onChange={(e) => setBlankStoreys(Math.max(1, Number(e.target.value) || 1))}
                  className="w-20 rounded-lg border border-gray-300 dark:border-[#1E305C] bg-gray-50 dark:bg-[#0D1730] px-2 py-1 text-xs text-gray-900 dark:text-white"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => onStartBlank({ projectName: blankName, storeys: blankStoreys })}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-blue-600 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 px-4 py-2.5 text-xs font-semibold transition-colors"
            >
              <span>Open Blank Workspace</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </div>

        {/* Saved Projects from /api/projects */}
        <div className="rounded-2xl border border-gray-200 dark:border-[#1E305C] bg-white dark:bg-[#111C38] p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white">
              <FolderOpen size={16} className="text-blue-600 dark:text-blue-400" />
              <span>Saved Projects</span>
            </h3>
            {loadingProjects && <Loader2 size={14} className="animate-spin text-blue-500" />}
          </div>
          {savedProjects.length === 0 ? (
            <p className="text-xs text-gray-500 dark:text-slate-400">
              {loadingProjects ? 'Loading saved projects…' : 'No saved projects on backend yet. Create or import a model and click Save.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {savedProjects.slice(0, 6).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenSavedProject(p)}
                  className="flex flex-col items-start rounded-xl border border-gray-200 dark:border-[#1E305C] bg-gray-50 dark:bg-[#0D1730] p-3 text-left hover:border-blue-500 transition-colors"
                >
                  <span className="text-xs font-bold text-gray-900 dark:text-white truncate w-full">{p.name}</span>
                  <span className="mt-0.5 text-[11px] text-gray-500 dark:text-slate-400">
                    {p.revision_count || 0} revision(s) · {p.length_unit}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

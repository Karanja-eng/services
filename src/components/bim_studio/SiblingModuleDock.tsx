import React, { useMemo, useState } from 'react';
import { CheckCircle2, Layers, Plus, Waves } from 'lucide-react';
import type { ModuleDefinition } from '../../bim/ModuleRegistry';
import { useActiveStorey, useBIMModel, useBIMStore, useSelection, useSite } from '../../bim/ProjectContext';
import { Commands, newId } from '../../bim/engine/bim-store';
import { applyDesignResultsCommand } from '../../bim/StructuralBridge';

interface SiblingModuleDockProps {
  moduleDef: ModuleDefinition;
  onStatusMessage?: (msg: string) => void;
  onSwitchWorkspaceTab?: (tab: 'plan' | '3d' | 'boq' | 'map') => void;
}

export default function SiblingModuleDock({
  moduleDef,
  onStatusMessage,
  onSwitchWorkspaceTab,
}: SiblingModuleDockProps) {
  const store = useBIMStore();
  const model = useBIMModel();
  const site = useSite();
  const [activeStoreyId] = useActiveStorey();
  const [selectedIds] = useSelection();

  // Shared compact calculator inputs (inputs left, results right)
  const [spanM, setSpanM] = useState(5.0);
  const [widthMm, setWidthMm] = useState(250);
  const [depthMm, setDepthMm] = useState(450);
  const [udlKNm, setUdlKNm] = useState(22);
  const [fcuMPa, setFcuMPa] = useState(30);
  const [fyMPa, setFyMPa] = useState(460);

  // Pool parametric inputs
  const [poolLen, setPoolLen] = useState(10);
  const [poolWid, setPoolWid] = useState(5);
  const [poolDepth, setPoolDepth] = useState(1.6);

  // Soil / foundation inputs
  const [bearingKPa, setBearingKPa] = useState(180);
  const [axialLoadKN, setAxialLoadKN] = useState(650);

  const selectedElement = useMemo(
    () => (selectedIds.length === 1 ? model.elements.find((e) => e.id === selectedIds[0]) ?? null : null),
    [model.elements, selectedIds],
  );

  // Live deterministic engineering calculations (BS 8110 / EN 1992 / BS 5950 / BS 8004)
  const calcResult = useMemo(() => {
    const M = (udlKNm * spanM * spanM) / 8;
    const V = (udlKNm * spanM) / 2;
    const b = Math.max(100, widthMm);
    const d = Math.max(150, depthMm - 40);
    const K = (M * 1e6) / (fcuMPa * b * d * d);
    const z = Math.min(0.95, 0.5 + Math.sqrt(Math.max(0.01, 0.25 - K / 0.9))) * d;
    const AsReq = (M * 1e6) / (0.87 * fyMPa * z);
    const util = Number(Math.min(1.5, Math.max(K / 0.156, V / (0.8 * Math.sqrt(fcuMPa) * b * d / 1000))).toFixed(2));
    const status: 'pass' | 'warning' | 'fail' = util > 1 ? 'fail' : util > 0.85 ? 'warning' : 'pass';
    const padSizeM = Math.sqrt(Math.max(0.5, axialLoadKN / Math.max(50, bearingKPa)));
    const poolVolM3 = poolLen * poolWid * poolDepth;
    const poolWallAreaM2 = 2 * (poolLen + poolWid) * poolDepth;
    return {
      M: Number(M.toFixed(1)),
      V: Number(V.toFixed(1)),
      K: Number(K.toFixed(3)),
      AsReq: Math.round(AsReq),
      util,
      status,
      padSizeM: Number(padSizeM.toFixed(2)),
      poolVolM3: Number(poolVolM3.toFixed(1)),
      poolWallAreaM2: Number(poolWallAreaM2.toFixed(1)),
    };
  }, [axialLoadKN, bearingKPa, depthMm, fcuMPa, fyMPa, poolDepth, poolLen, poolWid, spanM, udlKNm, widthMm]);

  const handleApplyToModel = () => {
    if (selectedElement && (selectedElement.kind === 'beam' || selectedElement.kind === 'column')) {
      store.execute(
        applyDesignResultsCommand(
          [
            {
              elementId: selectedElement.id,
              utilization: calcResult.util,
              status: calcResult.status,
              width: widthMm / 1000,
              depth: depthMm / 1000,
              rebarSummary: `${calcResult.AsReq} mm² (${moduleDef.id})`,
              maxDeflectionMm: Number((spanM * 1.1).toFixed(1)),
            },
          ],
          model,
          store.getVersion(),
          `Apply ${moduleDef.title} result`,
        ),
      );
      onStatusMessage?.(`Stored ${moduleDef.title} result on ${selectedElement.name}.`);
      return;
    }

    // No element selected -> create scratch BIM element in the shared BIMModel
    const storeyId = activeStoreyId || model.storeys[0]?.id || 'storey-1';
    const elId = newId(moduleDef.id);
    store.execute(
      Commands.addElement(
        {
          id: elId,
          kind: 'beam',
          name: `${moduleDef.id.toUpperCase()}-1`,
          discipline: 'structural',
          storeyId,
          layer: 'S-BEAM',
          material: moduleDef.id === 'steel' ? 'steel' : moduleDef.id === 'timber' ? 'timber' : 'concrete',
          ifcClass: 'IfcBeam',
          props: {
            design: {
              utilization: calcResult.util,
              status: calcResult.status,
              modelVersion: store.getVersion(),
              stale: false,
              rebarSummary: `${calcResult.AsReq} mm²`,
            },
          },
          confidence: 1,
          start: { x: 0, y: 0 },
          end: { x: spanM, y: 0 },
          width: widthMm / 1000,
          depth: depthMm / 1000,
          elevation: 3.0,
          topZ: 3.0,
          structural: true,
          profile: 'rect',
          flangeWidth: 0,
          flangeThickness: 0,
          webThickness: 0,
        },
        `Add ${moduleDef.id} scratch element`,
      ),
    );
    onStatusMessage?.(`Created ${moduleDef.id.toUpperCase()}-1 in shared BIMModel.`);
  };

  const handleGeneratePoolBIM = () => {
    const storeyId = activeStoreyId || model.storeys[0]?.id || 'storey-1';
    const outer = [
      { x: 0, y: 0 },
      { x: poolLen, y: 0 },
      { x: poolLen, y: poolWid },
      { x: 0, y: poolWid },
    ];
    store.execute(
      Commands.addElement(
        {
          id: newId('pool_slab'),
          kind: 'slab',
          name: `Pool Base (${poolLen}×${poolWid}m)`,
          discipline: 'structural',
          storeyId,
          layer: 'S-POOL',
          material: 'concrete',
          ifcClass: 'IfcSlab',
          props: { poolDepth, poolVolumeM3: calcResult.poolVolM3 },
          confidence: 1,
          boundary: outer,
          holes: [],
          thickness: 0.25,
          elevation: -poolDepth,
          topZ: -poolDepth,
          structural: true,
          slabType: 'foundation',
        },
        'Create parametric pool base',
      ),
    );
    store.execute(
      Commands.addElement(
        {
          id: newId('pool_wall'),
          kind: 'wall',
          name: `Pool Wall Perimeter (${poolDepth}m)`,
          discipline: 'structural',
          storeyId,
          layer: 'S-POOL',
          material: 'concrete',
          ifcClass: 'IfcWall',
          props: { waterRetaining: true, bs8007: true },
          confidence: 1,
          path: outer,
          closed: true,
          thickness: 0.25,
          height: poolDepth,
          baseOffset: -poolDepth,
          justification: 'center',
          function: 'retaining',
          finishes: [],
        },
        'Create parametric pool walls',
      ),
    );
    onStatusMessage?.(`Generated parametric ${poolLen}×${poolWid}×${poolDepth}m swimming pool in BIMModel.`);
    onSwitchWorkspaceTab?.('3d');
  };

  return (
    <div className="flex h-full flex-col bg-[#0f172a] text-slate-200 text-xs overflow-auto p-3" data-testid={`module-dock-${moduleDef.id}`}>
      <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-1.5">
        <div>
          <span className="font-bold text-sky-300">{moduleDef.title}</span>
          {moduleDef.standard && <span className="ml-2 text-[10px] text-slate-400">{moduleDef.standard}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          {moduleDef.id === 'site' && (
            <button
              type="button"
              onClick={() => onSwitchWorkspaceTab?.('map')}
              className="rounded bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white"
            >
              Open Map View
            </button>
          )}
          {moduleDef.id === 'pool' ? (
            <button
              type="button"
              onClick={handleGeneratePoolBIM}
              className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
              data-testid="generate-pool-btn"
            >
              <Waves size={12} /> Generate Pool BIM
            </button>
          ) : (
            <button
              type="button"
              onClick={handleApplyToModel}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
              data-testid="apply-module-design-btn"
            >
              <CheckCircle2 size={12} /> {selectedElement ? `Store on ${selectedElement.name}` : 'Create & Store in BIMModel'}
            </button>
          )}
        </div>
      </div>

      {/* Desktop-first 2-column horizontal layout: Inputs left, Results right */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="space-y-1.5 rounded border border-slate-800 bg-slate-900/60 p-2.5">
          <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Design Inputs</div>
          {moduleDef.id === 'pool' ? (
            <>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Length (m)</span>
                <input type="number" step="0.5" value={poolLen} onChange={(e) => setPoolLen(Number(e.target.value) || 10)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Width (m)</span>
                <input type="number" step="0.5" value={poolWid} onChange={(e) => setPoolWid(Number(e.target.value) || 5)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Depth (m)</span>
                <input type="number" step="0.1" value={poolDepth} onChange={(e) => setPoolDepth(Number(e.target.value) || 1.5)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
            </>
          ) : moduleDef.id === 'soil' || moduleDef.id === 'concrete_foundation' ? (
            <>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Allowable Bearing (kPa)</span>
                <input type="number" value={bearingKPa} onChange={(e) => setBearingKPa(Number(e.target.value) || 150)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Column Axial Load (kN)</span>
                <input type="number" value={axialLoadKN} onChange={(e) => setAxialLoadKN(Number(e.target.value) || 500)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <div className="text-[11px] text-slate-400 pt-1">
                Site Boreholes: {site?.geotech?.boreholes?.length ?? 0} · Soil Param Sets: {site?.geotech?.paramSets?.length ?? 0}
              </div>
            </>
          ) : (
            <>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Span / Height (m)</span>
                <input type="number" step="0.2" value={spanM} onChange={(e) => setSpanM(Number(e.target.value) || 4)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Section Width b (mm)</span>
                <input type="number" step="25" value={widthMm} onChange={(e) => setWidthMm(Number(e.target.value) || 250)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Section Depth h (mm)</span>
                <input type="number" step="25" value={depthMm} onChange={(e) => setDepthMm(Number(e.target.value) || 450)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Design UDL w (kN/m)</span>
                <input type="number" step="1" value={udlKNm} onChange={(e) => setUdlKNm(Number(e.target.value) || 20)} className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs" />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">fcu / fy (MPa)</span>
                <div className="flex gap-1">
                  <input type="number" value={fcuMPa} onChange={(e) => setFcuMPa(Number(e.target.value) || 30)} className="w-13 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs" />
                  <input type="number" value={fyMPa} onChange={(e) => setFyMPa(Number(e.target.value) || 460)} className="w-14 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs" />
                </div>
              </label>
            </>
          )}
        </div>

        <div className="space-y-2 rounded border border-slate-800 bg-slate-900/60 p-2.5">
          <div className="text-[10px] font-bold uppercase text-slate-400">Verification & Output</div>
          {moduleDef.id === 'pool' ? (
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Water Volume</div>
                <div className="font-mono text-sm font-bold text-sky-400">{calcResult.poolVolM3} m³</div>
              </div>
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Wall Area</div>
                <div className="font-mono text-sm font-bold text-emerald-400">{calcResult.poolWallAreaM2} m²</div>
              </div>
            </div>
          ) : moduleDef.id === 'soil' || moduleDef.id === 'concrete_foundation' ? (
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Min Square Pad</div>
                <div className="font-mono text-sm font-bold text-sky-400">{calcResult.padSizeM} × {calcResult.padSizeM} m</div>
              </div>
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Net Pressure</div>
                <div className="font-mono text-sm font-bold text-emerald-400">
                  {(axialLoadKN / (calcResult.padSizeM * calcResult.padSizeM)).toFixed(1)} kPa
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Design Moment M</div>
                <div className="font-mono text-sm font-bold text-sky-400">{calcResult.M} kNm</div>
              </div>
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Design Shear V</div>
                <div className="font-mono text-sm font-bold text-emerald-400">{calcResult.V} kN</div>
              </div>
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Required As</div>
                <div className="font-mono text-sm font-bold text-slate-100">{calcResult.AsReq} mm²</div>
              </div>
              <div className="rounded bg-slate-950/70 p-2">
                <div className="text-slate-400">Utilisation</div>
                <div className={`font-mono text-sm font-bold ${calcResult.status === 'fail' ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {Math.round(calcResult.util * 100)}% ({calcResult.status.toUpperCase()})
                </div>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2 text-[11px] text-slate-400 pt-1">
            <Layers size={12} />
            <span>
              {moduleDef.id === 'qs'
                ? 'BOQ items are live-linked to BIMModel elements.'
                : 'Shared BIMModel & ViewportHost active (no private canvas).'}
            </span>
          </div>
          {moduleDef.id === 'mep' && (
            <button
              type="button"
              onClick={() => {
                const storeyId = activeStoreyId || model.storeys[0]?.id || 'storey-1';
                store.execute(
                  Commands.addElement(
                    {
                      id: newId('mep'),
                      kind: 'mep_segment',
                      name: 'CW-Pipe-1',
                      discipline: 'mep',
                      storeyId,
                      layer: 'M-PIPE',
                      material: 'steel',
                      ifcClass: 'IfcFlowSegment',
                      props: {},
                      confidence: 1,
                      system: 'cold_water',
                      path: [{ x: 0, y: 1, z: 2.6 }, { x: 6, y: 1, z: 2.6 }],
                      section: { shape: 'round', diameter: 0.05 },
                      circuitId: null,
                    },
                    'Add MEP pipe segment',
                  ),
                );
                onStatusMessage?.('Added MEP cold water pipe segment to BIMModel.');
              }}
              className="inline-flex items-center gap-1 rounded bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white"
            >
              <Plus size={12} /> Add MEP Pipe Run
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

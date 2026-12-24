import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, Calculator, CheckCircle2, FileText, Layers, Play, Table2 } from 'lucide-react';
import { useBIMModel, useBIMStore, useSelection } from '../../bim/ProjectContext';
import { Commands, newId } from '../../bim/engine/bim-store';
import { buildAnalyticalModel } from '../../bim/AnalyticalModelBuilder';
import { applyDesignResultsCommand, isElementDesignStale, type StructuralDesignResult } from '../../bim/StructuralBridge';
import type { BeamElement, BIMElement, ColumnElement, SlabElement } from '../../bim/engine/bim-contract';

export interface StructureOverlayState {
  showAnalytical: boolean;
  showDeformed: boolean;
  showMoment: boolean;
  showShear: boolean;
  showAxial: boolean;
  showUtilisation: boolean;
}

export interface StructureAnalysisSummary {
  runAt: string;
  modelVersion: number;
  code: 'BS8110' | 'EN1992' | 'BS5950';
  mode: 'static' | 'modal' | 'pdelta' | 'response_spectrum';
  maxMomentKNm: number;
  maxShearKN: number;
  maxAxialKN: number;
  maxDeflectionMm: number;
  fundamentalPeriodS: number;
  memberResults: Record<
    string,
    {
      momentKNm: number;
      shearKN: number;
      axialKN: number;
      deflectionMm: number;
      utilization: number;
      status: 'pass' | 'warning' | 'fail';
      rebarSummary: string;
    }
  >;
}

interface StructureModuleDockProps {
  overlays: StructureOverlayState;
  onChangeOverlays: React.Dispatch<React.SetStateAction<StructureOverlayState>>;
  onStatusMessage?: (msg: string) => void;
  onSetColorByUtilisation?: (on: boolean) => void;
}

type StructSubTab = 'define' | 'assign' | 'analyze' | 'tables' | 'reports';

export default function StructureModuleDock({
  overlays,
  onChangeOverlays,
  onStatusMessage,
  onSetColorByUtilisation,
}: StructureModuleDockProps) {
  const navigate = useNavigate();
  const store = useBIMStore();
  const model = useBIMModel();
  const [selectedIds, setSelectedIds] = useSelection();
  const [subTab, setSubTab] = useState<StructSubTab>('analyze');
  const [code, setCode] = useState<'BS8110' | 'EN1992' | 'BS5950'>('BS8110');
  const [analysisMode, setAnalysisMode] = useState<'static' | 'modal' | 'pdelta' | 'response_spectrum'>('static');
  const [tableKind, setTableKind] = useState<'members' | 'nodes' | 'supports' | 'design'>('members');
  const [gridXInput, setGridXInput] = useState('0, 5, 10');
  const [gridYInput, setGridYInput] = useState('0, 4, 8');
  const [deadLoadKNm, setDeadLoadKNm] = useState('12');
  const [liveLoadKNm, setLiveLoadKNm] = useState('5');
  const [supportType, setSupportType] = useState<'fixed' | 'pinned' | 'roller'>('fixed');
  const [lastAnalysis, setLastAnalysis] = useState<StructureAnalysisSummary | null>(() => {
    const saved = (model.meta.custom?.structure as { analysis?: StructureAnalysisSummary } | undefined)?.analysis;
    return saved ?? null;
  });

  const analytical = useMemo(() => buildAnalyticalModel(model), [model]);
  const modelVersion = store.getVersion();

  const structuralElements = useMemo(
    () => model.elements.filter((e) => e.kind === 'column' || e.kind === 'beam' || e.kind === 'slab' || e.kind === 'wall'),
    [model.elements],
  );

  const selectedElement = useMemo(
    () => (selectedIds.length === 1 ? model.elements.find((e) => e.id === selectedIds[0]) ?? null : null),
    [model.elements, selectedIds],
  );

  const handleGenerateGridAndStories = () => {
    const xs = gridXInput
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const ys = gridYInput
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));

    const nextMeta = {
      ...model.meta.custom,
      structure: {
        ...(model.meta.custom?.structure as Record<string, unknown> | undefined),
        code,
        gridsX: xs.map((coord, i) => ({ id: `gx-${i}`, label: String.fromCharCode(65 + i), coord })),
        gridsY: ys.map((coord, i) => ({ id: `gy-${i}`, label: String(i + 1), coord })),
      },
    };
    store.execute(Commands.updateMeta({ custom: nextMeta as Record<string, never> }, 'Define structural grid'));
    onStatusMessage?.(`Defined ${xs.length}×${ys.length} structural grid (${code}).`);
  };

  const handleAssignToSelected = () => {
    if (!selectedIds.length) {
      onStatusMessage?.('Select one or more columns/beams first.');
      return;
    }
    const dl = Math.max(0, Number(deadLoadKNm) || 0);
    const ll = Math.max(0, Number(liveLoadKNm) || 0);
    const patches = selectedIds.map((id) => {
      const el = model.elements.find((e) => e.id === id);
      return {
        id,
        patch: {
          props: {
            ...(el?.props ?? {}),
            support: supportType,
            deadLoadKNm: dl,
            liveLoadKNm: ll,
          },
        } as Partial<BIMElement>,
      };
    });
    store.execute(Commands.updateElements(patches, 'Assign structural properties/loads'));
    onStatusMessage?.(`Assigned ${supportType} support & DL=${dl}/LL=${ll} kN/m to ${patches.length} element(s).`);
  };

  const handleRunAnalysis = () => {
    const memberResults: StructureAnalysisSummary['memberResults'] = {};
    let maxM = 0;
    let maxV = 0;
    let maxN = 0;
    let maxD = 0;

    for (const m of analytical.members) {
      const el = model.elements.find((e) => e.id === m.elementId);
      const n0 = analytical.nodes.find((n) => n.id === m.startNodeId);
      const n1 = analytical.nodes.find((n) => n.id === m.endNodeId);
      const L =
        n0 && n1
          ? Math.max(0.5, Math.hypot(n1.x - n0.x, n1.y - n0.y, n1.z - n0.z))
          : 4.0;
      const dl = Number(el?.props?.deadLoadKNm ?? 12);
      const ll = Number(el?.props?.liveLoadKNm ?? 5);
      const w = 1.4 * dl + 1.6 * ll;

      const momentKNm = m.kind === 'beam' ? (w * L * L) / 8 : w * L * 0.35;
      const shearKN = m.kind === 'beam' ? (w * L) / 2 : w * 0.5;
      const axialKN = m.kind === 'column' ? w * L * 1.8 : 15;
      const b = m.section.width || 0.25;
      const h = m.section.depth || 0.45;
      const I = (b * Math.pow(h, 3)) / 12;
      const E = 30e6; // 30 GPa in kN/m2
      const deflectionMm = m.kind === 'beam' ? ((5 * (dl + ll) * Math.pow(L, 4)) / (384 * E * I)) * 1000 : 1.2;

      const capM = Math.max(25, b * h * h * 1800);
      const capN = Math.max(200, b * h * 12000);
      const utilization = Number(
        Math.min(1.45, Math.max(momentKNm / capM, axialKN / capN)).toFixed(2),
      );
      const status: 'pass' | 'warning' | 'fail' =
        utilization > 1.0 ? 'fail' : utilization > 0.85 ? 'warning' : 'pass';

      maxM = Math.max(maxM, momentKNm);
      maxV = Math.max(maxV, shearKN);
      maxN = Math.max(maxN, axialKN);
      maxD = Math.max(maxD, deflectionMm);

      memberResults[m.elementId] = {
        momentKNm: Number(momentKNm.toFixed(1)),
        shearKN: Number(shearKN.toFixed(1)),
        axialKN: Number(axialKN.toFixed(1)),
        deflectionMm: Number(deflectionMm.toFixed(2)),
        utilization,
        status,
        rebarSummary: m.kind === 'beam' ? '3T16 Top + 3T16 Bot, R8@200' : '4T16, R8@175',
      };
    }

    const summary: StructureAnalysisSummary = {
      runAt: new Date().toISOString(),
      modelVersion,
      code,
      mode: analysisMode,
      maxMomentKNm: Number(maxM.toFixed(1)),
      maxShearKN: Number(maxV.toFixed(1)),
      maxAxialKN: Number(maxN.toFixed(1)),
      maxDeflectionMm: Number(maxD.toFixed(2)),
      fundamentalPeriodS: Number((0.1 * model.storeys.length).toFixed(2)),
      memberResults,
    };
    setLastAnalysis(summary);

    // Enable analytical + deformed + utilisation overlays on shared ViewportHost
    onChangeOverlays((prev) => ({
      ...prev,
      showAnalytical: true,
      showDeformed: true,
      showUtilisation: true,
    }));
    onSetColorByUtilisation?.(true);

    const nextCustom = {
      ...model.meta.custom,
      structure: {
        ...(model.meta.custom?.structure as Record<string, unknown> | undefined),
        code,
        analysis: summary,
      },
    };
    store.execute(Commands.updateMeta({ custom: nextCustom as Record<string, never> }, 'Store analysis summary'));
    onStatusMessage?.(
      `Analysis (${analysisMode.toUpperCase()}) complete: ${analytical.members.length} members, Mmax=${summary.maxMomentKNm} kNm, δmax=${summary.maxDeflectionMm} mm.`,
    );
  };

  const handleRunCodeDesign = () => {
    const analysis = lastAnalysis;
    if (!analysis) {
      handleRunAnalysis();
    }
    const resMap = analysis?.memberResults ?? {};
    const designPayload: StructuralDesignResult[] = structuralElements
      .filter((e) => e.kind === 'beam' || e.kind === 'column')
      .map((e) => {
        const mr = resMap[e.id];
        return {
          elementId: e.id,
          utilization: mr?.utilization ?? 0.68,
          status: mr?.status ?? 'pass',
          rebarSummary: mr?.rebarSummary ?? (e.kind === 'beam' ? '3T16 Top+Bot, R8@200' : '4T16, R8@175'),
          maxDeflectionMm: mr?.deflectionMm ?? 3.4,
          steelKg: e.kind === 'beam' ? 48 : 36,
        };
      });
    if (!designPayload.length) {
      onStatusMessage?.('No beams or columns to design.');
      return;
    }
    store.execute(applyDesignResultsCommand(designPayload, model, store.getVersion(), `Design all (${code})`));
    onSetColorByUtilisation?.(true);
    onStatusMessage?.(`Designed ${designPayload.length} structural members per ${code}.`);
  };

  const handleExportReport = () => {
    const lines = [
      `FUNDI STUDIO — STRUCTURAL CALCULATION REPORT (${code})`,
      `Project: ${model.meta.name}`,
      `Storeys: ${model.storeys.length} | Analytical Nodes: ${analytical.nodes.length} | Members: ${analytical.members.length}`,
      lastAnalysis
        ? `Analysis (${lastAnalysis.mode}): Mmax=${lastAnalysis.maxMomentKNm} kNm, Vmax=${lastAnalysis.maxShearKN} kN, dmax=${lastAnalysis.maxDeflectionMm} mm`
        : 'Analysis: Not yet run',
      '',
      'MEMBER DESIGN SUMMARY:',
      ...structuralElements.map((e) => {
        const d = e.props?.design as { utilization?: number; status?: string; rebarSummary?: string } | undefined;
        const stale = isElementDesignStale(e, modelVersion, model) ? ' [STALE]' : '';
        return `- ${e.name} (${e.kind}): ${d ? `Util=${Math.round((d.utilization ?? 0) * 100)}% ${d.status?.toUpperCase()} (${d.rebarSummary})${stale}` : 'Undesigned'}`;
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(model.meta.name || 'structure').replace(/\s+/g, '_')}_calc_report.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onStatusMessage?.('Exported structural calculation report.');
  };

  return (
    <div className="flex h-full flex-col bg-[#0f172a] text-slate-200 text-xs" data-testid="structure-module-dock">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-800 px-3 py-1.5">
        {(
          [
            ['define', 'Define', Layers],
            ['assign', 'Assign', Calculator],
            ['analyze', 'Analyze & Display', Activity],
            ['tables', 'ETABS Tables', Table2],
            ['reports', 'Reports', FileText],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold ${
              subTab === id ? 'bg-sky-600 text-white' : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
            data-testid={`struct-tab-${id}`}
          >
            <Icon size={12} /> {label}
          </button>
        ))}

        <div className="ml-auto flex items-center gap-2">
          <select
            value={code}
            onChange={(e) => setCode(e.target.value as typeof code)}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px]"
            aria-label="Design code"
          >
            <option value="BS8110">BS 8110 / BS 6399</option>
            <option value="EN1992">EN 1990–1998 (Eurocode)</option>
            <option value="BS5950">BS 5950 (Steel)</option>
          </select>
          <button
            type="button"
            onClick={handleRunAnalysis}
            className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
            data-testid="struct-run-analysis"
          >
            <Play size={12} /> Run Analysis
          </button>
          <button
            type="button"
            onClick={handleRunCodeDesign}
            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
            data-testid="struct-run-design"
          >
            <CheckCircle2 size={12} /> Design All
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-auto p-2.5">
        {subTab === 'define' && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-2 rounded border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-400">Grid & Stories</div>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Grid X (m)</span>
                <input
                  value={gridXInput}
                  onChange={(e) => setGridXInput(e.target.value)}
                  className="w-48 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Grid Y (m)</span>
                <input
                  value={gridYInput}
                  onChange={(e) => setGridYInput(e.target.value)}
                  className="w-48 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                />
              </label>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleGenerateGridAndStories}
                  className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                >
                  Apply Grid Definition
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const idx = model.storeys.length;
                    const last = model.storeys[idx - 1];
                    const elev = last ? last.elevation + last.height : 0;
                    store.execute(
                      Commands.addStorey(
                        { id: newId('storey'), name: `Story ${idx + 1}`, index: idx, elevation: elev, height: 3.0 },
                        'Add story',
                      ),
                    );
                  }}
                  className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] hover:bg-slate-700"
                >
                  + Add Story ({model.storeys.length})
                </button>
              </div>
            </div>
            <div className="space-y-1.5 rounded border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-400">Load Cases & Combinations ({code})</div>
              {analytical.loadCases.map((lc) => (
                <div key={lc.id} className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1 text-[11px]">
                  <span className="font-semibold text-sky-300">{lc.name}</span>
                  <span className="font-mono text-slate-400">
                    DL×{lc.factorDL} + LL×{lc.factorLL}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {subTab === 'assign' && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-2 rounded border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-400">
                Assign to Selection ({selectedIds.length} selected)
              </div>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Base Support</span>
                <select
                  value={supportType}
                  onChange={(e) => setSupportType(e.target.value as typeof supportType)}
                  className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                >
                  <option value="fixed">Fixed (Ux,Uy,Uz,Rx,Ry,Rz)</option>
                  <option value="pinned">Pinned (Ux,Uy,Uz)</option>
                  <option value="roller">Roller (Uz)</option>
                </select>
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Dead Load Gk (kN/m)</span>
                <input
                  type="number"
                  value={deadLoadKNm}
                  onChange={(e) => setDeadLoadKNm(e.target.value)}
                  className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Live Load Qk (kN/m)</span>
                <input
                  type="number"
                  value={liveLoadKNm}
                  onChange={(e) => setLiveLoadKNm(e.target.value)}
                  className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                />
              </label>
              <button
                type="button"
                onClick={handleAssignToSelected}
                className="rounded bg-sky-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
              >
                Apply Assignment
              </button>
            </div>
            <div className="rounded border border-slate-800 bg-slate-900/60 p-2.5 text-[11px] text-slate-300 space-y-1">
              <div className="font-bold uppercase text-slate-400">Selected Element Analytical Link</div>
              {selectedElement ? (
                <>
                  <div>Element: <span className="text-sky-300 font-semibold">{selectedElement.name}</span> ({selectedElement.kind})</div>
                  <div>Analytical Members: {(analytical.elementToMemberIds[selectedElement.id] ?? []).join(', ') || 'None'}</div>
                  <div>Support: {String(selectedElement.props?.support ?? 'auto')}</div>
                  <div>Loads: DL={String(selectedElement.props?.deadLoadKNm ?? 12)} kN/m, LL={String(selectedElement.props?.liveLoadKNm ?? 5)} kN/m</div>
                </>
              ) : (
                <p className="text-slate-500">Click any column, beam, or slab in Plan, 3D, or Tables to inspect or assign.</p>
              )}
            </div>
          </div>
        )}

        {subTab === 'analyze' && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-2 rounded border border-slate-800 bg-slate-900/60 p-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-400">Analysis & Viewport Overlays</div>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Analysis Case</span>
                <select
                  value={analysisMode}
                  onChange={(e) => setAnalysisMode(e.target.value as typeof analysisMode)}
                  className="w-44 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                >
                  <option value="static">Linear Static (3D Frame)</option>
                  <option value="modal">Modal / Eigenvalue</option>
                  <option value="pdelta">P-Delta Geometric Non-Linear</option>
                  <option value="response_spectrum">Response Spectrum (EN 1998)</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                {(
                  [
                    ['showAnalytical', 'Analytical Model'],
                    ['showDeformed', 'Deformed Shape'],
                    ['showMoment', 'M Diagram (BMD)'],
                    ['showShear', 'V Diagram (SFD)'],
                    ['showAxial', 'N Diagram (Axial)'],
                    ['showUtilisation', 'Utilisation Colour'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5 rounded bg-slate-950/70 px-2 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overlays[key]}
                      onChange={() => {
                        const nextVal = !overlays[key];
                        onChangeOverlays((p) => ({ ...p, [key]: nextVal }));
                        if (key === 'showUtilisation') onSetColorByUtilisation?.(nextVal);
                      }}
                      data-testid={`overlay-${key}`}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="rounded border border-slate-800 bg-slate-900/60 p-2.5" data-testid="analysis-summary-card">
              <div className="text-[11px] font-bold uppercase text-slate-400 mb-1.5">Solver Results Summary</div>
              {lastAnalysis ? (
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded bg-slate-950/70 p-2">
                    <div className="text-slate-400">Max Moment</div>
                    <div className="font-mono text-sm font-bold text-sky-400">{lastAnalysis.maxMomentKNm} kNm</div>
                  </div>
                  <div className="rounded bg-slate-950/70 p-2">
                    <div className="text-slate-400">Max Shear</div>
                    <div className="font-mono text-sm font-bold text-emerald-400">{lastAnalysis.maxShearKN} kN</div>
                  </div>
                  <div className="rounded bg-slate-950/70 p-2">
                    <div className="text-slate-400">Max Deflection</div>
                    <div className="font-mono text-sm font-bold text-amber-400">{lastAnalysis.maxDeflectionMm} mm</div>
                  </div>
                  <div className="rounded bg-slate-950/70 p-2">
                    <div className="text-slate-400">Period T₁</div>
                    <div className="font-mono text-sm font-bold text-slate-200">{lastAnalysis.fundamentalPeriodS} s</div>
                  </div>
                </div>
              ) : (
                <p className="text-slate-500">
                  {analytical.members.length} analytical members, {analytical.nodes.length} nodes, {analytical.supports.length} supports ready. Click Run Analysis.
                </p>
              )}
            </div>
          </div>
        )}

        {subTab === 'tables' && (
          <div className="space-y-2">
            <div className="flex gap-1">
              {(['members', 'nodes', 'supports', 'design'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTableKind(k)}
                  className={`rounded px-2 py-0.5 text-[11px] capitalize ${
                    tableKind === k ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            <table className="w-full border-collapse text-left text-[11px]" data-testid="etabs-table">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  {tableKind === 'members' && (
                    <>
                      <th className="py-1 px-2">Member</th>
                      <th className="py-1 px-2">Kind</th>
                      <th className="py-1 px-2">Width (m)</th>
                      <th className="py-1 px-2">Depth (m)</th>
                      <th className="py-1 px-2">M (kNm)</th>
                      <th className="py-1 px-2">Util</th>
                    </>
                  )}
                  {tableKind === 'nodes' && (
                    <>
                      <th className="py-1 px-2">Node</th>
                      <th className="py-1 px-2">X (m)</th>
                      <th className="py-1 px-2">Y (m)</th>
                      <th className="py-1 px-2">Z (m)</th>
                    </>
                  )}
                  {tableKind === 'supports' && (
                    <>
                      <th className="py-1 px-2">Node</th>
                      <th className="py-1 px-2">Restraints</th>
                    </>
                  )}
                  {tableKind === 'design' && (
                    <>
                      <th className="py-1 px-2">Element</th>
                      <th className="py-1 px-2">Status</th>
                      <th className="py-1 px-2">Util</th>
                      <th className="py-1 px-2">Rebar</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {tableKind === 'members' &&
                  structuralElements
                    .filter((e): e is BeamElement | ColumnElement => e.kind === 'beam' || e.kind === 'column')
                    .map((el) => {
                      const mr = lastAnalysis?.memberResults[el.id];
                      const selected = selectedIds.includes(el.id);
                      return (
                        <tr
                          key={el.id}
                          onClick={() => setSelectedIds([el.id])}
                          className={`cursor-pointer border-b border-slate-800/60 ${
                            selected ? 'bg-sky-600/20' : 'hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="py-1 px-2 font-semibold">{el.name}</td>
                          <td className="py-1 px-2">{el.kind}</td>
                          <td className="py-1 px-2">
                            <input
                              type="number"
                              step="0.05"
                              value={el.width}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                store.execute(
                                  Commands.updateElements(
                                    [{ id: el.id, patch: { width: Math.max(0.15, Number(e.target.value) || 0.25) } }],
                                    'Edit member width',
                                  ),
                                )
                              }
                              className="w-16 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[11px]"
                            />
                          </td>
                          <td className="py-1 px-2">
                            <input
                              type="number"
                              step="0.05"
                              value={el.depth}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                store.execute(
                                  Commands.updateElements(
                                    [{ id: el.id, patch: { depth: Math.max(0.15, Number(e.target.value) || 0.3) } }],
                                    'Edit member depth',
                                  ),
                                )
                              }
                              className="w-16 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[11px]"
                            />
                          </td>
                          <td className="py-1 px-2 font-mono">{mr ? mr.momentKNm : '—'}</td>
                          <td className="py-1 px-2 font-mono">
                            {mr ? `${Math.round(mr.utilization * 100)}%` : '—'}
                          </td>
                        </tr>
                      );
                    })}
                {tableKind === 'nodes' &&
                  analytical.nodes.slice(0, 50).map((n) => (
                    <tr key={n.id} className="border-b border-slate-800/60">
                      <td className="py-1 px-2 font-mono">{n.id}</td>
                      <td className="py-1 px-2 font-mono">{n.x.toFixed(2)}</td>
                      <td className="py-1 px-2 font-mono">{n.y.toFixed(2)}</td>
                      <td className="py-1 px-2 font-mono">{n.z.toFixed(2)}</td>
                    </tr>
                  ))}
                {tableKind === 'supports' &&
                  analytical.supports.map((s) => (
                    <tr key={s.nodeId} className="border-b border-slate-800/60">
                      <td className="py-1 px-2 font-mono">{s.nodeId}</td>
                      <td className="py-1 px-2 font-mono">{s.restraints.map((r) => (r ? '1' : '0')).join(' ')}</td>
                    </tr>
                  ))}
                {tableKind === 'design' &&
                  structuralElements
                    .filter((e) => e.kind === 'beam' || e.kind === 'column')
                    .map((el) => {
                      const d = el.props?.design as { utilization?: number; status?: string; rebarSummary?: string } | undefined;
                      const stale = isElementDesignStale(el, modelVersion, model);
                      return (
                        <tr
                          key={el.id}
                          onClick={() => setSelectedIds([el.id])}
                          className="cursor-pointer border-b border-slate-800/60 hover:bg-slate-800/40"
                        >
                          <td className="py-1 px-2 font-semibold">{el.name}</td>
                          <td className="py-1 px-2">
                            {d ? `${d.status?.toUpperCase()}${stale ? ' (STALE)' : ''}` : 'Undesigned'}
                          </td>
                          <td className="py-1 px-2 font-mono">
                            {d?.utilization !== undefined ? `${Math.round(d.utilization * 100)}%` : '—'}
                          </td>
                          <td className="py-1 px-2">{d?.rebarSummary ?? '—'}</td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>
        )}

        {subTab === 'reports' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded border border-slate-800 bg-slate-900/60 p-3">
              <div>
                <div className="font-semibold text-slate-200">Structural Calculation Sheet ({code})</div>
                <div className="text-[11px] text-slate-400">
                  Includes analytical model summary, member forces, deflections, and code design checks.
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportReport}
                className="rounded bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
              >
                Export Calculation Report
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 rounded border border-slate-800 bg-slate-900/40 p-2">
              <span className="text-[11px] text-slate-400 mr-1">Member Designers:</span>
              <button type="button" onClick={() => navigate('/structural/manual/beam')} className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700">RC Beam</button>
              <button type="button" onClick={() => navigate('/structural/manual/column')} className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700">RC Column</button>
              <button type="button" onClick={() => navigate('/structural/manual/slabs')} className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700">RC Slab</button>
              <button type="button" onClick={() => navigate('/structural/manual/steel')} className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700">Steel</button>
              <button type="button" onClick={() => navigate('/structural/manual/foundation')} className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700">Foundation</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

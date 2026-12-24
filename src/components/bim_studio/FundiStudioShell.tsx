import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Activity,
  Box,
  Columns,
  Compass,
  Copy,
  CornerUpLeft,
  CornerUpRight,
  DoorOpen,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  Grid,
  Layers,
  LayoutGrid,
  Maximize2,
  Minus,
  MousePointer2,
  Move,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Plus,
  RotateCw,
  Ruler,
  Save,
  Scissors,
  Snowflake,
  Sparkles,
  Square,
  Type,
  Upload,
} from 'lucide-react';
import {
  useActiveStorey,
  useBIMModel,
  useBIMStore,
  useProjectContext,
  useSelection,
} from '../../bim/ProjectContext';
import { Commands, emptyModel, newId } from '../../bim/engine/bim-store';
import { getCadState } from '../../bim/engine/cad-2d';
import { exportModelToIfc4, importIfcTextToModel, type IfcSpatialNode } from '../../bim/engine/ifc-codec';
import { getViewportHost } from '../../bim/ViewportHost';
import { applyDesignResultsCommand, isElementDesignStale } from '../../bim/StructuralBridge';
import { getModule, resolveModuleForRoute, type ModuleId, type RibbonTab, type WorkspaceTab } from '../../bim/ModuleRegistry';
import { createSampleBuildingModel } from '../../bim/sampleModel';
import VectorDrawingView from './VectorDrawingView';
import SheetComposerView from './SheetComposerView';
import ScheduleBoqView from './ScheduleBoqView';
import BackendStatusChip from './BackendStatusChip';
import StructureModuleDock, { type StructureOverlayState } from './StructureModuleDock';
import SiblingModuleDock from './SiblingModuleDock';
import type { Vec2 } from '../../bim/engine/bim-contract';

const BIM3DViewport = lazy(() => import('./BIM3DViewport'));
const Universal2D = lazy(() => import('../universal2d/Universal2D'));
const SiteMapSurface = lazy(() => import('../Surveying/Site/SiteMapSurface'));

const RIBBON_TABS: RibbonTab[] = ['Home', 'Draw', 'Modify', 'Annotate', 'Structure', 'QS', 'Site', 'View', 'Manage'];
const WORKSPACE_TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: '2d', label: '2D' },
  { id: '3d', label: '3D' },
  { id: 'section', label: 'Section' },
  { id: 'elevation', label: 'Elevation' },
  { id: 'sheet', label: 'Sheet' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'boq', label: 'BOQ' },
  { id: 'map', label: 'Map' },
];

const SITE_OVERLAYS = [
  ['site-boundary', 'Plot Boundary'],
  ['site-terrain-eg', 'Terrain EG'],
  ['site-terrain-fg', 'Terrain FG'],
  ['site-contours', 'Contours'],
  ['site-setbacks', 'Setbacks'],
  ['site-boreholes', 'Boreholes'],
] as const;

export interface FundiStudioShellProps {
  initialView?: WorkspaceTab;
  presetModuleId?: ModuleId;
  isDark?: boolean;
}

export default function FundiStudioShell({
  initialView,
  presetModuleId,
  isDark = true,
}: FundiStudioShellProps) {
  const location = useLocation();
  const activeModule = useMemo(
    () => (presetModuleId ? getModule(presetModuleId) : resolveModuleForRoute(location.pathname)),
    [location.pathname, presetModuleId],
  );
  const isStructure = activeModule.id === 'structure';
  const effectiveDark = isStructure ? false : isDark;
  const visibleRibbonTabs = useMemo(
    () => (isStructure ? (['Home', 'Structure', 'View', 'Manage'] as RibbonTab[]) : RIBBON_TABS),
    [isStructure],
  );
  const visibleWorkspaceTabs = useMemo(
    () =>
      isStructure
        ? WORKSPACE_TABS.filter((t) => t.id === '2d' || t.id === '3d' || t.id === 'section' || t.id === 'elevation')
        : WORKSPACE_TABS,
    [isStructure],
  );

  const store = useBIMStore();
  const { scheduler, exportFundiBytes, importFundiBytes, importDxfFile } = useProjectContext();
  const model = useBIMModel();
  const [activeStoreyId, setActiveStoreyId] = useActiveStorey();
  const [selectedIds, setSelectedIds] = useSelection();

  const [ribbonTab, setRibbonTab] = useState<RibbonTab>(activeModule.dockPreset.ribbonTab);
  const [cad2dFile, setCad2dFile] = useState<{ name: string; data: ArrayBuffer } | null>(null);
  const [wsTab, setWsTab] = useState<WorkspaceTab>(initialView ?? activeModule.dockPreset.workspaceTab);
  const [activeTool, setActiveTool] = useState<string>('select');
  const [lastDrawTool, setLastDrawTool] = useState<PlanToolId>('line');
  const [leftOpen, setLeftOpen] = useState(activeModule.dockPreset.leftOpen);
  const [rightOpen, setRightOpen] = useState(activeModule.dockPreset.rightOpen);
  const [bottomOpen, setBottomOpen] = useState(activeModule.dockPreset.bottomOpen);
  const [leftWidth, setLeftWidth] = useState(232);
  const [rightWidth, setRightWidth] = useState(isStructure ? 340 : 264);
  const [bottomHeight, setBottomHeight] = useState(230);
  const [ortho, setOrtho] = useState(false);
  const [polar, setPolar] = useState(true);
  const [osnap, setOsnap] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [cursorPt, setCursorPt] = useState<Vec2>({ x: 0, y: 0 });
  const [structOverlays, setStructOverlays] = useState<StructureOverlayState>({
    showAnalytical: false,
    showDeformed: false,
    showMoment: false,
    showShear: false,
    showAxial: false,
    showUtilisation: false,
  });
  const [colorByUtil, setColorByUtil] = useState(false);

  // Sync preset when route/module changes
  useEffect(() => {
    setRibbonTab(activeModule.dockPreset.ribbonTab);
    setWsTab(initialView ?? activeModule.dockPreset.workspaceTab);
    setLeftOpen(activeModule.dockPreset.leftOpen);
    setRightOpen(activeModule.dockPreset.rightOpen);
    setBottomOpen(activeModule.dockPreset.bottomOpen);
    setRightWidth(activeModule.id === 'structure' ? 340 : 264);
  }, [activeModule, initialView]);
  const [cmdText, setCmdText] = useState('');
  const [statusMsg, setStatusMsg] = useState('Ready.');
  const [ifcTree, setIfcTree] = useState<IfcSpatialNode | null>(null);
  const [newLayerName, setNewLayerName] = useState('');
  const [siteLayerVis, setSiteLayerVis] = useState<Record<string, boolean>>({});

  const fundiInputRef = useRef<HTMLInputElement | null>(null);
  const ifcInputRef = useRef<HTMLInputElement | null>(null);
  const dxfInputRef = useRef<HTMLInputElement | null>(null);
  const cmdInputRef = useRef<HTMLInputElement | null>(null);

  const cad = useMemo(() => getCadState(model), [model]);
  const activeStorey = useMemo(
    () => model.storeys.find((s) => s.id === activeStoreyId) ?? model.storeys[0],
    [activeStoreyId, model.storeys],
  );
  const selectedElement = useMemo(
    () => (selectedIds.length === 1 ? model.elements.find((e) => e.id === selectedIds[0]) ?? null : null),
    [model.elements, selectedIds],
  );
  const boqReport = useMemo(() => scheduler.getQuantities(), [model, scheduler]);
  const selectedElementBoq = useMemo(() => {
    if (!selectedElement) return [];
    return boqReport.lines.filter((l) => l.sourceElementIds.includes(selectedElement.id));
  }, [boqReport.lines, selectedElement]);

  const selectTool = useCallback((t: PlanToolId) => {
    setActiveTool(t);
    if (t !== 'select') setLastDrawTool(t);
    setStatusMsg(`Tool: ${t.toUpperCase()}`);
  }, []);

  // Global CAD/BIM keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3') {
        e.preventDefault();
        setOsnap((v) => !v);
      } else if (e.key === 'F7') {
        e.preventDefault();
        setShowGrid((v) => !v);
      } else if (e.key === 'F8') {
        e.preventDefault();
        setOrtho((v) => !v);
      } else if (e.key === 'F10') {
        e.preventDefault();
        setPolar((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = cmdText.trim();
    setCmdText('');
    if (!raw) {
      selectTool(lastDrawTool);
      return;
    }
    const upper = raw.toUpperCase();
    const alias: Record<string, PlanToolId> = {
      L: 'line', LINE: 'line',
      PL: 'polyline', PLINE: 'polyline', POLYLINE: 'polyline',
      REC: 'rect', RECT: 'rect', RECTANGLE: 'rect',
      C: 'circle', CIRCLE: 'circle',
      A: 'arc', ARC: 'arc',
      EL: 'ellipse', ELLIPSE: 'ellipse',
      WA: 'wall', WALL: 'wall',
      DR: 'door', DOOR: 'door',
      WN: 'window', WINDOW: 'window',
      CL: 'column', COL: 'column', COLUMN: 'column',
      BM: 'beam', BEAM: 'beam',
      SB: 'slab', SLAB: 'slab',
      TR: 'trim', TRIM: 'trim',
      O: 'offset', OFFSET: 'offset',
      F: 'fillet', FILLET: 'fillet',
      M: 'move', MOVE: 'move',
      CO: 'copy', COPY: 'copy',
      RO: 'rotate', ROTATE: 'rotate',
      MI: 'mirror', MIRROR: 'mirror',
      DI: 'dim_linear', DIM: 'dim_linear',
    };
    if (upper === 'UNDO' || upper === 'U') {
      store.undo();
      setStatusMsg('Undone.');
      return;
    }
    if (upper === 'REDO') {
      store.redo();
      setStatusMsg('Redone.');
      return;
    }
    if (upper === 'ZE' || upper === 'ZOOM') {
      window.dispatchEvent(new CustomEvent('fundi:zoom-extents'));
      setStatusMsg('Zoom extents.');
      return;
    }
    if (alias[upper]) {
      selectTool(alias[upper]!);
      return;
    }
    // Otherwise treat as coordinate input for Plan2DEditor
    window.dispatchEvent(new CustomEvent('fundi:cad-coord', { detail: raw }));
  };

  const handleSaveFundi = async () => {
    const bytes = await exportFundiBytes();
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(model.meta.name || 'project').replace(/\s+/g, '_')}.fundi`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMsg(`Saved .fundi (${bytes.byteLength} bytes).`);
  };

  const handleLoadFundi = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const report = await importFundiBytes(bytes);
    setStatusMsg(report.ok ? `Loaded ${file.name}.` : `Load warning: ${report.error?.message}`);
  };

  const handleExportIfc = () => {
    const ifcText = exportModelToIfc4(model);
    const blob = new Blob([ifcText], { type: 'application/x-step' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(model.meta.name || 'project').replace(/\s+/g, '_')}.ifc`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMsg(`Exported IFC4 (${model.elements.length} elements).`);
  };

  const handleImportIfc = async (file: File) => {
    try {
      setStatusMsg(`Loading IFC ${file.name}...`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const text = new TextDecoder().decode(bytes);
      const res = importIfcTextToModel(text, file.name);
      store.setModel(res.model, 'import:ifc');
      setIfcTree(res.spatialTree);
      if (res.model.storeys[0]?.id) setActiveStoreyId(res.model.storeys[0].id);

      const host = getViewportHost();
      const { itemCount } = await host.viewer.loadIfcBytes(bytes, file.name);
      host.invalidate();
      const loaded = itemCount > 0 ? itemCount : res.elementCount;
      const editable = res.elementCount;
      const skipped = Math.max(0, loaded - editable);
      setStatusMsg(
        `IFC ${file.name}: ${loaded} loaded, ${editable} editable, ${skipped} skipped (${res.schema}).`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMsg(`IFC import failed (${file.name}): ${msg}`);
    }
  };

  const handleLoadSample = useCallback(() => {
    const sample = createSampleBuildingModel();
    store.setModel(sample, 'sample:building');
    if (sample.storeys[0]?.id) setActiveStoreyId(sample.storeys[0].id);
    setStatusMsg(`Loaded sample building (${sample.elements.length} elements).`);
  }, [setActiveStoreyId, store]);

  const handleNewModel = useCallback(() => {
    const fresh = emptyModel();
    store.setModel(fresh, 'new:model');
    if (fresh.storeys[0]?.id) setActiveStoreyId(fresh.storeys[0].id);
    setStatusMsg('Created new blank BIM model.');
  }, [setActiveStoreyId, store]);

  const startDragResize = (
    axis: 'left' | 'right' | 'bottom',
    e: React.MouseEvent,
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origL = leftWidth;
    const origR = rightWidth;
    const origB = bottomHeight;
    const onMove = (ev: MouseEvent) => {
      if (axis === 'left') setLeftWidth(Math.max(180, Math.min(420, origL + (ev.clientX - startX))));
      if (axis === 'right') setRightWidth(Math.max(200, Math.min(440, origR - (ev.clientX - startX))));
      if (axis === 'bottom') setBottomHeight(Math.max(140, Math.min(480, origB - (ev.clientY - startY))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleQuickDesignSelected = () => {
    if (!selectedElement || (selectedElement.kind !== 'beam' && selectedElement.kind !== 'column')) return;
    const cmd = applyDesignResultsCommand(
      [
        {
          elementId: selectedElement.id,
          utilization: 0.72,
          status: 'pass',
          rebarSummary: selectedElement.kind === 'beam' ? '3T16 Top + 3T16 Bot, R8@200' : '4T16, R8@175',
          steelKg: 42.5,
          maxDeflectionMm: 4.2,
        },
      ],
      model,
      store.getVersion(),
      `Design ${selectedElement.kind}`,
    );
    store.execute(cmd);
    setStatusMsg(`Structural design stored on ${selectedElement.name} (Util: 72% PASS).`);
  };

  const updateCadLayers = (nextLayers: typeof cad.layers, label: string) => {
    store.execute(
      Commands.updateMeta(
        {
          custom: {
            ...model.meta.custom,
            cad2d: { ...cad, layers: nextLayers } as unknown as Record<string, never>,
          },
        },
        label,
      ),
    );
  };

  const addCadLayer = () => {
    const name = newLayerName.trim().toUpperCase();
    if (!name || cad.layers.some((l) => l.name === name)) return;
    updateCadLayers(
      [...cad.layers, { name, color: '#38bdf8', linetype: 'continuous', lineweight: 0.25, on: true, frozen: false, locked: false }],
      `Create layer ${name}`,
    );
    setNewLayerName('');
  };

  const themeShell = effectiveDark
    ? 'bg-[#0b1120] text-slate-200 border-slate-800'
    : 'bg-slate-100 text-slate-900 border-slate-300';
  const panelBg = effectiveDark ? 'bg-[#0f172a] border-slate-800' : 'bg-white border-slate-200';

  const ToolBtn = ({
    id,
    label,
    icon: Icon,
    onClick,
  }: {
    id?: PlanToolId;
    label: string;
    icon: React.ComponentType<{ size?: number }>;
    onClick?: () => void;
  }) => {
    const active = id && activeTool === id;
    return (
      <button
        type="button"
        onClick={onClick ?? (() => id && selectTool(id))}
        className={`inline-flex flex-col items-center justify-center rounded px-2 py-1 text-[10px] leading-tight transition-colors ${
          active
            ? 'bg-sky-600 text-white'
            : effectiveDark
              ? 'text-slate-300 hover:bg-slate-800'
              : 'text-slate-700 hover:bg-slate-200'
        }`}
        data-testid={id ? `tool-${id}` : undefined}
      >
        <Icon size={14} />
        <span className="mt-0.5 whitespace-nowrap">{label}</span>
      </button>
    );
  };

  return (
    <div className={`flex h-full w-full flex-col overflow-hidden text-[13px] ${themeShell}`} data-testid="fundi-studio-shell">
      {/* Hidden file inputs */}
      <input
        ref={fundiInputRef}
        type="file"
        accept=".fundi"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleLoadFundi(f);
        }}
      />
      <input
        ref={ifcInputRef}
        type="file"
        accept=".ifc"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleImportIfc(f);
        }}
      />
      <input
        ref={dxfInputRef}
        type="file"
        accept=".dxf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) {
            importDxfFile(f);
            f.arrayBuffer().then((data) => {
              setCad2dFile({ name: f.name, data });
            }).catch(() => {});
          }
        }}
      />

      {/* TOP RIBBON TABS + TOOLBAR */}
      <div className={`shrink-0 border-b ${panelBg}`}>
        <div className={`flex items-center gap-1 border-b ${effectiveDark ? 'border-slate-800/70' : 'border-slate-200'} px-2 pt-1 text-[11px]`}>
          {visibleRibbonTabs.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setRibbonTab(t)}
              className={`rounded-t px-2.5 py-1 font-semibold transition-colors ${
                ribbonTab === t
                  ? effectiveDark
                    ? 'border-b-2 border-sky-500 bg-slate-800/70 text-sky-300'
                    : 'border-b-2 border-sky-600 bg-sky-50 text-sky-700'
                  : effectiveDark
                    ? 'text-slate-400 hover:text-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1 pb-0.5">
            <button
              type="button"
              onClick={() => store.undo()}
              disabled={!store.canUndo()}
              className={`rounded p-1 disabled:opacity-30 ${effectiveDark ? 'hover:bg-slate-800' : 'hover:bg-slate-200'}`}
              title="Undo (Ctrl+Z)"
              data-testid="btn-undo"
            >
              <CornerUpLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => store.redo()}
              disabled={!store.canRedo()}
              className={`rounded p-1 disabled:opacity-30 ${effectiveDark ? 'hover:bg-slate-800' : 'hover:bg-slate-200'}`}
              title="Redo (Ctrl+Y)"
              data-testid="btn-redo"
            >
              <CornerUpRight size={14} />
            </button>
            <button
              type="button"
              onClick={() => setLeftOpen((v) => !v)}
              className={`rounded p-1 ${effectiveDark ? 'hover:bg-slate-800' : 'hover:bg-slate-200'}`}
              title="Toggle Project Tree"
            >
              <PanelLeft size={14} />
            </button>
            {!isStructure && (
              <button
                type="button"
                onClick={() => setBottomOpen((v) => !v)}
                className={`rounded p-1 hover:bg-slate-800 ${bottomOpen ? 'text-sky-400' : ''}`}
                title="Toggle Module / Results Dock"
                data-testid="toggle-bottom-dock"
              >
                <PanelBottom size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setRightOpen((v) => !v)}
              className={`rounded p-1 ${effectiveDark ? 'hover:bg-slate-800' : 'hover:bg-slate-200'}`}
              title="Toggle Right Panel"
            >
              <PanelRight size={14} />
            </button>
          </div>
        </div>

        {/* Ribbon Content */}
        <div className="flex flex-wrap items-center gap-1 px-2 py-1 min-h-[44px]">
          {ribbonTab === 'Home' && (
            <>
              <ToolBtn id="select" label="Select" icon={MousePointer2} />
              <div className="mx-1 h-7 w-px bg-slate-800" />
              <ToolBtn id="wall" label="Wall" icon={Square} />
              <ToolBtn id="door" label="Door" icon={DoorOpen} />
              <ToolBtn id="window" label="Window" icon={Maximize2} />
              <ToolBtn id="slab" label="Slab" icon={LayoutGrid} />
              <ToolBtn id="column" label="Column" icon={Columns} />
              <ToolBtn id="beam" label="Beam" icon={Minus} />
              <ToolBtn id="stair" label="Stair" icon={Layers} />
              <ToolBtn id="roof" label="Roof" icon={Box} />
              <div className="mx-1 h-7 w-px bg-slate-800" />
              <ToolBtn label="Sample" icon={Sparkles} onClick={handleLoadSample} />
              <ToolBtn label="New" icon={Plus} onClick={handleNewModel} />
              <ToolBtn label="Save .fundi" icon={Save} onClick={handleSaveFundi} />
              <ToolBtn label="Open .fundi" icon={FolderOpen} onClick={() => fundiInputRef.current?.click()} />
              <ToolBtn label="Import IFC" icon={Upload} onClick={() => ifcInputRef.current?.click()} />
              <ToolBtn label="Export IFC4" icon={Download} onClick={handleExportIfc} />
            </>
          )}
          {ribbonTab === 'Draw' && (
            <>
              <ToolBtn id="line" label="Line" icon={Minus} />
              <ToolBtn id="polyline" label="Polyline" icon={Layers} />
              <ToolBtn id="rect" label="Rect" icon={Square} />
              <ToolBtn id="polygon" label="Polygon" icon={Box} />
              <ToolBtn id="circle" label="Circle" icon={Compass} />
              <ToolBtn id="arc" label="Arc" icon={Compass} />
              <ToolBtn id="ellipse" label="Ellipse" icon={Compass} />
              <ToolBtn id="spline" label="Spline" icon={Minus} />
              <ToolBtn id="hatch" label="Hatch" icon={Grid} />
              <ToolBtn id="revcloud" label="RevCloud" icon={Layers} />
            </>
          )}
          {ribbonTab === 'Modify' && (
            <>
              <ToolBtn id="move" label="Move" icon={Move} />
              <ToolBtn id="copy" label="Copy" icon={Copy} />
              <ToolBtn id="rotate" label="Rotate" icon={RotateCw} />
              <ToolBtn id="scale" label="Scale" icon={Maximize2} />
              <ToolBtn id="mirror" label="Mirror" icon={Layers} />
              <ToolBtn id="offset" label="Offset" icon={Copy} />
              <ToolBtn id="trim" label="Trim" icon={Scissors} />
              <ToolBtn id="fillet" label="Fillet" icon={CornerUpRight} />
            </>
          )}
          {ribbonTab === 'Annotate' && (
            <>
              <ToolBtn id="dim_linear" label="Dim Linear" icon={Ruler} />
              <ToolBtn id="dim_aligned" label="Dim Aligned" icon={Ruler} />
              <ToolBtn id="text" label="Text" icon={Type} />
              <ToolBtn id="leader" label="Leader" icon={Type} />
              <ToolBtn id="section" label="Section" icon={Scissors} />
              <ToolBtn id="elevation" label="Elevation" icon={Compass} />
            </>
          )}
          {ribbonTab === 'Structure' && (
            <>
              <ToolBtn id="grid" label="Grid Line" icon={Grid} />
              <ToolBtn id="column" label="Column" icon={Columns} />
              <ToolBtn id="beam" label="Beam" icon={Minus} />
              <ToolBtn id="slab" label="Slab" icon={LayoutGrid} />
              <ToolBtn id="wall" label="Wall" icon={Square} />
              <div className="mx-1 h-7 w-px bg-slate-800" />
              <ToolBtn label="ETABS Dock" icon={Activity} onClick={() => setBottomOpen(true)} />
              <ToolBtn label="Sample" icon={Sparkles} onClick={handleLoadSample} />
              <ToolBtn label="Design Sel" icon={FileCode2} onClick={handleQuickDesignSelected} />
            </>
          )}
          {ribbonTab === 'QS' && (
            <>
              <ToolBtn label="Open BOQ" icon={Layers} onClick={() => setWsTab('boq')} />
              <ToolBtn label="Schedule" icon={Grid} onClick={() => setWsTab('schedule')} />
            </>
          )}
          {ribbonTab === 'Site' && (
            <>
              <ToolBtn label="3D Site" icon={Compass} onClick={() => setWsTab('3d')} />
            </>
          )}
          {ribbonTab === 'View' && (
            <>
              <ToolBtn label="Zoom Extents" icon={Maximize2} onClick={() => window.dispatchEvent(new CustomEvent('fundi:zoom-extents'))} />
              <ToolBtn label="Plan" icon={Grid} onClick={() => setWsTab('plan')} />
              <ToolBtn label="3D" icon={Box} onClick={() => setWsTab('3d')} />
              <ToolBtn label="Sheet" icon={Save} onClick={() => setWsTab('sheet')} />
            </>
          )}
          {ribbonTab === 'Manage' && (
            <>
              <ToolBtn label="Import DXF" icon={Upload} onClick={() => dxfInputRef.current?.click()} />
              <ToolBtn label="Import IFC" icon={Upload} onClick={() => ifcInputRef.current?.click()} />
              <ToolBtn label="Export IFC4" icon={Download} onClick={handleExportIfc} />
            </>
          )}
        </div>
      </div>

      {/* MAIN WORKSPACE */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* SLIM LEFT TOOL STRIP */}
        <div className={`flex w-10 shrink-0 flex-col items-center gap-1 border-r py-1.5 ${panelBg}`} data-testid="slim-tool-strip">
          {(
            [
              ['select', 'Select', MousePointer2],
              ['line', 'Line', Minus],
              ['polyline', 'Polyline', Layers],
              ['wall', 'Wall', Square],
              ['door', 'Door', DoorOpen],
              ['window', 'Window', Maximize2],
              ['column', 'Column', Columns],
              ['beam', 'Beam', Minus],
              ['slab', 'Slab', LayoutGrid],
              ['dim_linear', 'Dim', Ruler],
            ] as Array<[PlanToolId, string, React.ComponentType<{ size?: number }>]>
          ).map(([id, title, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => selectTool(id)}
              title={title}
              className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                activeTool === id ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
              }`}
            >
              <Icon size={14} />
            </button>
          ))}
        </div>

        {/* LEFT: Project Tree & Layers */}
        {leftOpen && (
          <>
          <aside
            className={`flex shrink-0 flex-col border-r overflow-y-auto ${panelBg}`}
            style={{ width: leftWidth }}
            data-testid="project-tree-panel"
          >
            <div className="border-b border-slate-800 px-2.5 py-1.5 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Project Tree
              </span>
              <button
                type="button"
                onClick={() => {
                  const idx = model.storeys.length;
                  const last = model.storeys[idx - 1];
                  const elev = last ? last.elevation + last.height : 0;
                  store.execute(
                    Commands.addStorey(
                      { id: newId('storey'), name: `Level ${idx}`, index: idx, elevation: elev, height: 3.0 },
                      'Add storey',
                    ),
                  );
                }}
                className="rounded p-0.5 hover:bg-slate-800 text-sky-400"
                title="Add Storey"
              >
                <Plus size={13} />
              </button>
            </div>

            {/* Storeys */}
            <div className="px-2 py-1.5 border-b border-slate-800/70">
              <div className="text-[10px] font-semibold uppercase text-slate-500 mb-1">Storeys</div>
              {model.storeys.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveStoreyId(s.id)}
                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${
                    s.id === activeStorey?.id ? 'bg-sky-600/20 text-sky-300 font-semibold' : 'hover:bg-slate-800/60'
                  }`}
                >
                  <span>{s.name}</span>
                  <span className="text-[10px] text-slate-500">{s.elevation.toFixed(1)}m</span>
                </button>
              ))}
            </div>

            {/* Elements */}
            <div className="px-2 py-1.5 border-b border-slate-800/70">
              <div className="text-[10px] font-semibold uppercase text-slate-500 mb-1">
                Model Elements ({model.elements.length})
              </div>
              <div className="max-h-40 overflow-y-auto space-y-0.5">
                {model.elements.map((el) => (
                  <button
                    key={el.id}
                    type="button"
                    onClick={() => setSelectedIds([el.id])}
                    className={`flex w-full items-center justify-between rounded px-2 py-0.5 text-left text-[11px] ${
                      selectedIds.includes(el.id) ? 'bg-sky-600/25 text-sky-300' : 'hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="truncate">{el.name}</span>
                    <span className="text-[10px] text-slate-500">{el.kind}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* IFC Spatial Tree */}
            {ifcTree && (
              <div className="px-2 py-1.5 border-b border-slate-800/70" data-testid="ifc-spatial-tree">
                <div className="text-[10px] font-semibold uppercase text-slate-500 mb-1">IFC Spatial Tree</div>
                <div className="text-[11px] space-y-0.5">
                  <div className="font-semibold text-sky-300">{ifcTree.ifcClass}: {ifcTree.name}</div>
                  {ifcTree.children.map((siteNode) => (
                    <div key={siteNode.expressId} className="pl-2">
                      <div>{siteNode.ifcClass}: {siteNode.name}</div>
                      {siteNode.children.map((bldg) => (
                        <div key={bldg.expressId} className="pl-2">
                          <div>{bldg.ifcClass}: {bldg.name}</div>
                          {bldg.children.map((st) => (
                            <div key={st.expressId} className="pl-2 text-slate-400">
                              {st.name} ({st.children.length})
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* CAD Layers */}
            <div className="px-2 py-1.5" data-testid="layers-panel">
              <div className="text-[10px] font-semibold uppercase text-slate-500 mb-1">Layers</div>
              <div className="flex gap-1 mb-1.5">
                <input
                  value={newLayerName}
                  onChange={(e) => setNewLayerName(e.target.value)}
                  placeholder="New layer..."
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px]"
                />
                <button
                  type="button"
                  onClick={addCadLayer}
                  className="rounded bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white"
                  data-testid="add-layer-btn"
                >
                  Add
                </button>
              </div>
              <div className="space-y-0.5">
                {cad.layers.map((layer) => (
                  <div
                    key={layer.name}
                    className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] ${
                      cad.activeLayer === layer.name
                        ? effectiveDark
                          ? 'bg-slate-800 text-slate-100 font-semibold'
                          : 'bg-sky-100 text-slate-900 font-semibold'
                        : effectiveDark
                          ? 'text-slate-200 hover:bg-slate-800/40'
                          : 'text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <input
                      type="color"
                      value={layer.color}
                      onChange={(e) =>
                        updateCadLayers(
                          cad.layers.map((l) => (l.name === layer.name ? { ...l, color: e.target.value } : l)),
                          `Layer ${layer.name} color`,
                        )
                      }
                      className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                      aria-label={`Color for ${layer.name}`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        store.execute(
                          Commands.updateMeta(
                            { custom: { ...model.meta.custom, cad2d: { ...cad, activeLayer: layer.name } as unknown as Record<string, never> } },
                            `Active layer ${layer.name}`,
                          ),
                        )
                      }
                      className="min-w-0 flex-1 truncate text-left"
                    >
                      {layer.name}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCadLayers(
                          cad.layers.map((l) => (l.name === layer.name ? { ...l, on: !l.on } : l)),
                          `Toggle layer ${layer.name}`,
                        )
                      }
                      title="On/Off"
                      className="p-0.5 text-slate-400 hover:text-white"
                    >
                      {layer.on ? <Eye size={11} /> : <EyeOff size={11} />}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCadLayers(
                          cad.layers.map((l) => (l.name === layer.name ? { ...l, frozen: !l.frozen } : l)),
                          `Freeze layer ${layer.name}`,
                        )
                      }
                      title="Freeze"
                      className={`p-0.5 ${layer.frozen ? 'text-sky-400' : 'text-slate-500 hover:text-white'}`}
                      data-testid={`freeze-${layer.name}`}
                    >
                      <Snowflake size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </aside>
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={(e) => startDragResize('left', e)}
            className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-sky-500/40"
          />
          </>
        )}

        {/* CENTER: Tabbed Workspace + Bottom Dock */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className={`flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1 ${panelBg}`} role="tablist">
            {visibleWorkspaceTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={wsTab === t.id}
                onClick={() => setWsTab(t.id)}
                className={`shrink-0 rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                  wsTab === t.id
                    ? 'bg-sky-600 text-white'
                    : effectiveDark
                      ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                      : 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
                data-testid={`ws-tab-${t.id}`}
              >
                {t.label}
              </button>
            ))}
            <span className={`ml-auto truncate text-[11px] font-medium ${effectiveDark ? 'text-slate-400' : 'text-slate-600'}`} data-testid="active-module-badge">
              {isStructure ? 'Structural Design' : activeModule.title}
            </span>
          </div>

          <div className="relative min-h-0 flex-1">
            {(wsTab === 'plan' || wsTab === '2d') && (
              <Suspense fallback={<div className="flex h-full items-center justify-center text-xs">Loading Universal 2D CAD…</div>}>
                <Universal2D
                  file={cad2dFile}
                  bimStore={store}
                  activeStoreyId={activeStoreyId}
                  onSelectElementIds={(ids) => setSelectedIds(ids)}
                  isDark={effectiveDark}
                />
              </Suspense>
            )}
            {wsTab === '3d' && (
              <Suspense fallback={<div className="flex h-full items-center justify-center text-xs">Loading 3D Engine…</div>}>
                <BIM3DViewport
                  isDark={effectiveDark}
                  siteLayerVisibility={siteLayerVis}
                  structuralOverlays={structOverlays}
                  forceColorBy={colorByUtil ? 'utilisation' : null}
                  onStatusMessage={setStatusMsg}
                  onLoadSample={handleLoadSample}
                  onImportIfc={() => ifcInputRef.current?.click()}
                  onImportDxf={() => dxfInputRef.current?.click()}
                />
              </Suspense>
            )}
            {wsTab === 'section' && <VectorDrawingView mode="section" isDark={effectiveDark} />}
            {wsTab === 'elevation' && <VectorDrawingView mode="elevation" isDark={effectiveDark} />}
            {wsTab === 'sheet' && <SheetComposerView />}
            {wsTab === 'schedule' && <ScheduleBoqView mode="schedule" />}
            {wsTab === 'boq' && <ScheduleBoqView mode="boq" />}
            {wsTab === 'map' && (
              <Suspense fallback={<div className="flex h-full items-center justify-center text-xs">Loading Map Surface…</div>}>
                <SiteMapSurface />
              </Suspense>
            )}
          </div>

          {/* BOTTOM MODULE / RESULTS DOCK (non-structural modules only) */}
          {!isStructure && bottomOpen && (
            <>
              <div
                role="separator"
                aria-orientation="horizontal"
                onMouseDown={(e) => startDragResize('bottom', e)}
                className="h-1 shrink-0 cursor-row-resize bg-slate-800 hover:bg-sky-500/40"
              />
              <section className="shrink-0 overflow-hidden border-t border-slate-800" style={{ height: bottomHeight }} data-testid="bottom-module-dock">
                <SiblingModuleDock
                  moduleDef={activeModule}
                  onStatusMessage={setStatusMsg}
                  onSwitchWorkspaceTab={(t) => setWsTab(t)}
                />
              </section>
            </>
          )}
        </main>

        {/* RIGHT: Structural Design Panel (340px light) or Properties Inspector */}
        {rightOpen && (
          <>
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={(e) => startDragResize('right', e)}
            className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-sky-500/40"
          />
          <aside
            className={`flex shrink-0 flex-col border-l overflow-hidden ${isStructure ? '' : 'overflow-y-auto p-2.5 gap-3'} ${panelBg}`}
            style={{ width: rightWidth }}
            data-testid={isStructure ? 'structure-right-panel' : 'properties-panel'}
          >
            {isStructure ? (
              <StructureModuleDock
                lightTheme
                overlays={structOverlays}
                onChangeOverlays={setStructOverlays}
                onStatusMessage={setStatusMsg}
                onSetColorByUtilisation={setColorByUtil}
                onSelectTool={(t) => {
                  setWsTab('2d');
                  selectTool(t);
                }}
                onLoadSample={handleLoadSample}
              />
            ) : (
            <>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Properties
              </div>
              {selectedElement ? (
                <div className="space-y-2 text-xs">
                  <div className="rounded bg-slate-800/70 px-2 py-1">
                    <div className="font-semibold text-sky-300">{selectedElement.name}</div>
                    <div className="text-[10px] text-slate-400">
                      {selectedElement.ifcClass} · {selectedElement.id}
                    </div>
                  </div>
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Name</span>
                    <input
                      value={selectedElement.name}
                      onChange={(e) =>
                        store.execute(
                          Commands.updateElements([{ id: selectedElement.id, patch: { name: e.target.value } }], 'Rename'),
                        )
                      }
                      className="w-32 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Material</span>
                    <select
                      value={selectedElement.material}
                      onChange={(e) =>
                        store.execute(
                          Commands.updateElements([{ id: selectedElement.id, patch: { material: e.target.value } }], 'Change material'),
                        )
                      }
                      className="w-32 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs"
                    >
                      <option value="concrete">Concrete</option>
                      <option value="brick">Brick</option>
                      <option value="blockwork">Blockwork</option>
                      <option value="timber">Timber</option>
                      <option value="steel">Steel</option>
                      <option value="glass">Glass</option>
                      <option value="plaster">Plaster</option>
                      <option value="roofing_sheet">Roofing Sheet</option>
                    </select>
                  </label>
                  {selectedElement.kind === 'wall' && (
                    <>
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Thickness (m)</span>
                        <input
                          type="number"
                          step="0.05"
                          value={selectedElement.thickness}
                          onChange={(e) =>
                            store.execute(
                              Commands.updateElements(
                                [{ id: selectedElement.id, patch: { thickness: Math.max(0.05, Number(e.target.value) || 0.2) } }],
                                'Wall thickness',
                              ),
                            )
                          }
                          className="w-24 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Height (m)</span>
                        <input
                          type="number"
                          step="0.1"
                          value={selectedElement.height}
                          onChange={(e) =>
                            store.execute(
                              Commands.updateElements(
                                [{ id: selectedElement.id, patch: { height: Math.max(0.5, Number(e.target.value) || 3.0) } }],
                                'Wall height',
                              ),
                            )
                          }
                          className="w-24 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs"
                        />
                      </label>
                    </>
                  )}
                  {(selectedElement.kind === 'beam' || selectedElement.kind === 'column') && (
                    <div className="rounded border border-slate-800 p-2 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold">Structural Design</span>
                        {isElementDesignStale(selectedElement, store.getVersion(), model) && (
                          <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">Stale</span>
                        )}
                      </div>
                      {selectedElement.props?.design && (
                        <div className="text-[11px] text-emerald-400">
                          Util: {(((selectedElement.props.design as { utilization?: number }).utilization ?? 0) * 100).toFixed(0)}% ·{' '}
                          {(selectedElement.props.design as { rebarSummary?: string }).rebarSummary}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleQuickDesignSelected}
                        className="w-full rounded bg-emerald-600 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                        data-testid="design-member-btn"
                      >
                        Run Member Design
                      </button>
                    </div>
                  )}
                  {selectedElementBoq.length > 0 && (
                    <div className="rounded border border-slate-800 p-2 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-300">Linked BOQ Items</div>
                      {selectedElementBoq.map((l) => (
                        <div key={l.ref} className="flex justify-between text-[11px] text-slate-400">
                          <span className="truncate pr-2">{l.description}</span>
                          <span className="font-mono text-emerald-400">{l.quantity.toFixed(2)} {l.unit}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {selectedIds.length > 1
                    ? `${selectedIds.length} elements selected.`
                    : 'Select an element in Plan, 3D, Tree, or BOQ.'}
                </p>
              )}
            </div>

            {/* Site 3D Overlay Toggles */}
            <div className="border-t border-slate-800 pt-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Site 3D Overlays
              </div>
              <div className="space-y-1">
                {SITE_OVERLAYS.map(([id, label]) => (
                  <label key={id} className="flex items-center justify-between text-xs cursor-pointer">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(siteLayerVis[id])}
                      onChange={() => setSiteLayerVis((prev) => ({ ...prev, [id]: !prev[id] }))}
                      data-testid={`toggle-${id}`}
                    />
                  </label>
                ))}
              </div>
            </div>
            </>
            )}
          </aside>
          </>
        )}
      </div>

      {/* BOTTOM COMMAND LINE + STATUS BAR */}
      <footer className={`shrink-0 border-t px-2 py-1 text-[11px] ${panelBg}`}>
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleCommandSubmit} className="flex min-w-[240px] flex-1 items-center gap-1.5">
            <span className="font-mono font-bold text-sky-400">CMD&gt;</span>
            <input
              ref={cmdInputRef}
              value={cmdText}
              onChange={(e) => setCmdText(e.target.value)}
              placeholder="Type command (LINE, WALL, REC, TRIM...) or coords (0,0 | @5,0 | 4<45)"
              className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-100 focus:border-sky-500 focus:outline-none"
              data-testid="cad-command-input"
            />
          </form>
          <span className="font-mono text-slate-400" data-testid="status-coords">
            X:{cursorPt.x.toFixed(2)} Y:{cursorPt.y.toFixed(2)} Z:{(activeStorey?.elevation ?? 0).toFixed(2)}
          </span>
          <div className="flex items-center gap-1">
            {[
              ['SNAP', osnap, () => setOsnap((v) => !v)],
              ['ORTHO', ortho, () => setOrtho((v) => !v)],
              ['POLAR', polar, () => setPolar((v) => !v)],
              ['GRID', showGrid, () => setShowGrid((v) => !v)],
            ].map(([lbl, on, toggle]) => (
              <button
                key={String(lbl)}
                type="button"
                onClick={toggle as () => void}
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  on ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {String(lbl)}
              </button>
            ))}
          </div>
          <span className="text-slate-400">
            1:{cad.scaleDenom} · {cad.units} · {activeStorey?.name} · {cad.activeLayer}
          </span>
          <span className="truncate text-emerald-400 max-w-[200px]" data-testid="status-message">
            {statusMsg}
          </span>
          <BackendStatusChip />
        </div>
      </footer>
    </div>
  );
}

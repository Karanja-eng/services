/**
 * Fundi Studio — StructuralWorkspace (main orchestrator)
 *
 * The building model is the centre. All stages — model, loads, analysis,
 * design, members, reports — operate on the same building context.
 *
 * <= 100 lines. All heavy sub-panels are in separate modules.
 */
import React, { lazy, Suspense, useCallback, useEffect } from 'react';
import axios from 'axios';
import { Loader2 } from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { VIEW_MODES, SAVE_STATUSES } from './types';
import { useWorkspaceState, buildDefaultStories } from './useWorkspaceState';
import { StructuralGrid } from '../ReinforcedConcrete/FramedandTall/StructuralClasses';
import { useAnalysisEngine } from './useAnalysisEngine';
import TopAppBar from './TopAppBar';
import StageNavToolbar from './StageNavToolbar';
import ModelTreeSidebar from './ModelTreeSidebar';
import ViewportHeader from './ViewportHeader';
import WireframeAnalysisToolbar from './WireframeAnalysisToolbar';
import ViewportHost from './ViewportHost';
import ContextualPropertiesPanel from './ContextualPropertiesPanel';
import BottomResultsPanel from './BottomResultsPanel';
import MobileWorkspaceShell from './MobileWorkspaceShell';
import MemberDesignerBridge from './MemberDesignerBridge';
import DrawingImportScreen from '../interop/DrawingImportScreen';
import FileOpenModal from '../bim_components/FileOpenModal';
import { syncBIMToWorkspace } from '../bim_components/BIMWorkspaceSync';
import { DrawingImportPanel } from '../bim_components/fundi-drawing-import/fundi-drawing-import/src/components/import';
import { useAutoSave } from '../bim_components/persistence-layer/useAutoSave';
import { BIMViewerProvider, useBIMViewerContext } from './BIMViewerContext';
import { adaptCanonicalToWorkspace } from './canonicalBridgeAdapter';
import StructuralWelcomeScreen, { generateCanonicalFrameElements } from './StructuralWelcomeScreen';
import { readWorkspaceHandoff } from '../Templates/libraryStorage';
import { useNavigationController } from '../../navigation/NavigationContext';

const ModelStagePanel = lazy(() => import('./ModelStagePanel'));
const LoadsManagerPanel = lazy(() => import('./LoadsManagerPanel'));
const AnalysisStagePanel = lazy(() => import('./AnalysisStagePanel'));
const DesignStagePanel = lazy(() => import('./DesignStagePanel'));
const MembersStagePanel = lazy(() => import('./MembersStagePanel'));

const RCBeamDesigner = lazy(() => import('../ReinforcedConcrete/Beams/RCBeamDesigner'));
const ColumnApp = lazy(() => import('../ReinforcedConcrete/Columns/Columnmain'));
const SteelDesignApp = lazy(() => import('../SteelDesign/steel_design_app'));

const DESIGNER_MAP = { beam: RCBeamDesigner, column: ColumnApp, steel: SteelDesignApp };

function PanelFallback() {
  return (
    <div className="flex h-32 items-center justify-center text-gray-400 text-sm gap-2">
      <Loader2 size={16} className="animate-spin" /> Loading…
    </div>
  );
}

function renderStageContent(stage, ws, analysis, onOpenDesigner, slabLoad, onSlabLoadChange, tool, onToolChange, onOpenTemplates) {
  switch (stage) {
    case 'model':
      return (
        <ModelStagePanel
          elements={ws.elements}
          stories={ws.stories}
          activeLayer={ws.activeStory}
          onLayerChange={ws.setActiveStory}
          onStoriesChange={ws.setStories}
          units={ws.units}
          onUnitsChange={ws.setUnits}
          grid={ws.grid}
          onGridUpdate={ws.refreshGrid}
          tool={tool}
          onToolChange={onToolChange}
          onGenerateTemplate={onOpenTemplates}
          onReset={() => ws.setElements([])}
        />
      );
    case 'loads':
      return <LoadsManagerPanel slabDeadLoad={slabLoad.dead} slabLiveLoad={slabLoad.live} onSlabLoadChange={onSlabLoadChange} includeSelfWeight={true} onToggleSelfWeight={() => {}} />;
    case 'analysis':
      return <AnalysisStagePanel analysisMethod={analysis.analysisMethod} onMethodChange={analysis.setAnalysisMethod} onRunAnalysis={() => analysis.runAnalysis(ws.elements)} isAnalyzing={analysis.isAnalyzing} isStale={analysis.isStale} diagnostics={analysis.diagnostics} analysisResults={analysis.analysisResults} analysisStamp={analysis.analysisStamp} />;
    case 'design':
      return <DesignStagePanel members={ws.elements} onOpenDesigner={onOpenDesigner} hasAnalysis={Boolean(analysis.analysisResults)} />;
    case 'members':
      return <MembersStagePanel members={ws.elements} selectedId={ws.selectedId} onSelectMember={ws.selectElement} onOpenDesigner={onOpenDesigner} />;
    case 'reports':
      return <div className="p-8 text-center text-gray-400 italic text-sm">Report generation requires a valid analysis run and approved design checks.</div>;
    default:
      return null;
  }
}

function StructuralWorkspaceInner({ initialElements = [], projectName, buildingName }) {
  const ws = useWorkspaceState(initialElements);
  const bimCtx = useBIMViewerContext();
  const [slabLoad, setSlabLoad] = React.useState({ dead: 1.5, live: 3.0 });
  const [showSidebar, setShowSidebar] = React.useState(true);
  const [showProps, setShowProps] = React.useState(true);
  const [showGrid, setShowGrid] = React.useState(true);
  const [isFullScreen, setIsFullScreen] = React.useState(false);
  const [activeDesigner, setActiveDesigner] = React.useState(null);
  const [importOpen, setImportOpen] = React.useState(false);
  const [fileOpenModalOpen, setFileOpenModalOpen] = React.useState(false);
  const [startedBlank, setStartedBlank] = React.useState(initialElements.length > 0);
  const [showWelcome, setShowWelcome] = React.useState(false);
  const [activeTool, setActiveTool] = React.useState('select');
  const [projectId, setProjectId] = React.useState(null);
  const [currentProjectName, setCurrentProjectName] = React.useState(projectName || 'Structural Project');
  const [currentBuildingName, setCurrentBuildingName] = React.useState(buildingName || 'Building A');
  const autoSave = useAutoSave({
    ws,
    projectName: currentProjectName,
    buildingName: currentBuildingName,
    projectId,
    enabled: startedBlank,
  });
  const isPhone = useIsPhone();
  const nav = useNavigationController();

  useEffect(() => {
    if (!isFullScreen || !nav?.registerImmersiveExit) return undefined;
    return nav.registerImmersiveExit(() => setIsFullScreen(false));
  }, [isFullScreen, nav]);

  // If opened from Engineering Library with a structural building template, initialise immediately
  useEffect(() => {
    if (initialElements.length > 0 || startedBlank) return;
    const handoff = readWorkspaceHandoff();
    if (handoff && handoff.resourceId === 'struct-building-3s' && Date.now() - (handoff.timestamp || 0) < 30000) {
      const storeys = Math.max(1, Number(handoff.config?.storeys) || 3);
      const bayX = Math.max(2, Number(handoff.config?.bay_x_m) || 5);
      const bayY = Math.max(2, Number(handoff.config?.bay_y_m) || 5);
      const els = generateCanonicalFrameElements({ storeys, storeyHeight: 3.5, baysX: 2, baysY: 2, spacingX: bayX, spacingY: bayY });
      setCurrentProjectName(handoff.name || '3-Storey RC Moment Frame');
      setCurrentBuildingName(`${storeys} Storey(s) · RC Moment Frame`);
      ws.setStories(buildDefaultStories(storeys, 3.5));
      ws.setElements(els);
      setStartedBlank(true);
      setShowWelcome(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToolChange = useCallback((nextTool) => {
    setActiveTool(nextTool);
    if (nextTool !== 'select' && ws.viewMode !== VIEW_MODES.GRID_PLAN) {
      ws.setViewMode(VIEW_MODES.GRID_PLAN);
    }
  }, [ws]);

  const handleSaveProject = useCallback(async () => {
    ws.setSaveStatus(SAVE_STATUSES.SAVING);
    try {
      let pid = projectId;
      if (!pid) {
        const createRes = await axios.post(`${API_BASE}/api/projects`, {
          name: currentProjectName,
          description: currentBuildingName,
          length_unit: ws.units || 'm',
        });
        pid = createRes.data.id;
        setProjectId(pid);
      }
      await axios.post(`${API_BASE}/api/projects/${pid}/revisions`, {
        model_id: `struct-${pid}`,
        document_json: {
          projectName: currentProjectName,
          buildingName: currentBuildingName,
          units: ws.units,
          stories: ws.stories,
          grid: ws.grid ? { spacing: ws.grid.spacing, xLines: ws.grid.xLines, yLines: ws.grid.yLines } : null,
          elements: ws.elements,
          slabLoad,
        },
      });
      ws.setSaveStatus(SAVE_STATUSES.SAVED);
    } catch {
      ws.setSaveStatus(SAVE_STATUSES.FAILED);
    }
  }, [projectId, currentProjectName, currentBuildingName, ws, slabLoad]);

  const handleOpenSavedProject = useCallback(async (proj) => {
    try {
      const res = await axios.get(`${API_BASE}/api/projects/${proj.id}`);
      const revs = res.data?.revisions || [];
      setProjectId(proj.id);
      setCurrentProjectName(proj.name);
      setCurrentBuildingName(proj.description || 'Building A');
      const doc = revs[0]?.document_json;
      if (doc) {
        if (Array.isArray(doc.elements)) ws.setElements(doc.elements);
        if (Array.isArray(doc.stories) && doc.stories.length > 0) {
          ws.setStories(doc.stories);
          ws.setActiveStory(doc.stories[0].name);
        }
        if (doc.units) ws.setUnits(doc.units);
        if (doc.grid && doc.grid.xLines && doc.grid.yLines) {
          const restoredGrid = new StructuralGrid(doc.grid.spacing || 5);
          restoredGrid.xLines = doc.grid.xLines;
          restoredGrid.yLines = doc.grid.yLines;
          ws.refreshGrid(restoredGrid);
        }
      }
      setStartedBlank(true);
      setShowWelcome(false);
    } catch {
      ws.setSaveStatus(SAVE_STATUSES.FAILED);
    }
  }, [ws]);

  const handleImportProposals = useCallback(({ result }) => {
    const imported = [];
    (result?.columns || []).forEach((c) => {
      imported.push({
        id: c.id,
        type: 'column',
        layer: ws.activeStory,
        position: { x: c.position[0], y: c.position[1], z: 0 },
        properties: { width: c.width || 0.3, depth: c.depth || 0.3, height: 3.5, source: c.source },
      });
    });
    (result?.beams || []).forEach((b) => {
      imported.push({
        id: b.id,
        type: 'beam',
        layer: ws.activeStory,
        position: {
          start: { x: b.start[0], y: b.start[1], z: 3.5 },
          end: { x: b.end[0], y: b.end[1], z: 3.5 },
        },
        properties: { width: 0.3, depth: 0.5, source: b.source },
      });
    });
    (result?.slabs || []).forEach((s) => {
      imported.push({
        id: s.id,
        type: 'slab',
        layer: ws.activeStory,
        boundary: s.boundary,
        properties: { area: s.area, thickness: 0.2, roomId: s.source_room_id },
      });
    });
    if (imported.length > 0) {
      ws.setElements(imported);
      setStartedBlank(true);
      setShowWelcome(false);
    }
  }, [ws]);

  const handleCanonicalImport = useCallback((canonical) => {
    if (!canonical) return;
    const { stories, elements } = adaptCanonicalToWorkspace(canonical);
    if (stories.length > 0) {
      ws.setStories(stories);
      ws.setActiveStory(stories[0].name);
    }
    if (elements.length > 0) {
      ws.setElements(elements);
      setStartedBlank(true);
      setShowWelcome(false);
      autoSave.saveNow?.();
    }
  }, [ws, autoSave]);

  const analysis = useAnalysisEngine(ws.elements, null);
  const onSlabLoadChange = useCallback((key, val) => setSlabLoad((p) => ({ ...p, [key]: val })), []);
  const onOpenDesigner = useCallback((member) => setActiveDesigner(member), []);
  const onCloseDesigner = useCallback(() => setActiveDesigner(null), []);
  const DesignerComponent = activeDesigner
    ? (activeDesigner.properties?.material === 'steel'
        ? DESIGNER_MAP.steel
        : DESIGNER_MAP[activeDesigner.type] || null)
    : null;

  if (activeDesigner) {
    return (
      <Suspense fallback={<PanelFallback />}>
        <MemberDesignerBridge element={activeDesigner} onClose={onCloseDesigner} DesignerComponent={DesignerComponent} />
      </Suspense>
    );
  }

  if ((ws.elements.length === 0 && !startedBlank) || showWelcome) {
    return (
      <>
        <StructuralWelcomeScreen
          onImportPlan={() => setImportOpen(true)}
          onStartFromTemplate={(tpl, els) => {
            setCurrentProjectName(tpl.name);
            setCurrentBuildingName(`${tpl.storeys} Storey(s) · ${tpl.system}`);
            ws.setStories(buildDefaultStories(tpl.storeys || 3, 3.5));
            ws.setElements(els);
            setStartedBlank(true);
            setShowWelcome(false);
          }}
          onStartBlank={({ projectName: pName, storeys }) => {
            setCurrentProjectName(pName || 'New Structural Building');
            setCurrentBuildingName(`${storeys} Storey(s)`);
            ws.setStories(buildDefaultStories(storeys || 3, 3.5));
            ws.setViewMode(VIEW_MODES.GRID_PLAN);
            setStartedBlank(true);
            setShowWelcome(false);
          }}
          onOpenSavedProject={handleOpenSavedProject}
        />
        <DrawingImportScreen isOpen={importOpen} onClose={() => setImportOpen(false)} mode="structural" onImport={handleImportProposals} />
      </>
    );
  }

  const viewport = (
    <div
      className={
        isFullScreen
          ? 'fixed inset-0 z-[90] flex flex-col bg-white dark:bg-[#070D1E] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]'
          : 'flex flex-col flex-1 min-h-0 min-w-0'
      }
    >
      <ViewportHeader viewMode={ws.viewMode} onViewChange={ws.setViewMode} showGrid={showGrid} onToggleGrid={() => setShowGrid(!showGrid)} isFullScreen={isFullScreen} onToggleFullScreen={() => setIsFullScreen(!isFullScreen)} />
      {ws.viewMode === VIEW_MODES.WIREFRAME && (
        <WireframeAnalysisToolbar resultMode={analysis.resultMode} onResultModeChange={analysis.setResultMode} activeCombination={analysis.activeCombination} onCombinationChange={analysis.setActiveCombination} scale={analysis.deformScale} onScaleChange={analysis.setDeformScale} isStale={analysis.isStale} hasResults={Boolean(analysis.analysisResults)} />
      )}
      <ViewportHost
        viewMode={ws.viewMode}
        elements={ws.elements}
        selectedId={ws.selectedId}
        onSelectElement={ws.selectElement}
        showGrid={showGrid}
        scale={analysis.deformScale}
        activeLayer={ws.activeStory}
        grid={ws.grid}
        stories={ws.stories}
        tool={activeTool}
        onToolChange={handleToolChange}
        onElementsSet={ws.setElements}
        onSave={handleSaveProject}
        projectName={currentProjectName}
        buildingName={currentBuildingName}
        onBimFragmentsLoaded={(fragments) => {
          if (fragments) handleCanonicalImport(syncBIMToWorkspace(fragments));
        }}
        analysisResults={analysis.analysisResults}
        resultMode={analysis.resultMode}
      />
    </div>
  );

  if (isPhone) {
    return (
      <MobileWorkspaceShell activeStage={ws.stage} onSelectStage={ws.setStage} buildingName={buildingName || 'Building A'} saveStatus={ws.saveStatus} isStale={analysis.isStale} selectedElement={ws.selectedElement} onOpenDesigner={onOpenDesigner}>
        {viewport}
      </MobileWorkspaceShell>
    );
  }

  return (
    <div className="flex h-full min-w-0 w-full flex-col overflow-hidden bg-gray-50 dark:bg-[#070D1E]">
      <TopAppBar projectName={currentProjectName} buildingName={currentBuildingName} stageLabel={ws.stage} saveStatus={ws.saveStatus} onUndo={ws.undo} onRedo={ws.redo} canUndo={ws.canUndo} canRedo={ws.canRedo} onImportDrawing={() => setImportOpen(true)} onOpenDrawing={() => setFileOpenModalOpen(true)} onSaveProject={handleSaveProject} />
      <StageNavToolbar activeStage={ws.stage} onSelectStage={ws.setStage} isStale={analysis.isStale} />
      <div className="flex items-center justify-between border-b border-gray-200 bg-white px-2 py-1 text-[11px] dark:border-[#1E305C] dark:bg-[#0B132B]">
        <button
          type="button"
          onClick={() => setShowSidebar((v) => !v)}
          className="rounded px-2 py-0.5 font-medium text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {showSidebar ? 'Hide Tree' : 'Show Tree'}
        </button>
        <button
          type="button"
          onClick={() => setShowProps((v) => !v)}
          className="rounded px-2 py-0.5 font-medium text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {showProps ? 'Hide Properties' : 'Show Properties'}
        </button>
      </div>
      <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
        {showSidebar && <ModelTreeSidebar stories={ws.stories.map((s) => s.name)} activeStory={ws.activeStory} onSelectStory={ws.setActiveStory} members={ws.elements} selectedId={ws.selectedId} onSelectMember={ws.selectElement} />}
        <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
          <Suspense fallback={<PanelFallback />}>
            {renderStageContent(ws.stage, ws, analysis, onOpenDesigner, slabLoad, onSlabLoadChange, activeTool, handleToolChange, () => setShowWelcome(true))}
          </Suspense>
          {viewport}
        </div>
        {showProps && <ContextualPropertiesPanel selectedElement={ws.selectedElement} stories={ws.stories} onClose={() => setShowProps(false)} onPropertyChange={ws.updateElementProperty} onDeleteElement={ws.deleteElement} onCopyElement={ws.copyElement} onOpenDesigner={onOpenDesigner} />}
      </div>
      <BottomResultsPanel diagnostics={analysis.diagnostics} isAnalyzing={analysis.isAnalyzing} />
      <DrawingImportScreen isOpen={importOpen} onClose={() => setImportOpen(false)} mode="structural" onImport={handleImportProposals} />
      {importOpen && (
        <div className="fixed bottom-4 right-4 z-[60] w-80 max-w-[90vw] rounded-xl border border-gray-200 dark:border-[#1E305C] bg-white dark:bg-[#0B132B] shadow-2xl overflow-hidden">
          <DrawingImportPanel ws={ws} />
        </div>
      )}
      <FileOpenModal isOpen={fileOpenModalOpen} onClose={() => setFileOpenModalOpen(false)} bimContext={bimCtx} onCanonicalReady={handleCanonicalImport} />
    </div>
  );
}

export default function StructuralWorkspace(props) {
  return (
    <BIMViewerProvider>
      <StructuralWorkspaceInner {...props} />
    </BIMViewerProvider>
  );
}

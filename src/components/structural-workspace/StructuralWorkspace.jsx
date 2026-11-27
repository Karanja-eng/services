/**
 * Fundi Studio — StructuralWorkspace (main orchestrator)
 *
 * The building model is the centre. All stages — model, loads, analysis,
 * design, members, reports — operate on the same building context.
 *
 * <= 100 lines. All heavy sub-panels are in separate modules.
 */
import React, { lazy, Suspense, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { VIEW_MODES } from './types';
import { useWorkspaceState } from './useWorkspaceState';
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

const ModelStagePanel = lazy(() => import('./ModelStagePanel'));
const LoadsManagerPanel = lazy(() => import('./LoadsManagerPanel'));
const AnalysisStagePanel = lazy(() => import('./AnalysisStagePanel'));
const DesignStagePanel = lazy(() => import('./DesignStagePanel'));
const MembersStagePanel = lazy(() => import('./MembersStagePanel'));

const RCBeamDesigner = lazy(() => import('../ReinforcedConcrete/Beams/RCBeamDesigner'));
const ColumnApp = lazy(() => import('../ReinforcedConcrete/Columns/Columnmain'));

const DESIGNER_MAP = { beam: RCBeamDesigner, column: ColumnApp };

function PanelFallback() {
  return (
    <div className="flex h-32 items-center justify-center text-gray-400 text-sm gap-2">
      <Loader2 size={16} className="animate-spin" /> Loading…
    </div>
  );
}

function renderStageContent(stage, ws, analysis, onOpenDesigner, slabLoad, onSlabLoadChange) {
  switch (stage) {
    case 'model':
      return <ModelStagePanel elements={ws.elements} activeLayer={ws.activeStory} onLayerChange={ws.setActiveStory} tool="select" onToolChange={() => {}} onGenerateTemplate={() => {}} onReset={() => ws.setElements([])} />;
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

export default function StructuralWorkspace({ initialElements = [], projectName, buildingName }) {
  const ws = useWorkspaceState(initialElements);
  const [slabLoad, setSlabLoad] = React.useState({ dead: 1.5, live: 3.0 });
  const [showSidebar, setShowSidebar] = React.useState(true);
  const [showProps, setShowProps] = React.useState(true);
  const [showGrid, setShowGrid] = React.useState(true);
  const [isFullScreen, setIsFullScreen] = React.useState(false);
  const [activeDesigner, setActiveDesigner] = React.useState(null);
  const [importOpen, setImportOpen] = React.useState(false);
  const isPhone = useIsPhone();

  const handleImportProposals = useCallback(({ result }) => {
    const imported = [];
    (result?.columns || []).forEach((c) => {
      imported.push({
        id: c.id,
        type: 'column',
        layer: ws.activeStory,
        position: { x: c.position[0], y: 0, z: c.position[1] },
        properties: { width: c.width || 0.3, depth: c.depth || 0.3, height: 3.5, source: c.source },
      });
    });
    (result?.beams || []).forEach((b) => {
      imported.push({
        id: b.id,
        type: 'beam',
        layer: ws.activeStory,
        start: { x: b.start[0], y: 3.5, z: b.start[1] },
        end: { x: b.end[0], y: 3.5, z: b.end[1] },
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
    if (imported.length > 0) ws.setElements(imported);
  }, [ws]);

  const analysis = useAnalysisEngine(ws.elements, null);
  const onSlabLoadChange = useCallback((key, val) => setSlabLoad((p) => ({ ...p, [key]: val })), []);
  const onOpenDesigner = useCallback((member) => setActiveDesigner(member), []);
  const onCloseDesigner = useCallback(() => setActiveDesigner(null), []);
  const DesignerComponent = activeDesigner ? (DESIGNER_MAP[activeDesigner.type] || null) : null;

  if (activeDesigner) {
    return (
      <Suspense fallback={<PanelFallback />}>
        <MemberDesignerBridge element={activeDesigner} onClose={onCloseDesigner} DesignerComponent={DesignerComponent} />
      </Suspense>
    );
  }

  const viewport = (
    <div className="flex flex-col h-full">
      <ViewportHeader viewMode={ws.viewMode} onViewChange={ws.setViewMode} showGrid={showGrid} onToggleGrid={() => setShowGrid(!showGrid)} isFullScreen={isFullScreen} onToggleFullScreen={() => setIsFullScreen(!isFullScreen)} />
      {ws.viewMode === VIEW_MODES.WIREFRAME && (
        <WireframeAnalysisToolbar resultMode={analysis.resultMode} onResultModeChange={analysis.setResultMode} activeCombination={analysis.activeCombination} onCombinationChange={analysis.setActiveCombination} scale={analysis.deformScale} onScaleChange={analysis.setDeformScale} isStale={analysis.isStale} hasResults={Boolean(analysis.analysisResults)} />
      )}
      <ViewportHost viewMode={ws.viewMode} elements={ws.elements} selectedId={ws.selectedId} onSelectElement={ws.selectElement} showGrid={showGrid} scale={analysis.deformScale} activeLayer={ws.activeStory} analysisResults={analysis.analysisResults} resultMode={analysis.resultMode} />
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
    <div className="flex h-full flex-col overflow-hidden bg-gray-50 dark:bg-[#070D1E]">
      <TopAppBar projectName={projectName || 'Project'} buildingName={buildingName || 'Building A'} stageLabel={ws.stage} saveStatus={ws.saveStatus} onUndo={ws.undo} onRedo={ws.redo} canUndo={ws.canUndo} canRedo={ws.canRedo} onImportDrawing={() => setImportOpen(true)} />
      <StageNavToolbar activeStage={ws.stage} onSelectStage={ws.setStage} isStale={analysis.isStale} />
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {showSidebar && <ModelTreeSidebar stories={['Floor 1','Floor 2','Floor 3','Floor 4','Floor 5','Floor 6']} activeStory={ws.activeStory} onSelectStory={ws.setActiveStory} members={ws.elements} selectedId={ws.selectedId} onSelectMember={ws.selectElement} />}
        <div className="flex flex-col flex-1 min-w-0">
          <Suspense fallback={<PanelFallback />}>
            {renderStageContent(ws.stage, ws, analysis, onOpenDesigner, slabLoad, onSlabLoadChange)}
          </Suspense>
          {viewport}
        </div>
        {showProps && <ContextualPropertiesPanel selectedElement={ws.selectedElement} onClose={() => setShowProps(false)} onPropertyChange={ws.updateElementProperty} onOpenDesigner={onOpenDesigner} />}
      </div>
      <BottomResultsPanel diagnostics={analysis.diagnostics} isAnalyzing={analysis.isAnalyzing} />
      <DrawingImportScreen isOpen={importOpen} onClose={() => setImportOpen(false)} mode="structural" onImport={handleImportProposals} />
    </div>
  );
}

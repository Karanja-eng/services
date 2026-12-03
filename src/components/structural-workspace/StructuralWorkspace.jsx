/**
 * Fundi Studio — StructuralWorkspace (Four-Zone Instrument Shell)
 */
import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  Activity,
  Box,
  ChevronDown,
  ChevronUp,
  Columns,
  Download,
  FileText,
  FolderOpen,
  Grid3x3,
  Layers,
  Loader2,
  MoreHorizontal,
  PanelLeftOpen,
  PanelRightOpen,
  Play,
  Plus,
  Redo2,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Undo2,
  Upload,
  Weight,
  X,
} from 'lucide-react';
import { API_BASE } from '../../config/runtime';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { VIEW_MODES, SAVE_STATUSES, WORKSPACE_STAGES } from './types';
import { useWorkspaceState, buildDefaultStories } from './useWorkspaceState';
import { StructuralGrid } from '../ReinforcedConcrete/FramedandTall/StructuralClasses';
import { useAnalysisEngine } from './useAnalysisEngine';
import { usePlacementMode } from './usePlacementMode';
import ElementTreePanel from './ElementTreePanel';
import PropertiesInspectorPanel from './PropertiesInspectorPanel';
import ViewportHost from './ViewportHost';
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
import styles from './StructuralWorkspace.module.css';

const StageModelPanel = lazy(() => import('./StageModelPanel'));
const StageLoadsPanel = lazy(() => import('./StageLoadsPanel'));
const StageAnalysisPanel = lazy(() => import('./StageAnalysisPanel'));
const StageDesignPanel = lazy(() => import('./StageDesignPanel'));
const StageMembersPanel = lazy(() => import('./StageMembersPanel'));
const StageReportsPanel = lazy(() => import('./StageReportsPanel'));

const RCBeamDesigner = lazy(() => import('../ReinforcedConcrete/Beams/RCBeamDesigner'));
const ColumnApp = lazy(() => import('../ReinforcedConcrete/Columns/Columnmain'));
const SteelDesignApp = lazy(() => import('../SteelDesign/steel_design_app'));

const DESIGNER_MAP = { beam: RCBeamDesigner, column: ColumnApp, steel: SteelDesignApp };
const WIDTHS_KEY = 'fundi_ws_panel_widths';
const COLLAPSE_KEY = 'fundi_ws_panel_collapse';

function loadStoredJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function PanelFallback() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 96, gap: 8, color: 'var(--ws-text-muted)', fontSize: 12 }}>
      <Loader2 size={15} /> Loading…
    </div>
  );
}

function StructuralWorkspaceInner({ initialElements = [], projectName, buildingName, isDark = true }) {
  const ws = useWorkspaceState(initialElements);
  const bimCtx = useBIMViewerContext();
  const isPhone = useIsPhone();

  const [panelWidths, setPanelWidths] = useState(() => loadStoredJson(WIDTHS_KEY, { left: 240, right: 280 }));
  const [panelCollapse, setPanelCollapse] = useState(() => loadStoredJson(COLLAPSE_KEY, { left: false, right: false }));
  const [stageDrawerOpen, setStageDrawerOpen] = useState(true);
  const [contextStripOpen, setContextStripOpen] = useState(true);
  const ribbonTouchYRef = useRef(null);
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [wireframeMode, setWireframeMode] = useState(false);
  const [viewPreset, setViewPreset] = useState('iso');
  const [activeDesigner, setActiveDesigner] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [fileOpenModalOpen, setFileOpenModalOpen] = useState(false);
  const [startedBlank, setStartedBlank] = useState(initialElements.length > 0);
  const [showWelcome, setShowWelcome] = useState(false);
  const [activeTool, setActiveTool] = useState('select');
  const [projectId, setProjectId] = useState(null);
  const [currentProjectName, setCurrentProjectName] = useState(projectName || 'Fundi Tower');
  const [currentBuildingName, setCurrentBuildingName] = useState(buildingName || 'Building A');

  const placementMode = usePlacementMode(null);
  const dragStateRef = useRef(null);

  const autoSave = useAutoSave({
    ws,
    projectName: currentProjectName,
    buildingName: currentBuildingName,
    projectId,
    enabled: startedBlank,
  });

  const analysis = useAnalysisEngine(
    ws.elements,
    useCallback((data, stamp) => {
      const forces = data?.member_forces ?? data?.results?.member_forces ?? {};
      ws.updateElementsAnalysisResults(forces, stamp?.fingerprint || Date.now());
    }, [ws]),
    ws.slabLoad,
    ws.selfWeight
  );

  // Persist panel widths & collapse
  useEffect(() => {
    try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(panelWidths)); } catch { /* noop */ }
  }, [panelWidths]);
  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(panelCollapse)); } catch { /* noop */ }
  }, [panelCollapse]);

  // Auto-collapse panels on mobile (< 768px)
  useEffect(() => {
    if (isPhone) {
      setPanelCollapse({ left: true, right: true });
    }
  }, [isPhone]);

  // Auto-hide context strip on narrow mobile (< 480px) after 3 s of inactivity
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 480 || !contextStripOpen) return undefined;
    const timer = setTimeout(() => setContextStripOpen(false), 3000);
    return () => clearTimeout(timer);
  }, [contextStripOpen, ws.stage]);

  // Engineering Library handoff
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

  // Drag resize handlers
  useEffect(() => {
    const onMove = (e) => {
      const d = dragStateRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      if (d.side === 'left') {
        const next = Math.max(180, Math.min(400, d.startWidth + dx));
        setPanelWidths((p) => ({ ...p, left: next }));
      } else {
        const next = Math.max(180, Math.min(400, d.startWidth - dx));
        setPanelWidths((p) => ({ ...p, right: next }));
      }
    };
    const onUp = () => { dragStateRef.current = null; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const handleToolChange = useCallback((nextTool) => {
    setActiveTool(nextTool);
    if (nextTool === 'select') {
      placementMode.cancelPlacement();
    } else {
      placementMode.beginPlacement(nextTool);
    }
  }, [placementMode]);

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
          slabLoad: ws.slabLoad,
        },
      });
      ws.setSaveStatus(SAVE_STATUSES.SAVED);
    } catch {
      ws.setSaveStatus(SAVE_STATUSES.FAILED);
    }
  }, [projectId, currentProjectName, currentBuildingName, ws]);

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

  const DesignerComponent = activeDesigner
    ? (activeDesigner.properties?.material === 'steel'
      ? DESIGNER_MAP.steel
      : DESIGNER_MAP[activeDesigner.type] || null)
    : null;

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

  const renderContextStrip = () => {
    switch (ws.stage) {
      case 'model':
        return (
          <>
            <button type="button" className={`${styles.wsStripBtn} ${activeTool === 'column' ? styles.active : ''}`} onClick={() => handleToolChange(activeTool === 'column' ? 'select' : 'column')}><Columns size={14} /> + Column</button>
            <button type="button" className={`${styles.wsStripBtn} ${activeTool === 'beam' ? styles.active : ''}`} onClick={() => handleToolChange(activeTool === 'beam' ? 'select' : 'beam')}><Box size={14} /> + Beam</button>
            <button type="button" className={`${styles.wsStripBtn} ${activeTool === 'slab' ? styles.active : ''}`} onClick={() => handleToolChange(activeTool === 'slab' ? 'select' : 'slab')}><Square size={14} /> + Slab</button>
            <button type="button" className={`${styles.wsStripBtn} ${activeTool === 'wall' ? styles.active : ''}`} onClick={() => handleToolChange(activeTool === 'wall' ? 'select' : 'wall')}><Layers size={14} /> + Wall</button>
            <span className={styles.wsStripDivider} />
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}><Grid3x3 size={14} /> Grid Editor</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}><SlidersHorizontal size={14} /> Stories</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => setFileOpenModalOpen(true)}><Upload size={14} /> Import IFC</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => ws.setViewMode(VIEW_MODES.CAD)}><Download size={14} /> Export DXF</button>
          </>
        );
      case 'loads':
        return (
          <>
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}><Plus size={14} /> Load Pattern</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}><Weight size={14} /> Point Load</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}><Weight size={14} /> UDL</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}><Square size={14} /> Area Load</button>
            <button type="button" className={`${styles.wsStripBtn} ${ws.selfWeight ? styles.active : ''}`} onClick={() => ws.toggleSelfWeight()}>
              Self-weight {ws.selfWeight ? '●' : '○'}
            </button>
            <span className={styles.wsStripDivider} />
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}>Load Combos</button>
          </>
        );
      case 'analysis':
        return (
          <>
            <button type="button" className={`${styles.wsStripBtn} ${styles.primary}`} onClick={() => analysis.runAnalysis(ws.elements)} disabled={analysis.isAnalyzing}>
              <Play size={14} /> Run Analysis
            </button>
            <select value={analysis.analysisMethod} onChange={(e) => analysis.setAnalysisMethod(e.target.value)} className={styles.wsStripSelect}>
              <option value="orchestrator_auto">engine: Auto</option>
              <option value="anastruct">engine: anaStruct</option>
              <option value="pynite">engine: PyNite</option>
              <option value="opensees">engine: OpenSees</option>
            </select>
            <span className={styles.wsStripDivider} />
            <button type="button" className={styles.wsStripBtn} onClick={() => ws.setViewMode(VIEW_MODES.WIREFRAME)}>View: Forces</button>
            <span style={{ fontSize: 11, color: 'var(--ws-text-muted)' }}>Scale: {analysis.deformScale}×</span>
            <button type="button" className={styles.wsStripBtn} onClick={() => ws.setStage('reports')}>Export Results</button>
          </>
        );
      case 'design':
        return (
          <>
            <button type="button" className={`${styles.wsStripBtn} ${styles.primary}`} onClick={() => setStageDrawerOpen(true)}>
              <ShieldCheck size={14} /> Run Design Checks
            </button>
            <span className={styles.wsStripBtn}>code: Eurocode</span>
            <span className={styles.wsStripDivider} />
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}>View: Utilization</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => ws.setStage('reports')}>Export Report</button>
          </>
        );
      case 'members':
        return (
          <>
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}>Filter: All</button>
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}>Sort: By story</button>
            <span className={styles.wsStripDivider} />
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}>Schedule</button>
          </>
        );
      case 'reports':
        return (
          <>
            <button type="button" className={`${styles.wsStripBtn} ${styles.primary}`} onClick={() => setStageDrawerOpen(true)}>
              <FileText size={14} /> Generate Report
            </button>
            <span className={styles.wsStripDivider} />
            <button type="button" className={styles.wsStripBtn} onClick={() => setStageDrawerOpen(true)}>Sections</button>
          </>
        );
      default:
        return null;
    }
  };

  const renderStageDrawerContent = () => {
    switch (ws.stage) {
      case 'model':
        return (
          <StageModelPanel
            stories={ws.stories}
            activeStory={ws.activeStory}
            onSelectStory={ws.setActiveStory}
            onStoriesChange={ws.setStories}
            grid={ws.grid}
            onGridUpdate={ws.refreshGrid}
            placementMode={placementMode}
            onSelectElementType={handleToolChange}
            onOpenTemplates={() => setShowWelcome(true)}
          />
        );
      case 'loads':
        return (
          <StageLoadsPanel
            slabDeadLoad={ws.slabLoad.dead}
            slabLiveLoad={ws.slabLoad.live}
            onSlabLoadChange={(k, v) => ws.setSlabLoad((p) => ({ ...p, [k]: v }))}
            selfWeight={ws.selfWeight}
            onToggleSelfWeight={ws.toggleSelfWeight}
            selectedElement={ws.selectedElement}
            onPropertyChange={ws.updateElementProperty}
          />
        );
      case 'analysis':
        return (
          <StageAnalysisPanel
            analysisMethod={analysis.analysisMethod}
            onMethodChange={analysis.setAnalysisMethod}
            onRunAnalysis={() => analysis.runAnalysis(ws.elements)}
            isAnalyzing={analysis.isAnalyzing}
            isStale={analysis.isStale}
            diagnostics={analysis.diagnostics}
            analysisResults={analysis.analysisResults}
            elements={ws.elements}
          />
        );
      case 'design':
        return (
          <StageDesignPanel
            members={ws.elements}
            hasAnalysis={Boolean(analysis.analysisResults)}
            isStale={analysis.isStale}
            onRunAnalysis={() => analysis.runAnalysis(ws.elements)}
            onOpenDesigner={setActiveDesigner}
          />
        );
      case 'members':
        return (
          <StageMembersPanel
            members={ws.elements}
            selectedId={ws.selectedId}
            onSelectMember={ws.selectElement}
            onOpenDesigner={setActiveDesigner}
          />
        );
      case 'reports':
        return (
          <StageReportsPanel
            projectName={currentProjectName}
            buildingName={currentBuildingName}
            stories={ws.stories}
            elements={ws.elements}
            slabLoad={ws.slabLoad}
            hasAnalysis={Boolean(analysis.analysisResults)}
            analysisResults={analysis.analysisResults}
          />
        );
      default:
        return null;
    }
  };

  const fpShort = analysis.currentFingerprint ? String(analysis.currentFingerprint).slice(-8) : '--------';
  const designedCount = ws.elements.filter((e) => typeof e.analysisResults?.utilization === 'number').length;

  return (
    <div className={styles.wsShell} data-theme={isDark ? 'dark' : 'light'}>
      {/* 1. Stage Ribbon (48 px) */}
      <div
        className={styles.wsRibbonWrapper}
        onTouchStart={(e) => {
          ribbonTouchYRef.current = e.touches?.[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          const startY = ribbonTouchYRef.current;
          const endY = e.changedTouches?.[0]?.clientY ?? null;
          if (startY !== null && endY !== null && endY - startY > 24) {
            setContextStripOpen(true);
          }
          ribbonTouchYRef.current = null;
        }}
      >
        <header className={styles.wsRibbon}>
          <div className={styles.wsBrand}>
            <span className={styles.wsBrandTitle}>FUNDI STUDIO</span>
            <span className={styles.wsBrandSub}>{currentProjectName}</span>
          </div>

          <nav className={styles.wsStageGroup} aria-label="Engineering stages">
            {WORKSPACE_STAGES.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  ws.setStage(st.id);
                  setStageDrawerOpen(true);
                }}
                className={`${styles.wsRibbonStage} ${ws.stage === st.id ? styles.active : ''}`}
              >
                {st.label}
              </button>
            ))}
          </nav>

          <div className={styles.wsRibbonActions}>
            <button type="button" className={styles.wsIconBtn} onClick={ws.undo} disabled={!ws.canUndo} title="Undo">
              <Undo2 size={13} />
            </button>
            <button type="button" className={styles.wsIconBtn} onClick={ws.redo} disabled={!ws.canRedo} title="Redo">
              <Redo2 size={13} />
            </button>
            <button type="button" className={styles.wsIconBtn} onClick={() => setImportOpen(true)} title="Import Drawing">
              <FolderOpen size={13} /> Import
            </button>
            <button type="button" className={styles.wsIconBtn} onClick={handleSaveProject} title="Save Project">
              <Save size={13} /> {ws.saveStatus === SAVE_STATUSES.SAVING ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className={`${styles.wsIconBtn} ${styles.wsMobileOnly}`}
              onClick={() => setContextStripOpen((v) => !v)}
              title="Toggle action strip"
              aria-expanded={contextStripOpen}
            >
              <MoreHorizontal size={13} />
            </button>
          </div>
        </header>
      </div>

      {/* 2. Context Action Strip (32 px) */}
      {contextStripOpen && (
        <div
          className={styles.wsContextStrip}
          onPointerDown={() => {
            if (typeof window !== 'undefined' && window.innerWidth < 480) {
              setContextStripOpen(true);
            }
          }}
        >
          {renderContextStrip()}
          <button
            type="button"
            className={styles.wsStripBtn}
            style={{ marginLeft: 'auto' }}
            onClick={() => setStageDrawerOpen((v) => !v)}
            title={stageDrawerOpen ? 'Collapse stage panel' : 'Expand stage panel'}
          >
            {stageDrawerOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            <span>{stageDrawerOpen ? 'Hide Panel' : 'Show Panel'}</span>
          </button>
        </div>
      )}

      {/* 3. Main Four-Zone Body */}
      <div className={styles.wsBody}>
        {/* Left Panel: Element Tree */}
        {panelCollapse.left ? (
          <div className={styles.wsRail}>
            <button
              type="button"
              className={styles.wsRailBtn}
              onClick={() => setPanelCollapse((p) => ({ ...p, left: false }))}
              title="Expand Model Explorer"
            >
              <PanelLeftOpen size={14} />
            </button>
          </div>
        ) : (
          <>
            <aside className={styles.wsLeftPanel} style={{ width: panelWidths.left }}>
              <ElementTreePanel
                projectName={currentProjectName}
                stories={ws.stories}
                activeStory={ws.activeStory}
                onSelectStory={ws.setActiveStory}
                elements={ws.elements}
                grid={ws.grid}
                selectedId={ws.selectedId}
                onSelectElement={ws.selectElement}
                onDuplicateElement={ws.copyElement}
                onDeleteElement={ws.deleteElement}
                onEditElement={(id) => {
                  ws.selectElement(id);
                  setPanelCollapse((p) => ({ ...p, right: false }));
                }}
                isStale={analysis.isStale}
                onCollapse={() => setPanelCollapse((p) => ({ ...p, left: true }))}
              />
            </aside>
            <div
              className={styles.wsDragHandle}
              onMouseDown={(e) => {
                dragStateRef.current = { side: 'left', startX: e.clientX, startWidth: panelWidths.left };
              }}
            />
          </>
        )}

        {/* Center: Stage Drawer + Viewport */}
        <div className={styles.wsCenterColumn}>
          {stageDrawerOpen && (
            <div className={styles.wsStageDrawer}>
              <Suspense fallback={<PanelFallback />}>
                {renderStageDrawerContent()}
              </Suspense>
            </div>
          )}

          <div className={styles.wsViewport}>
            <ViewportHost
              viewMode={ws.viewMode}
              onViewChange={ws.setViewMode}
              elements={ws.elements}
              selectedId={ws.selectedId}
              onSelectElement={ws.selectElement}
              showGrid={showGrid}
              onToggleGrid={() => setShowGrid((v) => !v)}
              showAxes={showAxes}
              onToggleAxes={() => setShowAxes((v) => !v)}
              wireframeMode={wireframeMode}
              onToggleWireframe={() => setWireframeMode((v) => !v)}
              viewPreset={viewPreset}
              onViewPresetChange={setViewPreset}
              scale={analysis.deformScale}
              onScaleChange={analysis.setDeformScale}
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
              onResultModeChange={analysis.setResultMode}
              isStale={analysis.isStale}
              onRunAnalysis={() => {
                ws.setStage('analysis');
                analysis.runAnalysis(ws.elements);
              }}
              placementMode={placementMode}
              onAddElements={ws.addElements}
              onOpenDesigner={setActiveDesigner}
              isDark={isDark}
            />
          </div>
        </div>

        {/* Right Panel: Properties Inspector */}
        {panelCollapse.right ? (
          <div className={styles.wsRail}>
            <button
              type="button"
              className={styles.wsRailBtn}
              onClick={() => setPanelCollapse((p) => ({ ...p, right: false }))}
              title="Expand Properties Inspector"
            >
              <PanelRightOpen size={14} />
            </button>
          </div>
        ) : (
          <>
            <div
              className={styles.wsDragHandle}
              onMouseDown={(e) => {
                dragStateRef.current = { side: 'right', startX: e.clientX, startWidth: panelWidths.right };
              }}
            />
            <aside className={styles.wsRightPanel} style={{ width: panelWidths.right }}>
              <PropertiesInspectorPanel
                selectedElement={ws.selectedElement}
                stories={ws.stories}
                elements={ws.elements}
                projectName={currentProjectName}
                buildingName={currentBuildingName}
                units={ws.units}
                hasAnalysis={Boolean(analysis.analysisResults)}
                isStale={analysis.isStale}
                onPropertyChange={ws.updateElementProperty}
                onDeleteElement={ws.deleteElement}
                onCopyElement={ws.copyElement}
                onOpenDesigner={setActiveDesigner}
                onCollapse={() => setPanelCollapse((p) => ({ ...p, right: true }))}
              />
            </aside>
          </>
        )}
      </div>

      {/* 4. Status Bar (28 px) */}
      <footer className={styles.wsStatusBar}>
        <span>SI ({ws.units}, kN)</span>
        <span>{ws.stories.length} stories | {ws.elements.length} elements</span>
        <button
          type="button"
          className={`${styles.wsStatusItem} ${styles.wsStatusSegmentOptional}`}
          onClick={() => ws.setStage('analysis')}
          title="Switch solver"
        >
          Solver: {analysis.analysisMethod}
        </button>
        <button
          type="button"
          className={styles.wsStatusItem}
          onClick={() => ws.setStage('analysis')}
          style={{ color: analysis.analysisResults ? (analysis.isStale ? 'var(--ws-warn)' : 'var(--ws-ok)') : 'var(--ws-text-muted)' }}
        >
          {analysis.analysisResults ? (analysis.isStale ? '⚠ Stale' : '● Analysed') : '○ Not Analysed'}
        </button>
        <span style={{ color: designedCount > 0 ? 'var(--ws-ok)' : 'var(--ws-text-muted)' }}>
          {designedCount > 0 ? `● Designed (${designedCount})` : '○ Designed'}
        </span>
        <span className={styles.wsStatusSegmentOptional} style={{ marginLeft: 'auto' }}>
          Snap: {ws.gridSnap ? 'ON' : 'OFF'} · fp: {fpShort}
        </span>
      </footer>

      {/* Member Designer Drawer (480 px) */}
      {activeDesigner && (
        <div className={styles.wsRightDrawer} style={{ width: 480 }}>
          <div className={styles.wsPanelHeader}>
            <span>Member Designer — {activeDesigner.id}</span>
            <button type="button" onClick={() => setActiveDesigner(null)} style={{ background: 'transparent', border: 'none', color: 'var(--ws-text-muted)', cursor: 'pointer' }}>
              <X size={14} />
            </button>
          </div>
          <div style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
            <Suspense fallback={<PanelFallback />}>
              <MemberDesignerBridge
                element={activeDesigner}
                onClose={() => setActiveDesigner(null)}
                DesignerComponent={DesignerComponent}
              />
            </Suspense>
          </div>
        </div>
      )}

      <DrawingImportScreen isOpen={importOpen} onClose={() => setImportOpen(false)} mode="structural" onImport={handleImportProposals} />
      {importOpen && (
        <div style={{ position: 'fixed', bottom: 36, right: 16, zIndex: 60, width: 320, maxWidth: '90vw', borderRadius: 8, border: '1px solid var(--ws-border-hi)', background: 'var(--ws-surface)', overflow: 'hidden' }}>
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

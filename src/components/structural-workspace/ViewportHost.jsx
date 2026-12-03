/**
 * Fundi Studio — Viewport Host
 * Wraps 3D, Plan, CAD, BIM, and Results (Force Diagram Viewer) views.
 */
import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Play } from 'lucide-react';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { VIEW_MODES, ANALYSIS_RESULT_MODES } from './types';
import { builderToCanonicalModel } from '../ReinforcedConcrete/FramedandTall/builderModelAdapter';
import { generateStructuralDxfUrl } from './structuralDxfGenerator';
import { toPaletteElement, fromPaletteElement } from './canonicalBridgeAdapter';
import MemberResultsDrawer from './MemberResultsDrawer';
import styles from './StructuralWorkspace.module.css';

// RENAMED: VIEW_WIREFRAME → VIEW_RESULTS (see A.4.1)
const VIEW_RESULTS = VIEW_MODES.WIREFRAME;

const Structure3DView = lazy(() => import('../interop/Structure3DView'));
const CadDxfViewer = lazy(() => import('../interop/CadDxfViewer'));
const BIMViewer = lazy(() => import('../bim_components/BIMViewer'));
const CADViewer = lazy(() => import('../bim_components/CADViewer'));
const WorkspaceCanvas = lazy(() => import('../bim_components/pallete/WorkspaceCanvas'));
const ElementPalette = lazy(() => import('../bim_components/pallete/ElementPalette'));

function Spinner() {
  return (
    <div style={{ display: 'flex', height: '100%', width: '100%', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--ws-text-muted)', fontSize: 12 }}>
      <Loader2 size={16} />
      <span>Loading view…</span>
    </div>
  );
}

const RESULTS_DIAGRAMS = [
  { id: ANALYSIS_RESULT_MODES.MOMENT, label: 'BMD', unit: 'kNm', title: 'Bending Moment' },
  { id: ANALYSIS_RESULT_MODES.SHEAR, label: 'SFD', unit: 'kN', title: 'Shear Force' },
  { id: ANALYSIS_RESULT_MODES.AXIAL, label: 'Axial', unit: 'kN', title: 'Axial Force' },
  { id: ANALYSIS_RESULT_MODES.DEFORMED, label: 'Defl', unit: 'mm', title: 'Deflection' },
  { id: ANALYSIS_RESULT_MODES.REACTIONS, label: 'Reactions', unit: 'kN', title: 'Support Reactions' },
];

const VIEW_TABS = [
  { id: VIEW_MODES.VIEW_3D, label: '3D', shortLabel: '3D' },
  { id: VIEW_MODES.GRID_PLAN, label: 'Plan', shortLabel: 'Plan' },
  { id: VIEW_MODES.CAD, label: 'CAD', shortLabel: 'CAD' },
  { id: VIEW_MODES.IFC_BIM, label: 'BIM', shortLabel: 'BIM' },
  { id: VIEW_RESULTS, label: 'Results', shortLabel: 'Res' },
];

export default function ViewportHost({
  viewMode,
  onViewChange,
  elements,
  selectedId,
  onSelectElement,
  showGrid,
  onToggleGrid,
  showAxes = true,
  onToggleAxes,
  wireframeMode = false,
  onToggleWireframe,
  viewPreset = 'iso',
  onViewPresetChange,
  scale = 25,
  onScaleChange,
  activeLayer,
  analysisResults,
  resultMode = ANALYSIS_RESULT_MODES.MOMENT,
  onResultModeChange,
  isStale = false,
  onRunAnalysis,
  grid,
  stories,
  tool = 'select',
  onToolChange,
  onElementsSet,
  onSave,
  projectName,
  buildingName,
  onBimFragmentsLoaded,
  onOpenDesigner,
  dxfUrl = null,
  isDark = true,
}) {
  const isPhone = useIsPhone();
  const [generatedDxf, setGeneratedDxf] = useState({ url: null, isBlob: false });
  const [envelope, setEnvelope] = useState(false);
  const [animateDeform, setAnimateDeform] = useState(false);
  const [animScale, setAnimScale] = useState(scale);
  const [drawerElementId, setDrawerElementId] = useState(null);

  useEffect(() => {
    setAnimScale(scale);
  }, [scale]);

  useEffect(() => {
    if (!animateDeform || viewMode !== VIEW_RESULTS) return undefined;
    let frameId;
    const start = performance.now();
    const tick = (now) => {
      const t = ((now - start) % 2000) / 2000;
      const factor = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
      setAnimScale(Math.max(1, Math.round(scale * factor)));
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [animateDeform, viewMode, scale]);

  const wsForCanvas = useMemo(() => ({
    elements: (elements || []).map(toPaletteElement),
    stories: stories || [],
    activeStory: activeLayer || 'Floor 1',
    grid: grid?.spacingX ? grid : { spacingX: grid?.spacing || 5, spacingY: grid?.spacing || 5, originX: 0, originY: 0 },
    setElements: (updater) => {
      if (!onElementsSet) return;
      onElementsSet((prev) => {
        const prevPalette = prev.map(toPaletteElement);
        const nextPalette = typeof updater === 'function' ? updater(prevPalette) : updater;
        return nextPalette.map((item) => fromPaletteElement(item, stories));
      });
    },
  }), [elements, stories, activeLayer, grid, onElementsSet]);

  const canonicalModel = useMemo(() => {
    try {
      const { model } = builderToCanonicalModel({ elements: elements || [] });
      return model;
    } catch {
      return null;
    }
  }, [elements]);

  useEffect(() => {
    if (viewMode !== VIEW_MODES.CAD) return undefined;
    let cancelled = false;
    let blobToRevoke = null;

    generateStructuralDxfUrl({
      elements: elements || [],
      activeStory: activeLayer || 'Floor 1',
      projectName: projectName || 'Fundi Studio Project',
      buildingName: buildingName || 'Building A',
      grid,
    }).then((res) => {
      if (cancelled) {
        if (res.isBlob && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (res.isBlob) blobToRevoke = res.url;
      setGeneratedDxf({ url: res.url, isBlob: res.isBlob });
    });

    return () => {
      cancelled = true;
      if (blobToRevoke) URL.revokeObjectURL(blobToRevoke);
    };
  }, [viewMode, elements, activeLayer, projectName, buildingName, grid]);

  const isResultsView = viewMode === VIEW_RESULTS;
  const is3dOrResults = viewMode === VIEW_MODES.VIEW_3D || isResultsView;
  const activeDiagMeta = RESULTS_DIAGRAMS.find((d) => d.id === resultMode) || RESULTS_DIAGRAMS[0];
  const drawerElement = useMemo(
    () => (drawerElementId ? (elements || []).find((el) => el.id === drawerElementId) || null : null),
    [drawerElementId, elements]
  );

  const legendRange = useMemo(() => {
    const forces = analysisResults?.member_forces || analysisResults?.results?.member_forces || {};
    let min = 0;
    let max = 0;
    Object.values(forces).forEach((f) => {
      const val = resultMode === ANALYSIS_RESULT_MODES.SHEAR
        ? Number(f?.V ?? f?.Vmax ?? 0)
        : resultMode === ANALYSIS_RESULT_MODES.AXIAL
        ? Number(f?.N ?? 0)
        : Number(f?.M ?? f?.Mmax ?? 0);
      if (val < min) min = val;
      if (val > max) max = val;
    });
    return { min, max };
  }, [analysisResults, resultMode]);

  const handleSelect = (id) => {
    onSelectElement?.(id);
    if (isResultsView && id) setDrawerElementId(id);
  };

  return (
    <div data-canvas-interactive="true" style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', position: 'relative', overflow: 'hidden', background: 'var(--ws-bg)' }}>
      {/* Results Toolbar (36 px) when Results View is active */}
      {isResultsView && (
        <div className={styles.wsResultsToolbar}>
          {RESULTS_DIAGRAMS.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => onResultModeChange?.(d.id)}
              className={`${styles.wsStripBtn} ${resultMode === d.id ? styles.active : ''}`}
              title={d.title}
            >
              {d.label} {resultMode === d.id ? '●' : ''}
            </button>
          ))}
          <span className={styles.wsStripDivider} />
          <span style={{ fontSize: 11, color: 'var(--ws-text-muted)' }}>Scale</span>
          <button type="button" className={styles.wsStripBtn} onClick={() => onScaleChange?.(Math.max(5, scale - 10))}>▼</button>
          <span style={{ fontFamily: 'var(--ws-mono)', fontSize: 11 }}>{scale}×</span>
          <button type="button" className={styles.wsStripBtn} onClick={() => onScaleChange?.(Math.min(200, scale + 10))}>▲</button>
          <span className={styles.wsStripDivider} />
          <button
            type="button"
            className={`${styles.wsStripBtn} ${envelope ? styles.active : ''}`}
            onClick={() => setEnvelope((v) => !v)}
          >
            Envelope
          </button>
          <button
            type="button"
            className={`${styles.wsStripBtn} ${animateDeform ? styles.active : ''}`}
            onClick={() => setAnimateDeform((v) => !v)}
            disabled={!analysisResults}
          >
            {animateDeform ? 'Pause ❚❚' : 'Animate ▶'}
          </button>
        </div>
      )}

      <div style={{ flex: 1, position: 'relative', minHeight: 0, overflow: 'hidden' }}>
        {/* Top-Right View Switcher */}
        {onViewChange && (
          <div className={styles.wsViewSwitcher}>
            {VIEW_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onViewChange(tab.id)}
                className={`${styles.wsViewBtn} ${viewMode === tab.id ? styles.active : ''}`}
              >
                {isPhone ? tab.shortLabel : tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Top-Left Viewport Overlay Controls (3D & Results) */}
        {is3dOrResults && (
          <div className={styles.wsViewportPill}>
            {['front', 'top', 'iso'].map((vp) => (
              <button
                key={vp}
                type="button"
                onClick={() => onViewPresetChange?.(vp)}
                className={`${styles.wsPillBtn} ${viewPreset === vp ? styles.active : ''}`}
                style={{ textTransform: 'capitalize' }}
              >
                {vp}
              </button>
            ))}
            <span className={styles.wsStripDivider} />
            <button
              type="button"
              onClick={onToggleWireframe}
              className={`${styles.wsPillBtn} ${wireframeMode || isResultsView ? styles.active : ''}`}
              title="Toggle wireframe"
            >
              {isPhone ? 'WF' : 'Wireframe'} {wireframeMode || isResultsView ? '●' : '○'}
            </button>
            <button
              type="button"
              onClick={onToggleAxes}
              className={`${styles.wsPillBtn} ${showAxes ? styles.active : ''}`}
              title="Toggle axes"
            >
              {isPhone ? 'AX' : 'Axes'} {showAxes ? '●' : '○'}
            </button>
            <button
              type="button"
              onClick={onToggleGrid}
              className={`${styles.wsPillBtn} ${showGrid ? styles.active : ''}`}
              title="Toggle grid"
            >
              {isPhone ? 'GR' : 'Grid'} {showGrid ? '●' : '○'}
            </button>
          </div>
        )}

        <Suspense fallback={<Spinner />}>
          {is3dOrResults && (
            <Structure3DView
              model={canonicalModel}
              analysis={analysisResults}
              analysisState={isStale ? 'stale' : analysisResults ? 'current' : 'none'}
              selectedId={selectedId}
              onSelect={handleSelect}
              isDark={isDark}
              showGrid={showGrid}
              showAxes={showAxes}
              wireframeMode={isResultsView || wireframeMode}
              resultsMode={isResultsView ? resultMode : null}
              externalViewPreset={viewPreset}
              externalDeformationScale={animateDeform ? animScale : scale}
              hideBuiltInControls={true}
            />
          )}

          {viewMode === VIEW_MODES.GRID_PLAN && (
            <div style={{ display: 'flex', height: '100%', width: '100%', minHeight: 300 }}>
              <ElementPalette activeTool={tool} onToolChange={onToolChange} isDark={isDark} />
              <WorkspaceCanvas
                ws={wsForCanvas}
                activeTool={tool}
                onToolChange={onToolChange}
                onSave={onSave}
                isDark={isDark}
                selectedId={selectedId}
                onSelect={onSelectElement}
              />
            </div>
          )}

          {viewMode === VIEW_MODES.CAD && (
            <CadDxfViewer dxfUrl={generatedDxf.url || dxfUrl} dark={isDark} height="100%" />
          )}

          {viewMode === VIEW_MODES.IFC_BIM && (
            <BIMViewer onModelLoaded={({ fragments }) => onBimFragmentsLoaded?.(fragments)} />
          )}

          {viewMode === VIEW_MODES.CAD_DRAWING && <CADViewer />}
        </Suspense>

        {/* No-Results Overlay in Results View */}
        {isResultsView && !analysisResults && (
          <div className={styles.wsOverlayNotice}>
            <AlertTriangle size={24} color="var(--ws-warn)" />
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>
              No analysis results yet
            </div>
            <div style={{ fontSize: 12, color: 'var(--ws-text-muted)', maxWidth: 320 }}>
              Run structural analysis to see bending moment, shear force, axial force, and deflection diagrams.
            </div>
            {onRunAnalysis && (
              <button type="button" onClick={onRunAnalysis} className={styles.wsActionBtn}>
                <Play size={13} /> Run Analysis
              </button>
            )}
          </div>
        )}

        {/* Value Legend Strip in Results View */}
        {isResultsView && (
          <div className={styles.wsLegendStrip}>
            <strong>{activeDiagMeta.label}</strong>
            <span>{legendRange.min.toFixed(1)} {activeDiagMeta.unit}</span>
            <div className={styles.wsLegendGradient} />
            <span>+{legendRange.max.toFixed(1)} {activeDiagMeta.unit}</span>
            <span style={{ color: 'var(--ws-text-muted)' }}>Scale: {animateDeform ? animScale : scale}×</span>
          </div>
        )}

        {/* Member Results Drawer on member click in Results View */}
        {isResultsView && drawerElement && (
          <MemberResultsDrawer
            element={drawerElement}
            onClose={() => setDrawerElementId(null)}
            onOpenDesigner={onOpenDesigner}
          />
        )}
      </div>
    </div>
  );
}

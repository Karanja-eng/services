/**
 * Fundi Studio — Viewport Host
 * Wraps the engine-specific view (3D, BIM/IFC, CAD/DXF) and passes a stable
 * canonical structural context to each. Konva 2D has been retired in favour
 * of MLightCAD + generated structural DXF.
 */
import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { VIEW_MODES, ANALYSIS_RESULT_MODES } from './types';
import { builderToCanonicalModel } from '../ReinforcedConcrete/FramedandTall/builderModelAdapter';
import { generateStructuralDxfUrl } from './structuralDxfGenerator';
import { toPaletteElement, fromPaletteElement } from './canonicalBridgeAdapter';

const Structure3DView = lazy(() => import('../interop/Structure3DView'));
const CadDxfViewer = lazy(() => import('../interop/CadDxfViewer'));
const StructuralVisualizationComponent = lazy(() =>
  import('../Drawings/visualise_component')
);
const BIMViewer = lazy(() => import('../bim_components/BIMViewer'));
const CADViewer = lazy(() => import('../bim_components/CADViewer'));
const WorkspaceCanvas = lazy(() => import('../bim_components/pallete/WorkspaceCanvas'));
const ElementPalette = lazy(() => import('../bim_components/pallete/ElementPalette'));

function useIsDarkTheme() {
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined;
    const el = document.documentElement;
    const sync = () => setIsDark(el.classList.contains('dark'));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  return isDark;
}

function Spinner() {
  return (
    <div className="flex h-full w-full items-center justify-center gap-2 text-gray-500 dark:text-slate-400 text-sm">
      <Loader2 size={18} className="animate-spin" />
      <span>Loading view…</span>
    </div>
  );
}

export default function ViewportHost({
  viewMode,
  elements,
  selectedId,
  onSelectElement,
  showGrid,
  scale,
  activeLayer,
  analysisResults,
  resultMode,
  grid,
  stories,
  tool = 'select',
  onToolChange,
  onElementsSet,
  onSave,
  projectName,
  buildingName,
  onBimFragmentsLoaded,
  dxfUrl = null,
}) {
  const isDark = useIsDarkTheme();
  const [generatedDxf, setGeneratedDxf] = useState({ url: null, isBlob: false });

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

  return (
    <div
      data-canvas-interactive="true"
      className="relative flex-1 min-h-[300px] min-w-0 w-full overflow-hidden bg-slate-100 dark:bg-[#070D1E]"
    >
      <Suspense fallback={<Spinner />}>
        {viewMode === VIEW_MODES.VIEW_3D && (
          <Structure3DView
            model={canonicalModel}
            analysis={analysisResults}
            selectedId={selectedId}
            onSelect={onSelectElement}
            isDark={isDark}
            showGrid={showGrid}
          />
        )}

        {viewMode === VIEW_MODES.GRID_PLAN && (
          <div className="flex h-full w-full min-h-[300px]">
            <ElementPalette
              activeTool={tool}
              onToolChange={onToolChange}
              isDark={isDark}
            />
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

        {viewMode === VIEW_MODES.WIREFRAME && (
          <StructuralVisualizationComponent
            componentType="tall_framed_wireframe"
            componentData={{
              elements,
              showDiagrams: {
                moment: resultMode === ANALYSIS_RESULT_MODES.MOMENT,
                shear: resultMode === ANALYSIS_RESULT_MODES.SHEAR,
                deflection: resultMode === ANALYSIS_RESULT_MODES.DEFORMED,
              },
              showForces: Boolean(analysisResults),
              floorHeight: 3.5,
              diagramScale: scale || 25,
            }}
          />
        )}

        {viewMode === VIEW_MODES.CAD && (
          <CadDxfViewer
            dxfUrl={generatedDxf.url || dxfUrl}
            dark={isDark}
            height="100%"
          />
        )}

        {viewMode === VIEW_MODES.IFC_BIM && (
          <BIMViewer
            onModelLoaded={({ fragments }) => onBimFragmentsLoaded?.(fragments)}
          />
        )}

        {viewMode === VIEW_MODES.CAD_DRAWING && (
          <CADViewer />
        )}
      </Suspense>
    </div>
  );
}

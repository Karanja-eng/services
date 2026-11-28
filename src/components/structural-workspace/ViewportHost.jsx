/**
 * Fundi Studio — Viewport Host
 * Wraps the engine-specific view (3D, 2D, Wireframe, CAD) and passes a stable
 * canonical structural context to each.
 */
import React, { Suspense, lazy, useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import { VIEW_MODES, ANALYSIS_RESULT_MODES } from './types';
import { builderToCanonicalModel } from '../ReinforcedConcrete/FramedandTall/builderModelAdapter';

const Structure3DView = lazy(() => import('../interop/Structure3DView'));
const CadDxfViewer = lazy(() => import('../interop/CadDxfViewer'));
const StructuralCanvas = lazy(() =>
  import('../ReinforcedConcrete/FramedandTall/StructuralCanvas').then((m) => ({ default: m.StructuralCanvas }))
);
const StructuralVisualizationComponent = lazy(() =>
  import('../Drawings/visualise_component')
);

function Spinner() {
  return (
    <div className="flex h-full w-full items-center justify-center gap-2 text-gray-400 text-sm">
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
  onElementsAdd,
  onElementDragEnd,
  showGrid,
  scale,
  activeLayer,
  stories,
  layerVisibility,
  analysisResults,
  showDiagrams,
  resultMode,
  tool,
  grid,
  onGridUpdate,
  connections,
  dxfUrl = null,
}) {
  const canonicalModel = useMemo(() => {
    try {
      const { model } = builderToCanonicalModel({ elements: elements || [] });
      return model;
    } catch {
      return null;
    }
  }, [elements]);

  return (
    <div data-canvas-interactive="true" className="relative flex-1 min-h-[300px] min-w-0 w-full overflow-hidden bg-[#141414]">
      <Suspense fallback={<Spinner />}>
        {viewMode === VIEW_MODES.VIEW_3D && (
          <Structure3DView
            model={canonicalModel}
            analysis={analysisResults}
            selectedId={selectedId}
            onSelect={onSelectElement}
          />
        )}

        {viewMode === VIEW_MODES.VIEW_2D && (
          <StructuralCanvas
            elements={elements}
            connections={connections || []}
            onElementClick={(el) => onSelectElement(el ? el.id : null)}
            onElementsAdd={onElementsAdd}
            onElementDragEnd={onElementDragEnd}
            tool={tool || 'select'}
            showGrid={showGrid}
            showDiagrams={showDiagrams || { moment: false, shear: false, deflection: false }}
            scale={scale || 25}
            activeLayer={activeLayer}
            stories={stories}
            layerVisibility={layerVisibility}
            grid={grid}
            onGridUpdate={onGridUpdate}
          />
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
            dxfUrl={dxfUrl}
            dark
            height="100%"
          />
        )}
      </Suspense>
    </div>
  );
}

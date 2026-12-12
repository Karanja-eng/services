import React, { useEffect } from 'react';
import UnifiedViewportMount from '../../bim/UnifiedViewportMount';
import { getViewportHost } from '../../bim/ViewportHost';
import { createStructuralOverlayLayer } from '../../bim/structuralLayer';
import { useProjectContext, useModelVersion } from '../../bim/ProjectContext';

/**
 * Unified Structural 3D View — renders analytical overlay + BIM model
 * inside the single shared ViewportHost (mode: 'structure').
 */
export default function Structure3DView({ className = '', style = {} }) {
  const { store, scheduler } = useProjectContext();
  const version = useModelVersion();

  useEffect(() => {
    const model = store.getModel();
    const analytical = scheduler.getAnalyticalModel();
    const layer = createStructuralOverlayLayer(model, analytical, 'mode:structure', true);
    const host = getViewportHost();
    host.addLayer(layer);
    return () => host.removeLayer('mode:structure');
  }, [store, scheduler, version]);

  return <UnifiedViewportMount mode="structure" className={className} style={style} />;
}

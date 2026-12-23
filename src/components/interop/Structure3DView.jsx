import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import UnifiedViewportMount from '../../bim/UnifiedViewportMount';
import { getViewportHost } from '../../bim/ViewportHost';
import { createBuilderStructuralLayer, createStructuralOverlayLayer } from '../../bim/structuralLayer';
import { useProjectContext, useModelVersion } from '../../bim/ProjectContext';

/**
 * Unified Structural 3D View — renders analytical overlay + BIM model
 * inside the single shared ViewportHost (mode: 'structure').
 */
export default function Structure3DView({ className = '', style = {}, builderElements }) {
  const { store, scheduler } = useProjectContext();
  const version = useModelVersion();
  const hasFittedBuilder = useRef(false);

  useEffect(() => {
    const host = getViewportHost();
    const isBuilderModel = Array.isArray(builderElements);
    const model = store.getModel();
    const layer = isBuilderModel
      ? createBuilderStructuralLayer(builderElements, 'mode:structure', true)
      : createStructuralOverlayLayer(
          model,
          scheduler.getAnalyticalModel(),
          'mode:structure',
          true,
        );
    host.addLayer(layer);
    if (isBuilderModel && layer.group.children.length > 0 && !hasFittedBuilder.current) {
      const bounds = new THREE.Box3().setFromObject(layer.group);
      if (!bounds.isEmpty()) {
        const sphere = bounds.getBoundingSphere(new THREE.Sphere());
        const controls = host.viewer.world.camera.controls;
        void controls.fitToSphere(sphere, false).catch((error) => {
          console.error('Failed to fit Structural Workspace model in 3D view', error);
        });
        hasFittedBuilder.current = true;
      }
    }
    return () => host.removeLayer('mode:structure');
  }, [builderElements, store, scheduler, version]);

  return <UnifiedViewportMount mode="structure" className={className} style={style} />;
}

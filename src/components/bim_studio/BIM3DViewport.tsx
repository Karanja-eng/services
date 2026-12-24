import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Box,
  Compass,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  Move,
  Ruler,
  Scissors,
  Sparkles,
} from 'lucide-react';
import { useBIMModel, useBIMStore, useSelection, useSite } from '../../bim/ProjectContext';
import { getViewportHost } from '../../bim/ViewportHost';
import { buildAnalyticalModel } from '../../bim/AnalyticalModelBuilder';
import type { SceneManager } from '../../bim/engine/scene-manager';
import { buildModelMeshes } from '../../bim/engine/solids';
import { createThreeMaterial } from '../../bim/engine/three-materials';
import { getMaterialDef } from '../../bim/engine/materials';
import { Commands } from '../../bim/engine/bim-store';
import { translateBIMElement } from '../../bim/engine/cad-2d';
import type { BIMElement, BIMModel, MaterialId } from '../../bim/engine/bim-contract';
import type { StructureOverlayState } from './StructureModuleDock';

export type VisualStyle = 'shaded' | 'shaded_edges' | 'wireframe' | 'hidden_line' | 'realistic';
export type ColorByMode = 'material' | 'type' | 'storey' | 'utilisation';

export interface BIM3DViewportProps {
  isDark?: boolean;
  siteLayerVisibility?: Record<string, boolean>;
  structuralOverlays?: StructureOverlayState;
  forceColorBy?: ColorByMode | null;
  onStatusMessage?: (msg: string) => void;
  onLoadSample?: () => void;
  onImportIfc?: () => void;
  onImportDxf?: () => void;
}

const TYPE_COLORS: Record<string, string> = {
  wall: '#e2e8f0',
  column: '#ef4444',
  beam: '#f97316',
  slab: '#a855f7',
  roof: '#64748b',
  door: '#f59e0b',
  window: '#38bdf8',
  stair: '#eab308',
  space: '#22c55e',
};

export default function BIM3DViewport({
  isDark = true,
  siteLayerVisibility,
  structuralOverlays,
  forceColorBy = null,
  onStatusMessage,
  onLoadSample,
  onImportIfc,
  onImportDxf,
}: BIM3DViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const smRef = useRef<SceneManager | null>(null);
  const store = useBIMStore();
  const model = useBIMModel();
  const site = useSite();
  const [selectedIds, setSelectedIds] = useSelection();

  const [visualStyle, setVisualStyle] = useState<VisualStyle>('shaded_edges');
  const [colorBy, setColorBy] = useState<ColorByMode>('material');
  const [xray, setXray] = useState(false);
  const [sectionBoxOn, setSectionBoxOn] = useState(false);
  const [gizmoMode, setGizmoMode] = useState<'none' | 'move'>('none');
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePts, setMeasurePts] = useState<THREE.Vector3[]>([]);
  const [boxSelect, setBoxSelect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [gizmoDrag, setGizmoDrag] = useState<{ startWorld: THREE.Vector3; lastDelta: { x: number; y: number } } | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);

  const colorByRef = useRef<ColorByMode>(colorBy);
  colorByRef.current = colorBy;
  const visualStyleRef = useRef<VisualStyle>(visualStyle);
  visualStyleRef.current = visualStyle;
  const xrayRef = useRef(xray);
  xrayRef.current = xray;

  // Material factory respecting PBR materials, visual style, X-ray, and Color-By
  const materialFactory = useCallback(
    (matId: MaterialId) => {
      const m = store.getModel();
      const def = getMaterialDef(m, matId);
      const mat = createThreeMaterial(def, THREE);
      if (visualStyleRef.current === 'wireframe') {
        mat.wireframe = true;
      } else if (visualStyleRef.current === 'hidden_line') {
        mat.color.set(isDark ? '#1e293b' : '#ffffff');
      }
      if (xrayRef.current) {
        mat.transparent = true;
        mat.opacity = 0.35;
        mat.depthWrite = false;
      }
      return mat;
    },
    [isDark, store],
  );

  const fitCameraToScene = useCallback((sm: SceneManager | null) => {
    if (!sm) return;
    const info = sm.frameInfo();
    const host = getViewportHost();
    const cam = host.viewer.world.camera;
    if (info) {
      const d = Math.max(8, info.radius * 2.2);
      cam.controls?.setLookAt?.(
        info.center.x + d * 0.7,
        info.center.y + d * 0.6,
        info.center.z + d * 0.7,
        info.center.x,
        info.center.y,
        info.center.z,
        true,
      );
    }
    host.invalidate();
  }, []);

  // Mount single ViewportHost + attach SceneManager to store
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let unmount: (() => void) | null = null;
    try {
      const host = getViewportHost();
      const viewer = host.viewer;
      const scene = viewer.world.scene.three;
      const renderer = viewer.world.renderer?.three;
      if (renderer) {
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
      }
      scene.background = null;
      viewer.container.style.background = 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%)';

      // Ensure ground grid + axes helper exist once
      if (!scene.getObjectByName('fundi:ground-grid')) {
        const grid = new THREE.GridHelper(80, 80, 0x3b82f6, isDark ? 0x1e293b : 0xcbd5e1);
        grid.name = 'fundi:ground-grid';
        grid.rotation.x = Math.PI / 2; // Z-up
        scene.add(grid);
        const axes = new THREE.AxesHelper(3);
        axes.name = 'fundi:axes';
        scene.add(axes);
      }

      unmount = host.mount(el);
      const sm = host.attachSceneManager(
        store,
        (elItem: BIMElement, m: BIMModel) => {
          if (host.viewer.hasLoadedIfc() && elItem.ifcGuid) {
            return [];
          }
          const meshes = buildModelMeshes({ ...m, elements: [elItem] });
          if (colorByRef.current === 'type') {
            const c = TYPE_COLORS[elItem.kind] ?? 'generic';
            return meshes.map((md) => ({ ...md, materialId: `type:${c}` }));
          }
          if (colorByRef.current === 'utilisation') {
            const u = (elItem.props?.design as { utilization?: number } | undefined)?.utilization;
            const c = typeof u === 'number' ? (u > 1 ? '#ef4444' : u > 0.8 ? '#f59e0b' : '#22c55e') : '#94a3b8';
            return meshes.map((md) => ({ ...md, materialId: `util:${c}` }));
          }
          return meshes;
        },
        (id: MaterialId) => {
          if (id.startsWith('type:') || id.startsWith('util:')) {
            return new THREE.MeshStandardMaterial({
              color: id.split(':')[1] || '#bbbbbb',
              roughness: 0.6,
              metalness: 0.1,
              wireframe: visualStyleRef.current === 'wireframe',
              transparent: xrayRef.current,
              opacity: xrayRef.current ? 0.35 : 1,
            });
          }
          return materialFactory(id);
        },
      );
      sm.setEdges(visualStyleRef.current === 'shaded_edges' || visualStyleRef.current === 'hidden_line');
      smRef.current = sm;
      fitCameraToScene(sm);
      host.invalidate();
    } catch (err) {
      setContextError(err instanceof Error ? err.message : String(err));
    }

    return () => {
      unmount?.();
      smRef.current = null;
    };
  }, [isDark, materialFactory, store]);

  // Update visual style / X-ray / color-by and auto-fit on model population
  const prevCountRef = useRef<number>(model.elements.length);
  useEffect(() => {
    const sm = smRef.current;
    if (!sm) return;
    if (forceColorBy && forceColorBy !== colorBy) {
      setColorBy(forceColorBy);
    }
    sm.setEdges(visualStyle === 'shaded_edges' || visualStyle === 'hidden_line');
    if (model.elements.length > 0 && prevCountRef.current !== model.elements.length) {
      fitCameraToScene(sm);
    }
    prevCountRef.current = model.elements.length;
    getViewportHost().invalidate();
  }, [visualStyle, colorBy, forceColorBy, xray, model.elements.length, fitCameraToScene]);

  // Sync Structural Analytical / Deformed / Diagram Overlays
  useEffect(() => {
    if (!structuralOverlays) return;
    const anyOn =
      structuralOverlays.showAnalytical ||
      structuralOverlays.showDeformed ||
      structuralOverlays.showMoment ||
      structuralOverlays.showShear ||
      structuralOverlays.showAxial;
    let active = true;
    import('../../bim/structuralLayer').then(({ createStructuralOverlayLayer }) => {
      if (!active) return;
      const host = getViewportHost();
      if (!anyOn) {
        host.setLayerVisible('mode:structure', false);
        host.invalidate();
        return;
      }
      const analytical = buildAnalyticalModel(model);
      const layer = createStructuralOverlayLayer(model, analytical, 'mode:structure', true, {
        deformed: structuralOverlays.showDeformed,
        moment: structuralOverlays.showMoment,
        shear: structuralOverlays.showShear,
        axial: structuralOverlays.showAxial,
      });
      host.addLayer(layer);
      host.invalidate();
    });
    return () => {
      active = false;
    };
  }, [model, structuralOverlays]);

  // Sync Site overlay layers
  useEffect(() => {
    if (!site || !siteLayerVisibility) return;
    let active = true;
    import('../../bim/siteLayers').then(({ createSiteOverlayLayers }) => {
      if (!active) return;
      const host = getViewportHost();
      for (const layer of createSiteOverlayLayers(site)) {
        layer.setVisible(Boolean(siteLayerVisibility[layer.id]));
        host.addLayer(layer);
      }
    });
    return () => {
      active = false;
    };
  }, [site, siteLayerVisibility]);

  // Standard view presets
  const setStandardView = (preset: 'iso' | 'top' | 'front' | 'right') => {
    const host = getViewportHost();
    const cam = host.viewer.world.camera;
    const targets: Record<string, [[number, number, number], [number, number, number]]> = {
      iso: [[18, -18, 14], [4, 4, 1.5]],
      top: [[4, 4, 30], [4, 4, 0]],
      front: [[4, -22, 2], [4, 4, 1.5]],
      right: [[24, 4, 2], [4, 4, 1.5]],
    };
    const [pos, tgt] = targets[preset]!;
    cam.controls?.setLookAt?.(pos[0], pos[1], pos[2], tgt[0], tgt[1], tgt[2], true);
    host.invalidate();
  };

  const toggleSectionBox = () => {
    const sm = smRef.current;
    if (!sm) return;
    const next = !sectionBoxOn;
    setSectionBoxOn(next);
    if (next) {
      sm.setSectionBox({ min: { x: -20, y: -20, z: -2 }, max: { x: 20, y: 20, z: 2.2 } });
      onStatusMessage?.('Section box active (Z <= 2.2m).');
    } else {
      sm.setSectionBox(null);
      onStatusMessage?.('Section box cleared.');
    }
  };

  const getLocalPickPoint = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  return (
    <div className="relative h-full w-full overflow-hidden select-none" data-testid="bim-3d-viewport">
      {/* 3D Canvas Container */}
      <div
        ref={containerRef}
        className="h-full w-full"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          const pt = getLocalPickPoint(e);
          if (e.shiftKey) {
            setBoxSelect({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y });
            return;
          }
          if (gizmoMode === 'move' && selectedIds.length > 0 && smRef.current) {
            const hit = smRef.current.pick(pt);
            if (hit && selectedIds.includes(hit.elementId)) {
              setGizmoDrag({
                startWorld: new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z),
                lastDelta: { x: 0, y: 0 },
              });
            }
          }
        }}
        onMouseMove={(e) => {
          const pt = getLocalPickPoint(e);
          if (boxSelect) {
            setBoxSelect({ ...boxSelect, x1: pt.x, y1: pt.y });
            return;
          }
          if (gizmoDrag) {
            // Simple screen-to-world XY delta
            const dx = (pt.x - e.currentTarget.clientWidth / 2) * 0.01;
            const dy = -(pt.y - e.currentTarget.clientHeight / 2) * 0.01;
            setGizmoDrag({ ...gizmoDrag, lastDelta: { x: dx, y: dy } });
            return;
          }
          smRef.current?.hover(pt);
        }}
        onMouseUp={(e) => {
          if (boxSelect && smRef.current) {
            const hits = smRef.current.pickBox(boxSelect);
            setSelectedIds(hits);
            setBoxSelect(null);
            onStatusMessage?.(`Box selected ${hits.length} element(s).`);
            return;
          }
          if (gizmoDrag) {
            const d = gizmoDrag.lastDelta;
            if (Math.hypot(d.x, d.y) > 0.05) {
              const patches = selectedIds
                .map((id) => model.elements.find((el) => el.id === id))
                .filter((el): el is BIMElement => Boolean(el))
                .map((el) => ({ id: el.id, patch: translateBIMElement(el, d) }));
              if (patches.length) {
                store.execute(Commands.updateElements(patches, '3D Move Gizmo'));
                onStatusMessage?.(`Moved ${patches.length} element(s) in 3D.`);
              }
            }
            setGizmoDrag(null);
            return;
          }
        }}
        onClick={(e) => {
          if (boxSelect || gizmoDrag) return;
          const sm = smRef.current;
          if (!sm) return;
          const pt = getLocalPickPoint(e);
          const hit = sm.click(pt, e.ctrlKey || e.metaKey);
          if (measureMode && hit) {
            const p3 = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
            setMeasurePts((prev) => {
              const next = prev.length >= 2 ? [p3] : [...prev, p3];
              if (next.length === 2) {
                onStatusMessage?.(`Measured distance: ${next[0]!.distanceTo(next[1]!).toFixed(3)} m`);
              }
              return next;
            });
          } else if (hit) {
            const el = store.getElement(hit.elementId);
            onStatusMessage?.(`Selected ${el?.name || hit.elementId} (${el?.kind || 'element'})`);
          }
        }}
        onDoubleClick={(e) => {
          const sm = smRef.current;
          if (!sm) return;
          const hit = sm.pick(getLocalPickPoint(e));
          if (hit) {
            sm.isolate([hit.elementId]);
            setSelectedIds([hit.elementId]);
            onStatusMessage?.(`Isolated ${hit.elementId}. Click "Show All" to restore.`);
          }
        }}
      />

      {/* Box selection marquee */}
      {boxSelect && (
        <div
          className="pointer-events-none absolute border border-sky-400 bg-sky-500/15"
          style={{
            left: Math.min(boxSelect.x0, boxSelect.x1),
            top: Math.min(boxSelect.y0, boxSelect.y1),
            width: Math.abs(boxSelect.x1 - boxSelect.x0),
            height: Math.abs(boxSelect.y1 - boxSelect.y0),
          }}
        />
      )}

      {/* Top-left 3D Toolbar */}
      <div className="absolute left-2 top-2 z-10 flex flex-wrap items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/90 px-1.5 py-1 text-[11px] text-slate-200 backdrop-blur">
        <button
          type="button"
          onClick={() => smRef.current?.fitTo()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-800"
          title="Fit All"
        >
          <Maximize2 size={12} /> Fit
        </button>
        <button
          type="button"
          onClick={() => {
            if (selectedIds.length) smRef.current?.isolate(selectedIds);
          }}
          disabled={!selectedIds.length}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-800 disabled:opacity-40"
          title="Isolate Selected"
        >
          <Eye size={12} /> Isolate
        </button>
        <button
          type="button"
          onClick={() => {
            if (selectedIds.length) smRef.current?.hide(selectedIds);
          }}
          disabled={!selectedIds.length}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-800 disabled:opacity-40"
          title="Hide Selected"
        >
          <EyeOff size={12} /> Hide
        </button>
        <button
          type="button"
          onClick={() => smRef.current?.showAll()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-800"
          title="Show All"
        >
          Show All
        </button>
        <button
          type="button"
          onClick={toggleSectionBox}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${sectionBoxOn ? 'bg-sky-600 text-white' : 'hover:bg-slate-800'}`}
          title="Section Box"
        >
          <Scissors size={12} /> Section
        </button>
        <button
          type="button"
          onClick={() => setXray((v) => !v)}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${xray ? 'bg-sky-600 text-white' : 'hover:bg-slate-800'}`}
          title="X-Ray Transparency"
        >
          <Sparkles size={12} /> X-Ray
        </button>
        <button
          type="button"
          onClick={() => setGizmoMode((m) => (m === 'move' ? 'none' : 'move'))}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${gizmoMode === 'move' ? 'bg-amber-600 text-white' : 'hover:bg-slate-800'}`}
          title="3D Move Gizmo"
        >
          <Move size={12} /> Move
        </button>
        <button
          type="button"
          onClick={() => {
            setMeasureMode((v) => !v);
            setMeasurePts([]);
          }}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${measureMode ? 'bg-emerald-600 text-white' : 'hover:bg-slate-800'}`}
          title="Measure 3D Distance"
        >
          <Ruler size={12} /> Measure
        </button>
        <select
          aria-label="Visual style"
          value={visualStyle}
          onChange={(e) => setVisualStyle(e.target.value as VisualStyle)}
          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px]"
        >
          <option value="shaded_edges">Shaded + Edges</option>
          <option value="shaded">Shaded</option>
          <option value="wireframe">Wireframe</option>
          <option value="hidden_line">Hidden Line</option>
          <option value="realistic">Realistic PBR</option>
        </select>
        <select
          aria-label="Colour by"
          value={colorBy}
          onChange={(e) => setColorBy(e.target.value as ColorByMode)}
          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px]"
        >
          <option value="material">By Material</option>
          <option value="type">By Type</option>
          <option value="storey">By Storey</option>
          <option value="utilisation">By Utilisation</option>
        </select>
      </div>

      {/* Top-right View Cube / Standard Views */}
      <div className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/90 px-1.5 py-1 text-[10px] text-slate-200 backdrop-blur">
        <Compass size={12} className="text-sky-400" />
        {(['iso', 'top', 'front', 'right'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setStandardView(v)}
            className="rounded px-1.5 py-0.5 uppercase hover:bg-slate-800"
          >
            {v}
          </button>
        ))}
      </div>

      {/* Measure readout */}
      {measureMode && measurePts.length === 2 && (
        <div className="absolute bottom-3 left-3 z-10 rounded bg-emerald-950/90 px-2.5 py-1 text-xs font-mono text-emerald-300 border border-emerald-700">
          Distance: {measurePts[0]!.distanceTo(measurePts[1]!).toFixed(3)} m
        </div>
      )}

      {/* Empty state action card — never show a blank black canvas */}
      {model.elements.length === 0 && !contextError && (
        <div
          className="pointer-events-auto absolute inset-0 z-10 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px]"
          data-testid="viewport-empty-state"
        >
          <div className="flex flex-col items-center gap-3 rounded-lg border border-slate-700 bg-slate-900/95 px-6 py-5 text-center shadow-2xl">
            <Box size={28} className="text-sky-400" />
            <div>
              <div className="text-sm font-semibold text-slate-100">No 3D Elements Yet</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Start by loading the sample building, importing IFC/DXF, or drawing in Plan.
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {onLoadSample && (
                <button
                  type="button"
                  onClick={onLoadSample}
                  className="rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                  data-testid="empty-open-sample"
                >
                  Open Sample Building
                </button>
              )}
              {onImportIfc && (
                <button
                  type="button"
                  onClick={onImportIfc}
                  className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                >
                  Import IFC
                </button>
              )}
              {onImportDxf && (
                <button
                  type="button"
                  onClick={onImportDxf}
                  className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                >
                  Import DXF
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fallback notice if WebGL context unavailable */}
      {contextError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 text-xs text-amber-300 p-4">
          <div className="flex items-center gap-2">
            <Box size={16} />
            <span>3D Viewport Notice: {contextError}</span>
          </div>
        </div>
      )}
    </div>
  );
}

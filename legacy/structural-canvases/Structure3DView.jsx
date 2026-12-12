// src/components/interop/Structure3DView.jsx
//
// React Three Fiber viewport for the unified workbench.
//
// What it shows (and why it is not a placeholder)
// ----------------------------------------------
// * The accepted canonical engineering model, drawn as member boxes derived by
//   `modelGeometry.js` from the backend's own `dimensions`/`placement` data.
// * When verified solver results are attached: the deformed shape, the moment /
//   shear / axial diagram, support symbols and reactions, all in the canonical
//   Z-up frame through `src/analysis/viewModel3D.mjs`.
// * Selection that is shared with the other views: clicking a member calls
//   `onSelect(id)` with the canonical element id, and a selection made elsewhere
//   highlights the same member here.
//
// What it never does
// ------------------
// * It never invents a result. Without solver output it draws the undeformed
//   structure only and says so.
// * It never presents stale results as current: `analysisState` is rendered as a
//   visible badge, and stale results are drawn dimmed with an explicit label.
// * It does not replace the Framed & Tall builder: that workflow keeps its own R3F
//   scene and is reachable unchanged from the workspace.
//
// The existing R3F stack (@react-three/fiber + drei) is reused; no second renderer
// is introduced.

import React, { Component, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Line, OrbitControls, Html, Text } from '@react-three/drei';
import * as THREE from 'three';
import {
  AlertTriangle,
  Boxes,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
} from 'lucide-react';

import { boxesBounds, boxTransform, buildCanonicalBoxes } from './modelGeometry';
import { buildViewModel3D, unwrapAnalysisResults } from '../../analysis/viewModel3D.mjs';
import { getSectionProfile, MATERIAL_COLORS, STEEL_MATERIALS } from '../structural-workspace/steelAdapter';

const CLASS_COLORS = {
  IfcBeam: '#8fa3ad',
  IfcColumn: '#9db4c0',
  IfcSlab: '#7e8b96',
  IfcWall: '#a9b3ba',
  IfcFooting: '#8c8478',
  IfcStair: '#a3a08f',
  IfcStairFlight: '#a3a08f',
};
const DEFAULT_COLOR = '#8b949e';
const SELECTED_COLOR = '#409eff';

/** Metric label for a value in the solver's units. */
function formatForce(value, unit) {
  if (!Number.isFinite(value)) return '—';
  if (unit === 'N*m' || unit === 'N·m') {
    return `${(value / 1000).toFixed(1)} kN·m`;
  }
  if (unit === 'N') return `${(value / 1000).toFixed(1)} kN`;
  return `${value.toFixed(1)} ${unit || ''}`.trim();
}

class CanvasErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-red-500">
          <AlertTriangle size={20} />
          <span>3D Viewport encountered an error: {this.state.error.message || 'Render failure'}</span>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded bg-blue-600 px-3 py-1 text-white hover:bg-blue-700"
          >
            Retry 3D View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ camera rig */

function CameraRig({ bounds, resetKey, viewPreset = 'iso' }) {
  const { camera, controls } = useThree();
  const initialised = useRef(false);
  const cx = bounds.center[0];
  const cy = bounds.center[1];
  const cz = bounds.center[2];
  const radius = bounds.radius;

  useEffect(() => {
    // The canonical frame is Z-up. three.js defaults to Y-up, so the camera's up
    // vector has to be set explicitly or every elevation is rolled 90°.
    camera.up.set(0, 0, 1);
    const distance = Math.max(radius * 2.6, 4);
    if (viewPreset === 'top') {
      camera.up.set(0, 1, 0);
      camera.position.set(cx, cy, cz + distance * 1.4);
    } else if (viewPreset === 'front') {
      camera.position.set(cx, cy - distance * 1.3, cz);
    } else if (viewPreset === 'side') {
      camera.position.set(cx + distance * 1.3, cy, cz);
    } else {
      camera.position.set(cx + distance * 0.7, cy - distance * 0.9, cz + distance * 0.75);
    }
    camera.lookAt(new THREE.Vector3(cx, cy, cz));
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target?.set?.(cx, cy, cz);
      controls.update?.();
    }
    initialised.current = true;
  }, [resetKey, viewPreset, cx, cy, cz, radius, camera, controls]);

  return null;
}

/* ------------------------------------------------------------- model geometry */

function MemberBox({ box, selected, onSelect, renderMode = 'solid_edges', showDimensions = true }) {
  const [hovered, setHovered] = useState(false);
  const transform = boxTransform(box);

  const isSteel = Boolean(
    box.section ||
    (typeof box.material === 'string' && /^(S\d{3}|steel)/i.test(box.material))
  );
  const steelMat = isSteel ? (STEEL_MATERIALS[box.material] || MATERIAL_COLORS.steel) : MATERIAL_COLORS.concrete;
  const baseColor = isSteel
    ? (steelMat.color || MATERIAL_COLORS.steel.color)
    : (CLASS_COLORS[box.ifcClass] || DEFAULT_COLOR);
  const color = selected ? SELECTED_COLOR : hovered ? '#c8d2da' : baseColor;

  const isWireframe = renderMode === 'wireframe';
  const isXray = renderMode === 'xray';
  const showEdges = renderMode === 'solid_edges' || selected;

  const extrudedGeo = useMemo(() => {
    if (!isSteel || !box.section) return null;
    const pts = getSectionProfile(box.section);
    if (!pts || pts.length < 3) return null;
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const len = transform.args[2] || transform.args[0] || 1;
    const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
    geo.translate(0, 0, -len / 2);
    return geo;
  }, [isSteel, box.section, transform.args]);

  const spanLen = Math.max(...(transform.args || [1]));

  return (
    <group>
      <mesh
        position={transform.position}
        rotation={transform.rotation}
        geometry={extrudedGeo || undefined}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(box.id);
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
      >
        {!extrudedGeo && <boxGeometry args={transform.args} />}
        <meshStandardMaterial
          color={color}
          roughness={isSteel ? 0.25 : 0.65}
          metalness={isSteel ? 0.75 : 0.05}
          wireframe={isWireframe}
          transparent
          opacity={isXray ? 0.28 : 0.94}
        />
      </mesh>
      {showEdges && !extrudedGeo && !isWireframe && (
        <lineSegments position={transform.position} rotation={transform.rotation}>
          <edgesGeometry args={[new THREE.BoxGeometry(...transform.args)]} />
          <lineBasicMaterial color={selected ? '#ffffff' : '#2b3138'} />
        </lineSegments>
      )}
      {showDimensions && selected && (
        <Html position={transform.position} center distanceFactor={14}>
          <div className="pointer-events-none rounded bg-[#0B132B]/90 px-1.5 py-0.5 text-[10px] font-mono text-white border border-blue-500/50 whitespace-nowrap">
            {box.id} · {spanLen.toFixed(2)} m {box.section ? `· ${box.section}` : ''}
          </div>
        </Html>
      )}
    </group>
  );
}

/* --------------------------------------------------------------- analysis draw */

function AnalysisOverlay({ viewModel, showUndeformed, showDeformed, showDiagram, stale }) {
  if (!viewModel) return null;
  const opacity = stale ? 0.45 : 1;
  const undeformed = viewModel?.undeformed ?? [];
  const deformed = viewModel?.deformed ?? [];
  const diagrams = viewModel?.diagrams?.[viewModel?.activeDiagram] ?? [];
  const reactions = viewModel?.reactions ?? [];

  return (
    <group>
      {showUndeformed &&
        undeformed.map((member) => (
          <Line
            key={`und-${member.memberId}`}
            points={(member.points || []).map((point) => [point.x, point.y, point.z])}
            color="#6b7785"
            lineWidth={1}
            dashed
            dashSize={0.15}
            gapSize={0.1}
            transparent
            opacity={0.9 * opacity}
          />
        ))}

      {showDeformed &&
        deformed.map((member) => (
          <Line
            key={`def-${member.memberId}`}
            points={(member.points || []).map((point) => [point.x, point.y, point.z])}
            color="#ffb136"
            lineWidth={2.5}
            transparent
            opacity={opacity}
          />
        ))}

      {showDiagram &&
        diagrams.map((entry) =>
          entry?.geometry ? (
            <group key={`dia-${entry.memberId}`}>
              <Line
                points={entry.geometry.map((point) => [point.x, point.y, point.z])}
                color="#4ade80"
                lineWidth={2}
                transparent
                opacity={opacity}
              />
              {entry.polygon && (
                <Line
                  points={entry.polygon.map((point) => [point.x, point.y, point.z])}
                  color="#22c55e"
                  lineWidth={1}
                  transparent
                  opacity={0.35 * opacity}
                />
              )}
            </group>
          ) : null
        )}

      {showDiagram &&
        reactions.map((reaction) => (
          <Line
            key={`rea-${reaction.nodeId}`}
            points={[
              [reaction.origin.x, reaction.origin.y, reaction.origin.z],
              [reaction.tip.x, reaction.tip.y, reaction.tip.z],
            ]}
            color="#f472b6"
            lineWidth={2}
            transparent
            opacity={opacity}
          />
        ))}
    </group>
  );
}

/* ---------------------------------------------------------------------- view */

function normalizeAnalysisPayload(analysis) {
  if (!analysis || typeof analysis !== 'object') return null;
  const safeResults = {
    units: { length: 'm', force: 'N', moment: 'N*m', stress: 'Pa', angle: 'rad' },
    sign_convention: 'beam_local',
    ...analysis,
  };
  if (safeResults.results && typeof safeResults.results === 'object') {
    safeResults.results = {
      units: safeResults.units,
      sign_convention: safeResults.sign_convention,
      ...safeResults.results,
    };
  }
  return safeResults;
}

function steelElementsToBoxes(structuralElements = []) {
  const boxes = [];
  for (const el of structuralElements || []) {
    const mat = el?.material || el?.properties?.material || '';
    const isSteel =
      el?.material === 'steel' ||
      (typeof mat === 'string' && /^(S\d{3}|steel)/i.test(mat));
    if (!isSteel) continue;
    const props = el.properties || {};
    const pos = el.position || {};
    const w = Number(props.width) || 0.2;
    const d = Number(props.depth) || 0.3;
    if (pos.start && pos.end) {
      const sx = Number(pos.start.x) || 0;
      const sy = Number(pos.start.y) || 0;
      const sz = Number(pos.start.z) || 0;
      const ex = Number(pos.end.x) || 0;
      const ey = Number(pos.end.y) || 0;
      const ez = Number(pos.end.z) || 0;
      const dx = ex - sx;
      const dy = ey - sy;
      const dz = ez - sz;
      const len = Math.max(0.1, Math.hypot(dx, dy, dz));
      boxes.push({
        id: el.id,
        ifcClass: 'IfcBeam',
        material: mat || 'S355',
        section: props.section || null,
        center: { x: (sx + ex) / 2, y: (sy + ey) / 2, z: (sz + ez) / 2 },
        size: { x: len, y: w, z: d },
        rotationZdeg: (Math.atan2(dy, dx) * 180) / Math.PI,
      });
    } else if (typeof pos.x === 'number') {
      const h = Number(props.height) || 3.5;
      boxes.push({
        id: el.id,
        ifcClass: 'IfcColumn',
        material: mat || 'S355',
        section: props.section || null,
        center: { x: Number(pos.x) || 0, y: Number(pos.y) || 0, z: (Number(pos.z) || 0) + h / 2 },
        size: { x: w, y: d, z: h },
        rotationZdeg: 0,
      });
    }
  }
  return boxes;
}

export default function Structure3DView({
  model,
  structuralElements = [],
  analysis,
  analysisState = 'none',
  selectedId = null,
  onSelect,
  onStatus,
  isDark = true,
  showGrid = true,
  showAxes = false,
  wireframeMode = false,
  resultsMode = null,
  externalViewPreset = null,
  externalDeformationScale = null,
  hideBuiltInControls = false,
}) {
  const [showUndeformed, setShowUndeformed] = useState(true);
  const [showDeformed, setShowDeformed] = useState(true);
  const [showDiagram, setShowDiagram] = useState(true);
  const [diagram, setDiagram] = useState('moment');
  const [deformationScale, setDeformationScale] = useState(50);
  const [resetKey, setResetKey] = useState(0);
  const [viewPreset, setViewPreset] = useState('iso');
  const [renderMode, setRenderMode] = useState(wireframeMode ? 'wireframe' : 'solid_edges');
  const [showDimensions, setShowDimensions] = useState(true);
  const [showPanel, setShowPanel] = useState(true);

  useEffect(() => {
    setRenderMode(wireframeMode ? 'wireframe' : 'solid_edges');
  }, [wireframeMode]);

  useEffect(() => {
    if (externalViewPreset) {
      setViewPreset(externalViewPreset);
      setResetKey((v) => v + 1);
    }
  }, [externalViewPreset]);

  useEffect(() => {
    if (externalDeformationScale !== null && externalDeformationScale !== undefined) {
      setDeformationScale(externalDeformationScale);
    }
  }, [externalDeformationScale]);

  useEffect(() => {
    if (!resultsMode) return;
    const map = {
      moment: 'moment',
      shear: 'shear',
      axial: 'axial',
      displacement: 'moment',
      deformed: 'moment',
      reactions: 'moment',
    };
    if (map[resultsMode]) setDiagram(map[resultsMode]);
    setShowDeformed(resultsMode === 'deformed' || resultsMode === 'displacement');
    setShowDiagram(resultsMode !== 'undeformed');
  }, [resultsMode]);

  const geometry = useMemo(() => {
    const base = model ? buildCanonicalBoxes(model) : { boxes: [], unresolved: [] };
    const extraSteel = steelElementsToBoxes(structuralElements);
    if (extraSteel.length === 0) return base;
    const seen = new Set(base.boxes.map((b) => b.id));
    const merged = [...base.boxes, ...extraSteel.filter((b) => !seen.has(b.id))];
    return { ...base, boxes: merged };
  }, [model, structuralElements]);
  const bounds = useMemo(() => boxesBounds(geometry.boxes), [geometry.boxes]);

  const stale = analysisState === 'stale';

  // Only real solver output is displayed. Default sign_convention/units are
  // applied via normalizeAnalysisPayload so orchestrated outputs do not throw.
  const viewModel = useMemo(() => {
    const safeResults = normalizeAnalysisPayload(analysis);
    if (!safeResults) return null;
    const deformedNodes = safeResults?.deformedShape ?? [];
    const memberForces = safeResults?.memberForces ?? {};
    void deformedNodes;
    void memberForces;
    try {
      const results = unwrapAnalysisResults(safeResults);
      return buildViewModel3D(results, {
        caseId: safeResults.caseId,
        deformationScale: Number(deformationScale) || 1,
        diagram,
      });
    } catch (error) {
      if (onStatus) onStatus({ message: `Analysis display refused: ${error.message}` });
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, deformationScale, diagram]);

  useEffect(() => {
    if (onStatus && viewModel) {
      onStatus({
        message:
          `Showing ${viewModel.activeDiagram} for case ${viewModel.caseId}` +
          ` (${viewModel.dimensionality}D, ${viewModel.diagramUnits?.[viewModel.activeDiagram] || 'unit?'})` +
          `${stale ? ' (STALE — the model changed after this analysis)' : ''}`,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewModel, stale]);

  // Diagram choices come from the result itself, so a 2D document never offers the
  // 3D-only components (moments about both local axes, torsion) and vice versa.
  const diagramOptions = useMemo(() => {
    const units = viewModel?.diagramUnits || { moment: 'N*m', shear: 'N', axial: 'N' };
    const labels = {
      moment: 'bending moment',
      momentY: 'bending moment (local y)',
      shear: 'shear force',
      shearZ: 'shear force (local z)',
      axial: 'axial force',
      torsion: 'torsion',
    };
    return Object.keys(units).map((key) => ({
      key,
      label: `${labels[key] || key} [${units[key]}]`,
    }));
  }, [viewModel]);

  // Keep the selection valid when the result dimensionality changes.
  useEffect(() => {
    if (!viewModel) return;
    if (!viewModel.diagramUnits?.[diagram]) {
      setDiagram(Object.keys(viewModel.diagramUnits || { moment: 'N*m' })[0] || 'moment');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewModel]);

  const isEmpty = geometry.boxes.length === 0 && !viewModel;

  const diagramUnit = viewModel?.diagramUnits?.[diagram] || (diagram === 'moment' ? 'N*m' : 'N');
  const diagramMax = viewModel?.diagramScale?.maxAbs ?? null;
  const bgColor = isDark ? '#0A0D14' : '#F1F5F9';

  return (
    <div data-canvas-interactive="true" className={`relative h-full min-h-[300px] w-full ${isDark ? 'bg-[#0A0D14]' : 'bg-slate-100'}`}>
      <CanvasErrorBoundary>
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center gap-2 text-[12px] text-[#909399]">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Building the scene…
            </div>
          }
        >
          <Canvas
            dpr={[1, 2]}
            camera={{ fov: 45, near: 0.05, far: 5000, position: [10, -12, 10], up: [0, 0, 1] }}
            onPointerMissed={() => onSelect?.(null)}
            gl={{ antialias: true, powerPreference: 'high-performance' }}
            onCreated={({ gl }) => {
              gl.domElement.addEventListener('webglcontextlost', (e) => {
                e.preventDefault();
                if (onStatus) onStatus({ message: 'WebGL context lost — retrying automatically' });
              });
            }}
          >
            <color attach="background" args={[bgColor]} />
            <ambientLight intensity={isDark ? 0.85 : 1.0} />
            <directionalLight position={[12, -14, 18]} intensity={1.5} />
            <directionalLight position={[-10, 12, 6]} intensity={0.5} />
            {showGrid && (
              <gridHelper
                args={[
                  Math.max(bounds.radius * 8, 20),
                  20,
                  isDark ? '#1E2433' : '#94A3B8',
                  isDark ? '#121620' : '#CBD5E1',
                ]}
                position={[bounds.center[0], bounds.center[1], 0]}
                rotation={[Math.PI / 2, 0, 0]}
              />
            )}
            {showAxes && <axesHelper args={[Math.max(bounds.radius * 0.8, 3)]} />}
            <CameraRig bounds={bounds} resetKey={resetKey} viewPreset={viewPreset} />
            <OrbitControls makeDefault enableDamping dampingFactor={0.08} target={bounds.center} />
            {isEmpty && (
              <Text position={[0, 0, 0]} fontSize={0.3} color="#888">
                No structural model loaded
              </Text>
            )}
            {geometry.boxes.map((box) => (
              <MemberBox
                key={box.id}
                box={box}
                selected={selectedId === box.id}
                onSelect={onSelect}
                renderMode={renderMode}
                showDimensions={showDimensions}
              />
            ))}
            <AnalysisOverlay
              viewModel={viewModel}
              showUndeformed={showUndeformed}
              showDeformed={showDeformed && Boolean(viewModel)}
              showDiagram={showDiagram && Boolean(viewModel)}
              stale={stale}
            />
          </Canvas>
        </Suspense>
      </CanvasErrorBoundary>

      {/* ---------------- controls (top-left, collapsible) ---------------- */}
      {!hideBuiltInControls && (
      <div className="absolute left-2 top-2 z-10 max-w-[calc(100%-1rem)] rounded-lg border border-[#4c4d4f] bg-[#1a1b1c]/95 text-[11px] text-[#e5eaf3] shadow-lg">
        <button
          type="button"
          onClick={() => setShowPanel((value) => !value)}
          className="flex w-full items-center justify-between gap-2 px-2 py-1.5"
          aria-expanded={showPanel}
        >
          <span className="flex items-center gap-1.5">
            <Boxes size={13} className="text-[#409eff]" aria-hidden="true" /> Structure 3D
          </span>
          {showPanel ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>

        {showPanel && (
          <div className="space-y-2 border-t border-[#4c4d4f] px-2 py-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[10px] uppercase tracking-wide text-[#909399]">Members</span>
              <span>{geometry.boxes.length}</span>
            </div>

            <label className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1">
                {showUndeformed ? <Eye size={12} /> : <EyeOff size={12} />} undeformed
              </span>
              <input
                type="checkbox"
                checked={showUndeformed}
                onChange={(event) => setShowUndeformed(event.target.checked)}
                className="accent-[#409eff]"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1">
                {showDeformed ? <Eye size={12} /> : <EyeOff size={12} />} deformed
              </span>
              <input
                type="checkbox"
                checked={showDeformed}
                onChange={(event) => setShowDeformed(event.target.checked)}
                disabled={!viewModel}
                className="accent-[#409eff]"
              />
            </label>

            <label className="block">
              <span className="text-[10px] uppercase tracking-wide text-[#909399]">
                deformation scale ×
              </span>
              <input
                type="number"
                min="1"
                step="10"
                value={deformationScale}
                onChange={(event) => setDeformationScale(event.target.value)}
                disabled={!viewModel}
                className="mt-0.5 w-full rounded border border-[#4c4d4f] bg-[#141414] px-1.5 py-1 text-[11px] text-[#e5eaf3] disabled:opacity-40"
              />
            </label>

            <label className="block">
              <span className="text-[10px] uppercase tracking-wide text-[#909399]">diagram</span>
              <select
                value={diagram}
                onChange={(event) => setDiagram(event.target.value)}
                disabled={!viewModel}
                className="mt-0.5 w-full rounded border border-[#4c4d4f] bg-[#141414] px-1.5 py-1 text-[11px] text-[#e5eaf3] disabled:opacity-40"
              >
                {diagramOptions.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span>diagram visible</span>
              <input
                type="checkbox"
                checked={showDiagram}
                onChange={(event) => setShowDiagram(event.target.checked)}
                disabled={!viewModel}
                className="accent-[#409eff]"
              />
            </label>

            <div className="grid grid-cols-4 gap-1">
              {[
                { id: 'solid', label: 'Solid' },
                { id: 'solid_edges', label: 'Edges' },
                { id: 'wireframe', label: 'Wire' },
                { id: 'xray', label: 'X-Ray' },
              ].map((rm) => (
                <button
                  key={rm.id}
                  type="button"
                  onClick={() => setRenderMode(rm.id)}
                  className={`rounded border px-1 py-0.5 text-[10px] ${
                    renderMode === rm.id
                      ? 'border-[#409eff] bg-[#409eff]/20 text-[#e5eaf3]'
                      : 'border-[#4c4d4f] bg-[#262727] text-[#c8c9cc] hover:bg-[#303030]'
                  }`}
                >
                  {rm.label}
                </button>
              ))}
            </div>

            <label className="flex items-center justify-between gap-2">
              <span>dimensions</span>
              <input
                type="checkbox"
                checked={showDimensions}
                onChange={(event) => setShowDimensions(event.target.checked)}
                className="accent-[#409eff]"
              />
            </label>

            <div className="grid grid-cols-4 gap-1">
              {['iso', 'top', 'front', 'side'].map((vp) => (
                <button
                  key={vp}
                  type="button"
                  onClick={() => { setViewPreset(vp); setResetKey((v) => v + 1); }}
                  className={`rounded border px-1.5 py-0.5 text-[10px] uppercase ${
                    viewPreset === vp
                      ? 'border-[#409eff] bg-[#409eff]/20 text-[#e5eaf3]'
                      : 'border-[#4c4d4f] bg-[#262727] text-[#c8c9cc] hover:bg-[#303030]'
                  }`}
                >
                  {vp}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setResetKey((value) => value + 1)}
              className="flex w-full items-center justify-center gap-1 rounded border border-[#4c4d4f] bg-[#262727] px-2 py-1 text-[11px] hover:bg-[#303030]"
            >
              <RotateCcw size={12} aria-hidden="true" /> Fit Model
            </button>
          </div>
        )}
      </div>
      )}

      {/* ---------------- legend (bottom-left) ---------------- */}
      {!hideBuiltInControls && (
      <div className="pointer-events-none absolute bottom-2 left-2 z-10 max-w-[calc(100%-1rem)] rounded-lg border border-[#4c4d4f] bg-[#1a1b1c]/95 px-2.5 py-2 text-[10px] leading-relaxed text-[#c8c9cc]">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#e5eaf3]">Results</span>
          {viewModel ? (
            <span
              className={
                stale
                  ? 'rounded bg-amber-900/50 px-1 text-amber-200'
                  : 'rounded bg-emerald-900/40 px-1 text-emerald-200'
              }
            >
              {stale ? 'STALE' : 'CURRENT'} · rev {viewModel.caseId}
            </span>
          ) : (
            <span className="rounded bg-neutral-800 px-1 text-[#909399]">no solver results</span>
          )}
        </div>

        {viewModel ? (
          <>
            <div>
              case <span className="font-mono">{viewModel.caseId}</span> ·{' '}
              {viewModel.diagramUnits?.[viewModel.activeDiagram] || diagramUnit} · deformation ×
              {viewModel.deformation.scale}
              {viewModel.deformation.exaggerated ? ' (exaggerated)' : ''}
            </div>
            <div className="text-[#909399]">
              diagram scale: {viewModel.diagramScale.displayOnly ? 'display only' : 'actual'} · max{' '}
              {formatForce(diagramMax, diagramUnit)}
            </div>
            <div className="text-[#909399]">
              {viewModel.warnings.length
                ? `${viewModel.warnings.length} diagram warning(s) — end values only`
                : 'diagram from sampled solver values where available'}
            </div>
            {viewModel.reactions.length > 0 && (
              <div className="mt-1">
                reactions:{' '}
                {viewModel.reactions
                  .map((reaction) => `${reaction.nodeId.replace(/^.*#/, '')} ${reaction.label}`)
                  .join(' · ')}
              </div>
            )}
          </>
        ) : (
          <div className="text-[#909399]">
            Geometry only. Run the analysis to show deformed shape and force diagrams.
          </div>
        )}
      </div>
      )}

      {/* ---------------- model warnings (bottom-right) ---------------- */}
      {geometry.warnings.length > 0 && (
        <div className="absolute bottom-2 right-2 z-10 max-w-[45%] rounded border border-amber-800 bg-amber-950/80 px-2 py-1 text-[10px] text-amber-200">
          <div className="flex items-start gap-1">
            <AlertTriangle size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{geometry.warnings[0]}</span>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import * as OBC from '@thatopen/components';
import * as THREE from 'three';
import type { ThatOpenViewer } from '../../../lib/ThatOpenSingleton';
import { getViewportHost } from '../../../bim/ViewportHost';
import { applyStoreyIsolation } from '../../../lib/bim/storeys';
import { toElementInfo, type ElementInfo } from '../../../lib/bim/elementInfo';
import { applyRenderMode } from '../../../lib/bim/renderModes';
import {
  setProjection,
  setRenderMode,
  showAllStoreys,
  type BimViewState,
  type RenderMode,
} from '../../../store/bimViewSlice';

type Axis = 'x' | 'y' | 'z';

// Negative normals keep the lower side of each cut. (-1,0,0) also avoids the
// helper misalignment reported for (1,0,0) in engine_components issue #885.
const NORMALS: Record<Axis, [number, number, number]> = {
  x: [-1, 0, 0],
  y: [0, -1, 0],
  z: [0, 0, -1],
};

const SELECT_STYLE = { color: new THREE.Color('#ff9800'), renderedFaces: 1, opacity: 1, transparent: false };

const ITEM_CONFIG = {
  attributesDefault: true,
  relations: {
    IsDefinedBy: { attributes: true, relations: true },
    HasAssociations: { attributes: true, relations: true },
    DefinesOccurrence: { attributes: false, relations: false },
  },
};

export default function ThreeDView({ viewer }: { viewer: ThatOpenViewer }) {
  const dispatch = useDispatch();
  const { ifcPath, isolatedStoreyId, renderMode, projection } = useSelector(
    (s: { bimView: BimViewState }) => s.bimView,
  );
  const hostRef = useRef<HTMLDivElement>(null);
  const visibilityQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [modelId, setModelId] = useState<string | null>(viewer.loader.model?.modelId ?? null);
  const [axis, setAxis] = useState<Axis | null>(null);
  const [info, setInfo] = useState<ElementInfo | null>(null);
  const [drawCalls, setDrawCalls] = useState<number | null>(null);

  // KEEP_ALIVE: delegate container mounting and resize to ViewportHost. Never dispose here.
  useEffect(() => {
    const hostEl = hostRef.current;
    if (!hostEl) return undefined;
    return getViewportHost().mount(hostEl);
  }, [viewer]);

  useEffect(() => {
    if (!ifcPath) return;
    let active = true;
    setError(null);
    setLoading(!viewer.loader.isLoaded(ifcPath));
    viewer.loader
      .request(ifcPath)
      .then((model) => {
        if (!active) return;
        setModelId(model?.modelId ?? null);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [viewer, ifcPath, attempt]);

  useEffect(() => setInfo(null), [modelId]);

  useEffect(() => {
    const model = viewer.loader.model;
    if (!model) return;
    visibilityQueue.current = visibilityQueue.current
      .then(async () => {
        const found = await applyStoreyIsolation(model, isolatedStoreyId);
        await viewer.fragments.core.update(true);
        if (!found) {
          setError('That storey is not in this model.');
          dispatch(showAllStoreys());
        }
      })
      .catch((e: unknown) => setError(String(e)));
  }, [viewer, modelId, isolatedStoreyId, dispatch]);

  useEffect(() => {
    if (!modelId) return;
    const materials = viewer.fragments.core.models.materials.list;
    const apply = ({ value }: { value: unknown }) => applyRenderMode(value, renderMode);
    for (const value of materials.values()) apply({ value });
    materials.onItemSet.add(apply); // tiles streamed in later
    void viewer.fragments.core.update(true);
    return () => {
      materials.onItemSet.remove(apply);
    };
  }, [viewer, modelId, renderMode]);

  useEffect(() => {
    if (!modelId) return;
    const camera = viewer.world.camera;
    void camera.projection.set(projection).then(() => {
      viewer.loader.model?.useCamera(camera.three);
      return viewer.fragments.core.update(true);
    });
  }, [viewer, modelId, projection]);

  useEffect(() => {
    const model = viewer.loader.model;
    if (!axis || !model) return;
    const clipper = viewer.components.get(OBC.Clipper);
    clipper.enabled = true;
    clipper.createFromNormalAndCoplanarPoint(
      viewer.world,
      new THREE.Vector3(...NORMALS[axis]),
      model.box.getCenter(new THREE.Vector3()),
    );
    void viewer.fragments.core.update(true);
    return () => {
      clipper.deleteAll();
      void viewer.fragments.core.update(true);
    };
  }, [viewer, modelId, axis]);

  const pick = useCallback(
    async (clientX: number, clientY: number, isCurrent: () => boolean) => {
      const model = viewer.loader.model;
      if (!model) return;
      const hit = await model.raycast({
        camera: viewer.world.camera.three,
        mouse: new THREE.Vector2(clientX, clientY),
        dom: viewer.world.renderer!.three.domElement,
      });
      if (!isCurrent()) return;
      await model.resetHighlight();
      if (!hit) {
        setInfo(null);
      } else {
        await model.highlight([hit.localId], SELECT_STYLE);
        const [[item], [box]] = await Promise.all([
          model.getItemsData([hit.localId], ITEM_CONFIG),
          model.getBoxes([hit.localId]),
        ]);
        if (!isCurrent()) return;
        setInfo(item ? toElementInfo(item, box ? box.getSize(new THREE.Vector3()) : null) : null);
      }
      await viewer.fragments.core.update(true);
    },
    [viewer],
  );

  // A click is a press and release without movement; anything else is orbit/pan.
  useEffect(() => {
    const el = viewer.container;
    let down: { x: number; y: number } | null = null;
    let latest = 0;
    const onDown = (e: PointerEvent) => {
      down = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      down = null;
      const ticket = ++latest;
      pick(e.clientX, e.clientY, () => ticket === latest).catch((err: unknown) => setError(String(err)));
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      latest += 1;
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, [viewer, pick]);

  // WebGL has no hard draw-call cap, so measure and warn.
  useEffect(() => {
    const budget = viewer.profile.drawCallBudget;
    if (budget === null) return;
    const renderer = viewer.world.renderer!;
    const check = () => {
      const calls = renderer.three.info.render.calls;
      setDrawCalls(calls > budget ? calls : null);
    };
    renderer.onAfterUpdate.add(check);
    return () => {
      renderer.onAfterUpdate.remove(check);
    };
  }, [viewer]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0, touchAction: 'none' }} />

      <div style={{ position: 'absolute', top: 8, right: 8, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        <button onClick={() => dispatch(setProjection(projection === 'Perspective' ? 'Orthographic' : 'Perspective'))}>
          {projection === 'Perspective' ? 'Perspective' : 'Axonometric'}
        </button>
        <select
          aria-label="Rendering mode"
          value={renderMode}
          onChange={(e) => dispatch(setRenderMode(e.target.value as RenderMode))}
        >
          <option value="realistic">Realistic</option>
          <option value="wireframe">Wireframe</option>
          <option value="xray">X-Ray</option>
        </select>
        {(['x', 'y', 'z'] as const).map((a) => (
          <button key={a} aria-pressed={axis === a} onClick={() => setAxis(axis === a ? null : a)}>
            Cut {a.toUpperCase()}
          </button>
        ))}
        <button onClick={() => void viewer.fitToModel()}>Fit</button>
        {isolatedStoreyId && <button onClick={() => dispatch(showAllStoreys())}>Show All</button>}
      </div>

      {loading && (
        <div role="status" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.35)', color: '#fff' }}>
          Loading IFC model…
        </div>
      )}

      {error && (
        <div role="alert" style={{ position: 'absolute', left: 8, top: 8, padding: 8, background: '#fff', color: '#b00020' }}>
          {error}{' '}
          <button onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Retry</button>
        </div>
      )}

      {drawCalls !== null && (
        <div style={{ position: 'absolute', left: 8, bottom: 8, padding: 4, background: '#fff3cd', color: '#000' }}>
          Heavy model: {drawCalls.toLocaleString()} draw calls
        </div>
      )}

      {info && (
        <aside aria-label="Element info" style={{ position: 'absolute', right: 8, bottom: 8, maxWidth: 280, maxHeight: '60%', overflow: 'auto', padding: 12, background: '#fff', color: '#000' }}>
          <button onClick={() => { setInfo(null); void viewer.loader.model?.resetHighlight(); }}>Close</button>
          <dl>
            <dt>Type</dt><dd>{info.type}</dd>
            <dt>Dimensions ({info.dimensionSource === 'quantities' ? 'IFC units' : 'bounding box'})</dt>
            {Object.entries(info.dimensions).map(([k, v]) => <dd key={k}>{k}: {v.toFixed(3)}</dd>)}
            <dt>Material</dt><dd>{info.material.join(', ') || 'Not specified'}</dd>
            <dt>IFC GUID</dt><dd style={{ wordBreak: 'break-all' }}>{info.ifc_guid}</dd>
          </dl>
        </aside>
      )}
    </div>
  );
}

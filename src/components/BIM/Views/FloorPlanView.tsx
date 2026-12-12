import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import MLightCAD from '../../../lib/mlightcad';

export interface FloorPlanViewProps {
  storeyId: string;
  elevation_mm: number;
}

interface PlanEntity {
  id: string;
  storey_id: string;
  layer: string;
  bbox: [number, number, number, number]; // minX, minY, maxX, maxY (mm)
  [key: string]: unknown;
}

interface Storey {
  id: string;
  name: string;
}

interface ManifestLayer {
  name: string;
  storey_ids: string[];
}

interface RootState {
  engineeringModel: { entities: PlanEntity[]; storeys: Storey[] };
  bim: { manifest: { layers: ManifestLayer[] } };
}

interface ViewportInfo {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  widthPx: number;
  heightPx: number;
}

const LAZY_THRESHOLD = 500;
const BATCH_SIZE = 500;
const TILES_PER_AXIS = 8;
const FIT_MARGIN = 1.1;
const CAMERA_MS = 300;
const SCALE_TARGET_PX = 100;

const selectEntities = (s: RootState) => s.engineeringModel.entities;
const selectStoreys = (s: RootState) => s.engineeringModel.storeys;
const selectManifestLayers = (s: RootState) => s.bim.manifest.layers;

export function formatElevation(elevation_mm: number): string {
  const m = elevation_mm / 1000;
  const sign = m < 0 ? '-' : '+';
  return `${sign}${Math.abs(m).toFixed(3)}`;
}

export function niceScale(mmPerPx: number, targetPx = SCALE_TARGET_PX) {
  if (!Number.isFinite(mmPerPx) || mmPerPx <= 0) return { lengthMm: 0, widthPx: 0, label: '' };
  const raw = mmPerPx * targetPx;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const lengthMm = [10, 5, 2, 1].map((k) => k * pow).find((v) => v <= raw) ?? pow;
  const label = lengthMm >= 1000 ? `${lengthMm / 1000} m` : `${lengthMm} mm`;
  return { lengthMm, widthPx: lengthMm / mmPerPx, label };
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
}

function computeBounds(entities: PlanEntity[]): Bounds | null {
  if (!entities.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let sx = 0;
  let sy = 0;
  for (const e of entities) {
    const [x0, y0, x1, y1] = e.bbox;
    minX = Math.min(minX, x0);
    minY = Math.min(minY, y0);
    maxX = Math.max(maxX, x1);
    maxY = Math.max(maxY, y1);
    sx += (x0 + x1) / 2;
    sy += (y0 + y1) / 2;
  }
  return { minX, minY, maxX, maxY, cx: sx / entities.length, cy: sy / entities.length };
}

function buildTiles(entities: PlanEntity[], b: Bounds) {
  const w = Math.max(b.maxX - b.minX, 1) / TILES_PER_AXIS;
  const h = Math.max(b.maxY - b.minY, 1) / TILES_PER_AXIS;
  const tiles = new Map<number, { rect: [number, number, number, number]; entities: PlanEntity[] }>();
  for (const e of entities) {
    const ex = (e.bbox[0] + e.bbox[2]) / 2;
    const ey = (e.bbox[1] + e.bbox[3]) / 2;
    const ix = Math.min(TILES_PER_AXIS - 1, Math.max(0, Math.floor((ex - b.minX) / w)));
    const iy = Math.min(TILES_PER_AXIS - 1, Math.max(0, Math.floor((ey - b.minY) / h)));
    const key = iy * TILES_PER_AXIS + ix;
    let tile = tiles.get(key);
    if (!tile) {
      tile = {
        rect: [b.minX + ix * w, b.minY + iy * h, b.minX + (ix + 1) * w, b.minY + (iy + 1) * h],
        entities: [],
      };
      tiles.set(key, tile);
    }
    tile.entities.push(e);
    // widen rect so large entities are not culled while partly visible
    tile.rect[0] = Math.min(tile.rect[0], e.bbox[0]);
    tile.rect[1] = Math.min(tile.rect[1], e.bbox[1]);
    tile.rect[2] = Math.max(tile.rect[2], e.bbox[2]);
    tile.rect[3] = Math.max(tile.rect[3], e.bbox[3]);
  }
  return tiles;
}

const overlayBase: React.CSSProperties = {
  position: 'absolute',
  pointerEvents: 'none',
  fontFamily: 'system-ui, sans-serif',
  color: '#e6e6e6',
};

const FloorPlanView: React.FC<FloorPlanViewProps> = ({ storeyId, elevation_mm }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const allEntities = useSelector(selectEntities);
  const storeys = useSelector(selectStoreys);
  const manifestLayers = useSelector(selectManifestLayers);

  const [gridOn, setGridOn] = useState(false);
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(new Set());
  const [viewport, setViewport] = useState<ViewportInfo | null>(() => MLightCAD.getViewport());

  const storeyName = storeys.find((s) => s.id === storeyId)?.name ?? storeyId;

  const storeyLayers = useMemo(
    () => manifestLayers.filter((l) => l.storey_ids.includes(storeyId)).map((l) => l.name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storeyId, manifestLayers],
  );

  const entities = useMemo(() => {
    const layerSet = new Set(storeyLayers);
    return allEntities.filter((e) => e.storey_id === storeyId && layerSet.has(e.layer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeyId, allEntities, storeyLayers]);

  const bounds = useMemo(() => computeBounds(entities), [entities]);

  // Layer filter + hidden-layer reset on storey change
  useEffect(() => {
    MLightCAD.setLayerFilter(storeyLayers);
    setHiddenLayers(new Set());
  }, [storeyId, storeyLayers]);

  // Viewport tracking (pan/zoom/resize)
  const refreshViewport = useCallback(() => {
    setViewport(MLightCAD.getViewport());
  }, []);

  useEffect(() => {
    const unsubscribe = MLightCAD.onViewportChange((v: ViewportInfo) => setViewport(v));
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && rootRef.current) {
      ro = new ResizeObserver(() => refreshViewport());
      ro.observe(rootRef.current);
    }
    refreshViewport();
    return () => {
      unsubscribe?.();
      ro?.disconnect();
    };
  }, [refreshViewport]);

  // Entity loading: eager <= threshold, tiled/lazy above
  const viewportRef = useRef<ViewportInfo | null>(viewport);
  viewportRef.current = viewport;

  useEffect(() => {
    MLightCAD.clearEntities();
    if (!bounds || !entities.length) return undefined;

    if (entities.length <= LAZY_THRESHOLD) {
      MLightCAD.addEntities(entities);
      return undefined;
    }

    const tiles = buildTiles(entities, bounds);
    const loaded = new Set<number>();
    const queue: PlanEntity[] = [];
    let raf = 0;
    let cancelled = false;

    const flush = () => {
      raf = 0;
      if (cancelled || !queue.length) return;
      MLightCAD.addEntities(queue.splice(0, BATCH_SIZE));
      if (queue.length) raf = requestAnimationFrame(flush);
    };

    const enqueueVisible = (v: ViewportInfo | null) => {
      if (!v) return;
      tiles.forEach((tile, key) => {
        if (loaded.has(key)) return;
        const [x0, y0, x1, y1] = tile.rect;
        if (x1 < v.minX || x0 > v.maxX || y1 < v.minY || y0 > v.maxY) return;
        loaded.add(key);
        queue.push(...tile.entities);
      });
      if (queue.length && !raf) raf = requestAnimationFrame(flush);
    };

    enqueueVisible(viewportRef.current);
    const unsubscribe = MLightCAD.onViewportChange((v: ViewportInfo) => enqueueVisible(v));

    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      unsubscribe?.();
    };
  }, [entities, bounds]);

  // Camera: pan to centroid, fit bounds + 10%; animate on storey change
  const firstCamera = useRef(true);
  useEffect(() => {
    if (!bounds) return;
    const v = MLightCAD.getViewport() ?? viewportRef.current;
    const aspect = v && v.heightPx > 0 ? v.widthPx / v.heightPx : 1;
    const halfW = Math.max(bounds.cx - bounds.minX, bounds.maxX - bounds.cx, 1);
    const halfH = Math.max(bounds.cy - bounds.minY, bounds.maxY - bounds.cy, 1);
    const width_mm = Math.max(2 * halfW, 2 * halfH * aspect) * FIT_MARGIN;
    MLightCAD.animateCameraTo(
      { cx: bounds.cx, cy: bounds.cy, width_mm },
      { duration_ms: firstCamera.current ? 0 : CAMERA_MS, easing: 'ease' },
    );
    firstCamera.current = false;
  }, [storeyId, bounds]);

  // Grid
  useEffect(() => {
    MLightCAD.setGrid({ visible: gridOn, spacing_mm: 1000, dashed: true, opacity: 0.2 });
  }, [gridOn]);

  const toggleLayer = (name: string) => {
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      const nowVisible = next.has(name);
      if (nowVisible) next.delete(name);
      else next.add(name);
      MLightCAD.setLayerVisible(name, nowVisible);
      return next;
    });
  };

  const scale = useMemo(() => {
    if (!viewport || viewport.widthPx <= 0) return null;
    const s = niceScale((viewport.maxX - viewport.minX) / viewport.widthPx);
    return s.widthPx > 0 ? s : null;
  }, [viewport]);

  return (
    <div ref={rootRef} data-testid="floor-plan-view" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <div
        data-testid="storey-label"
        style={{ ...overlayBase, top: 12, left: 12, fontSize: 14, fontWeight: 600, textShadow: '0 1px 2px #000' }}
      >
        {`${storeyName} ${formatElevation(elevation_mm)}`}
      </div>

      <svg
        data-testid="north-arrow"
        width={24}
        height={24}
        viewBox="0 0 24 24"
        aria-label="North"
        style={{ ...overlayBase, top: 12, right: 12 }}
      >
        <path d="M12 2 L18 20 L12 16 L6 20 Z" fill="currentColor" />
        <text x="12" y="11" fontSize="7" textAnchor="middle" fill="#000" fontWeight="700">
          N
        </text>
      </svg>

      <div
        style={{
          ...overlayBase,
          pointerEvents: 'auto',
          top: 44,
          left: 12,
          background: 'rgba(20,20,20,0.7)',
          padding: 8,
          borderRadius: 4,
          fontSize: 12,
          maxHeight: '50%',
          overflowY: 'auto',
        }}
      >
        <label style={{ display: 'block', marginBottom: 6 }}>
          <input
            type="checkbox"
            data-testid="grid-toggle"
            checked={gridOn}
            onChange={(e) => setGridOn(e.target.checked)}
          />{' '}
          Grid 1 m
        </label>
        <div data-testid="layer-panel">
          {storeyLayers.map((name) => (
            <label key={name} style={{ display: 'block' }}>
              <input type="checkbox" checked={!hiddenLayers.has(name)} onChange={() => toggleLayer(name)} /> {name}
            </label>
          ))}
        </div>
      </div>

      {scale && (
        <div data-testid="scale-bar" style={{ ...overlayBase, left: 12, bottom: 12, fontSize: 11 }}>
          <div
            data-testid="scale-bar-line"
            style={{
              width: scale.widthPx,
              height: 6,
              borderLeft: '1px solid currentColor',
              borderRight: '1px solid currentColor',
              borderBottom: '1px solid currentColor',
            }}
          />
          <span data-testid="scale-bar-label">{scale.label}</span>
        </div>
      )}
    </div>
  );
};

export default React.memo(FloorPlanView);

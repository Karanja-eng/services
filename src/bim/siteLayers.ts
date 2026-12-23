import * as THREE from 'three';
import type { SiteBoreholeKind, SiteModel, SitePlot, SiteProvenance } from './engine/bim-contract';
import { computeSetbackPolygon, type SetbackRulesConfig } from './engine/site-rules';
import type { TerrainSurfaceResult } from './engine/site-terrain';
import { buildTinSurface } from './engine/site-terrain';
import { footprintSitePolygon } from './engine/site-transform';
import { createLayerGroupWrapper, type ViewportHostAPI, type ViewportLayer } from './ViewportHost';

export interface SiteOrigin {
  e: number;
  n: number;
}

const PROVENANCE_COLORS: Record<SiteProvenance, number> = {
  'map-derived': 0xf59e0b,   // dashed amber
  imported: 0x38bdf8,        // sky blue
  cadastral: 0xa855f7,       // purple
  'field-verified': 0x22c55e, // solid green
};

function lineMaterialForProvenance(prov: SiteProvenance, overrideColor?: number): THREE.Material {
  const color = overrideColor ?? PROVENANCE_COLORS[prov] ?? 0x38bdf8;
  if (prov === 'map-derived') {
    return new THREE.LineDashedMaterial({ color, dashSize: 0.6, gapSize: 0.35 });
  }
  return new THREE.LineBasicMaterial({ color });
}

export function resolveSiteOrigin(site?: SiteModel, terrain?: TerrainSurfaceResult | null): SiteOrigin {
  if (terrain) return terrain.origin;
  const verts = site?.plot?.vertices ?? [];
  if (verts.length) {
    let se = 0, sn = 0;
    for (const v of verts) { se += v.e; sn += v.n; }
    return { e: se / verts.length, n: sn / verts.length };
  }
  const sts = site?.stations ?? [];
  if (sts.length) {
    let se = 0, sn = 0;
    for (const s of sts) { se += s.e; sn += s.n; }
    return { e: se / sts.length, n: sn / sts.length };
  }
  return { e: 0, n: 0 };
}

export function createSiteBoundaryLayer(
  site: SiteModel,
  origin: SiteOrigin = resolveSiteOrigin(site),
  id = 'site-boundary',
  visible = true,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;
  const plot = site.plot;
  if (plot && plot.vertices.length >= 2) {
    const pts = plot.vertices.map(v => new THREE.Vector3(v.e - origin.e, 0.05, -(v.n - origin.n)));
    pts.push(pts[0]!.clone());
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = lineMaterialForProvenance(plot.provenance);
    const line = new THREE.Line(geom, mat);
    if (plot.provenance === 'map-derived') line.computeLineDistances();
    line.userData = { plotId: plot.id, provenance: plot.provenance };
    group.add(line);
  }
  return createLayerGroupWrapper(id, group, visible);
}

export function createSiteTerrainLayer(
  terrain: TerrainSurfaceResult,
  opts: { id?: string; visible?: boolean; wireframe?: boolean; origin?: SiteOrigin } = {},
): ViewportLayer {
  const id = opts.id ?? (terrain.kind === 'FG' ? 'site-terrain-fg' : 'site-terrain-eg');
  const origin = opts.origin ?? terrain.origin;
  const group = new THREE.Group();
  group.name = id;

  if (terrain.triangleCount > 0 && terrain.vertices.length > 0) {
    const positions = new Float32Array(terrain.vertices.length * 3);
    const colors = new Float32Array(terrain.vertices.length * 3);
    const span = Math.max(1e-6, terrain.stats.maxRl - terrain.stats.minRl);
    for (let i = 0; i < terrain.vertices.length; i++) {
      const v = terrain.vertices[i]!;
      positions[i * 3] = v.e - origin.e;
      positions[i * 3 + 1] = v.rl;
      positions[i * 3 + 2] = -(v.n - origin.n);
      const t = (v.rl - terrain.stats.minRl) / span;
      if (terrain.kind === 'FG') {
        colors[i * 3] = 0.2 + 0.4 * t;
        colors[i * 3 + 1] = 0.45 + 0.35 * t;
        colors[i * 3 + 2] = 0.8;
      } else {
        colors[i * 3] = 0.25 + 0.65 * t;
        colors[i * 3 + 1] = 0.55 - 0.15 * Math.abs(t - 0.5);
        colors[i * 3 + 2] = 0.25 * (1 - t);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.setIndex(new THREE.BufferAttribute(terrain.triangles, 1));
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.85,
      metalness: 0.05,
      wireframe: Boolean(opts.wireframe),
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.userData = { surfaceId: terrain.surfaceId, kind: terrain.kind, provenance: terrain.provenance };
    group.add(mesh);
  }

  return createLayerGroupWrapper(id, group, opts.visible ?? true);
}

export const createSiteTerrainEgLayer = (
  terrain: TerrainSurfaceResult,
  opts: { visible?: boolean; wireframe?: boolean; origin?: SiteOrigin } = {},
) => createSiteTerrainLayer(terrain, { ...opts, id: 'site-terrain-eg' });

export const createSiteTerrainFgLayer = (
  terrain: TerrainSurfaceResult,
  opts: { visible?: boolean; wireframe?: boolean; origin?: SiteOrigin } = {},
) => createSiteTerrainLayer(terrain, { ...opts, id: 'site-terrain-fg' });

export function createSiteContoursLayer(
  terrain: TerrainSurfaceResult,
  opts: { id?: string; visible?: boolean; origin?: SiteOrigin } = {},
): ViewportLayer {
  const id = opts.id ?? 'site-contours';
  const origin = opts.origin ?? terrain.origin;
  const group = new THREE.Group();
  group.name = id;

  for (const c of terrain.contours) {
    if (c.points.length < 2) continue;
    const pts = c.points.map(p => new THREE.Vector3(p.e - origin.e, c.rl, -(p.n - origin.n)));
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const color = c.isIndex ? 0x92400e : 0xd97706;
    const mat = lineMaterialForProvenance(terrain.provenance, color);
    const line = new THREE.Line(geom, mat);
    if (terrain.provenance === 'map-derived') line.computeLineDistances();
    line.userData = { rl: c.rl, isIndex: c.isIndex, provenance: terrain.provenance };
    group.add(line);
  }
  return createLayerGroupWrapper(id, group, opts.visible ?? true);
}

const BOREHOLE_COLORS: Record<SiteBoreholeKind, number> = {
  borehole: 0xef4444,
  trialPit: 0xf97316,
  sample: 0x0ea5e9,
};

const USCS_THREE_COLORS: Record<string, number> = {
  GW: 0xeab308, GP: 0xfacc15, GM: 0xd97706, GC: 0xb45309,
  SW: 0xf59e0b, SP: 0xfbbf24, SM: 0xca8a04, SC: 0xa16207,
  ML: 0x94a3b8, CL: 0x8b7355, OL: 0x65a30d, MH: 0x64748b, CH: 0x78503c, OH: 0x4d7c0f, PT: 0x44403c,
};

export function createSiteBoreholesLayer(
  site: SiteModel,
  origin: SiteOrigin = resolveSiteOrigin(site),
  id = 'site-boreholes',
  visible = true,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;

  for (const bh of site.boreholes) {
    const log = site.geotech?.logs.find(l => l.boreholeId === bh.id);
    const topRl = bh.rl ?? 0;

    if (log && log.layers.length > 0 && bh.kind === 'borehole') {
      for (const lay of log.layers) {
        const thick = Math.max(0.1, lay.toM - lay.fromM);
        const base = lay.uscs ? lay.uscs.split('-')[0]! : '';
        const color = USCS_THREE_COLORS[base] ?? 0x8b7355;
        const geom = new THREE.CylinderGeometry(0.24, 0.24, thick, 10);
        const mat = new THREE.MeshBasicMaterial({ color });
        const mesh = new THREE.Mesh(geom, mat);
        const midDepth = (lay.fromM + lay.toM) / 2;
        mesh.position.set(bh.e - origin.e, topRl - midDepth, -(bh.n - origin.n));
        mesh.userData = { boreholeId: bh.id, layerId: lay.id, uscs: lay.uscs, provenance: bh.provenance };
        group.add(mesh);
      }
      continue;
    }

    const color = BOREHOLE_COLORS[bh.kind] ?? 0xef4444;
    const mat = new THREE.MeshBasicMaterial({ color });
    const depth = bh.depth && bh.depth > 0 ? bh.depth : 1.5;
    const geom =
      bh.kind === 'trialPit'
        ? new THREE.BoxGeometry(0.8, depth, 0.8)
        : bh.kind === 'sample'
          ? new THREE.SphereGeometry(0.3, 10, 10)
          : new THREE.CylinderGeometry(0.22, 0.22, depth, 10);
    const mesh = new THREE.Mesh(geom, mat);
    const yCenter = bh.kind === 'sample' ? topRl : topRl - depth / 2;
    mesh.position.set(bh.e - origin.e, yCenter, -(bh.n - origin.n));
    mesh.userData = { boreholeId: bh.id, kind: bh.kind, provenance: bh.provenance, gwtDepth: bh.gwtDepth };
    group.add(mesh);
  }
  return createLayerGroupWrapper(id, group, visible);
}

export function createSiteFootprintsLayer(
  site: SiteModel,
  origin: SiteOrigin = resolveSiteOrigin(site),
  id = 'site-footprints',
  visible = true,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;

  for (const fp of site.footprints ?? []) {
    const sitePoly = footprintSitePolygon(fp);
    if (sitePoly.length < 2) continue;
    const pts = sitePoly.map(p => new THREE.Vector3(p.x - origin.e, 0.08, -(p.y - origin.n)));
    pts.push(pts[0]!.clone());
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: 0x2563eb });
    const line = new THREE.Line(geom, mat);
    line.userData = { footprintId: fp.id, elementId: fp.elementId };
    group.add(line);
  }
  return createLayerGroupWrapper(id, group, visible);
}

export function createSiteSetbacksLayer(
  plot: SitePlot | undefined,
  rules: SetbackRulesConfig,
  origin: SiteOrigin,
  id = 'site-setbacks',
  visible = true,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;
  if (plot && plot.vertices.length >= 3) {
    const sb = computeSetbackPolygon(plot, rules);
    if (sb.length >= 3) {
      const pts = sb.map(p => new THREE.Vector3(p.e - origin.e, 0.06, -(p.n - origin.n)));
      pts.push(pts[0]!.clone());
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineDashedMaterial({ color: 0xec4899, dashSize: 0.5, gapSize: 0.3 });
      const line = new THREE.Line(geom, mat);
      line.computeLineDistances();
      group.add(line);
    }
  }
  return createLayerGroupWrapper(id, group, visible);
}

export function registerSiteLayers(
  host: ViewportHostAPI,
  site: SiteModel,
  opts: {
    egTerrain?: TerrainSurfaceResult | null;
    fgTerrain?: TerrainSurfaceResult | null;
    rules?: SetbackRulesConfig;
  } = {},
): ViewportLayer[] {
  const origin = resolveSiteOrigin(site, opts.egTerrain ?? opts.fgTerrain);
  const layers: ViewportLayer[] = [
    createSiteBoundaryLayer(site, origin),
    createSiteBoreholesLayer(site, origin),
    createSiteFootprintsLayer(site, origin),
  ];
  if (opts.egTerrain) {
    layers.push(createSiteTerrainEgLayer(opts.egTerrain, { origin }));
    layers.push(createSiteContoursLayer(opts.egTerrain, { origin }));
  }
  if (opts.fgTerrain) {
    layers.push(createSiteTerrainFgLayer(opts.fgTerrain, { origin }));
  }
  if (opts.rules) {
    layers.push(createSiteSetbacksLayer(site.plot, opts.rules, origin));
  }
  for (const layer of layers) {
    host.addLayer(layer);
  }
  return layers;
}

export function createSiteOverlayLayers(
  site: SiteModel,
  rules: SetbackRulesConfig = { default: 2, label: 'verify against county/planning rules' },
): ViewportLayer[] {
  const origin = resolveSiteOrigin(site);
  const layers: ViewportLayer[] = [
    createSiteBoundaryLayer(site, origin),
    createSiteSetbacksLayer(site.plot, rules, origin),
    createSiteFootprintsLayer(site, origin),
    createSiteBoreholesLayer(site, origin),
  ];
  const surfaces = site.terrain?.surfaces ?? [];
  const addSurface = (kind: 'EG' | 'FG', surfaceId?: string) => {
    if (!surfaceId) return;
    const surface = surfaces.find((item) => item.id === surfaceId);
    const stationIds = new Set(surface?.stationIds ?? []);
    const stations = site.stations.filter(
      (station) =>
        typeof station.rl === 'number' &&
        (stationIds.size === 0 || stationIds.has(station.id)),
    );
    if (stations.length < 3) return;
    const terrain = buildTinSurface({
      id: surfaceId,
      name: surface?.name ?? `${kind} terrain`,
      kind,
      stations,
      contourIntervalM: surface?.contourIntervalM ?? 1,
    });
    if (kind === 'EG') {
      layers.push(createSiteTerrainEgLayer(terrain, { origin }));
      layers.push(createSiteContoursLayer(terrain, { origin }));
    } else {
      layers.push(createSiteTerrainFgLayer(terrain, { origin }));
    }
  };
  addSurface('EG', site.terrain?.egSurfaceId);
  addSurface('FG', site.terrain?.fgSurfaceId);
  return layers;
}

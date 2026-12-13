import { describe, expect, it } from 'vitest';
import type { SiteModel, ViewsState } from '../engine/bim-contract';
import { Commands, createBIMStore, emptyModel } from '../engine/bim-store';
import { canon, loadFundi, saveFundi } from '../engine/fundi-file';
import { DerivationScheduler } from '../DerivationScheduler';
import { getSiteDiagnostics } from '../ProjectContext';
import { listSupportedCrs, pickUtmZone, transform } from '../engine/site-crs';
import {
  coordinateSchedule,
  coordinateScheduleCsv,
  edgeBearingsAndLengths,
  plotRatio,
  pointInSitePolygon,
  setbackOffset,
  siteCoveragePercent,
  sitePolygonArea,
  sitePolygonCentroid,
  sitePolygonPerimeter,
} from '../engine/site-math';

const VIEWS: ViewsState = {
  activeTabId: 'tab-plan',
  tabs: [{ id: 'tab-plan', kind: 'plan', label: 'Floor Plan' }],
  sections: [],
  elevations: [],
  details: [],
  saved3D: [],
};

// Derived directly from pyproj 3.8.0 (EPSG:4326 lon=36.8219, lat=-1.2921)
const NBO_WGS84 = { e: 36.8219, n: -1.2921 };
const NBO_PYPROJ_21037 = { e: 257537.45812403137, n: 9857379.230183791 };
const NBO_PYPROJ_32737 = { e: 257634.5018263317, n: 9857079.966030994 };

describe('site-math', () => {
  const rect = [
    { id: 'P1', e: 0, n: 0, provenance: 'cadastral' as const },
    { id: 'P2', e: 20, n: 0, provenance: 'cadastral' as const },
    { id: 'P3', e: 20, n: 30, provenance: 'cadastral' as const },
    { id: 'P4', e: 0, n: 30, provenance: 'cadastral' as const },
  ];

  it('computes area, perimeter, centroid, bearings, and point-in-polygon', () => {
    expect(sitePolygonArea(rect)).toBeCloseTo(600, 6);
    expect(sitePolygonPerimeter(rect)).toBeCloseTo(100, 6);
    const c = sitePolygonCentroid(rect);
    expect(c.e).toBeCloseTo(10, 6);
    expect(c.n).toBeCloseTo(15, 6);

    const edges = edgeBearingsAndLengths(rect);
    expect(edges).toHaveLength(4);
    expect(edges[0]).toMatchObject({ fromId: 'P1', toId: 'P2', length: 20, bearingDeg: 90 });
    expect(edges[1]?.bearingDeg).toBeCloseTo(0, 6);
    expect(edges[2]?.bearingDeg).toBeCloseTo(270, 6);
    expect(edges[3]?.bearingDeg).toBeCloseTo(180, 6);

    expect(pointInSitePolygon({ e: 10, n: 15 }, rect)).toBe('in');
    expect(pointInSitePolygon({ e: 25, n: 15 }, rect)).toBe('out');
    expect(pointInSitePolygon({ e: 0, n: 10 }, rect)).toBe('edge');
  });

  it('computes inward setback offset, coverage %, plot ratio, and schedule CSV', () => {
    const inset = setbackOffset(rect, 2);
    expect(sitePolygonArea(inset)).toBeCloseTo(16 * 26, 4);

    // Two overlapping 10x10 footprints shifted by 5m -> union area = 150 m2 -> 25% of 600 m2
    const fp1 = [
      { x: 2, y: 2 },
      { x: 12, y: 2 },
      { x: 12, y: 12 },
      { x: 2, y: 12 },
    ];
    const fp2 = [
      { x: 7, y: 2 },
      { x: 17, y: 2 },
      { x: 17, y: 12 },
      { x: 7, y: 12 },
    ];
    expect(siteCoveragePercent(rect, [fp1, fp2])).toBeCloseTo(25, 4);
    expect(plotRatio(rect, 900)).toBeCloseTo(1.5, 6);

    const rows = coordinateSchedule({
      crs: { horizontalEpsg: 32737, verticalDatum: 'EGM96' },
      plot: { id: 'plot_1', vertices: rect, provenance: 'cadastral' },
      stations: [
        { id: 'st1', name: 'BM1', e: 5, n: 5, rl: 1650.25, kind: 'benchmark', provenance: 'field-verified' },
      ],
      boreholes: [],
    });
    expect(rows).toHaveLength(5);
    const csv = coordinateScheduleCsv(rows);
    expect(csv.split('\n')[0]).toBe('id,e,n,rl,provenance');
    expect(csv).toContain('BM1,5.0000,5.0000,1650.250,field-verified');
  });
});

describe('site-crs', () => {
  it('registers all 6 official EPSG codes and picks UTM zones', () => {
    const epsgs = listSupportedCrs().map(c => c.epsg);
    expect(epsgs).toEqual([4326, 4210, 21036, 21037, 32736, 32737]);
    expect(pickUtmZone(34.75, 'Arc1960')).toEqual({ zone: 36, hemisphere: 'S', epsg: 21036 });
    expect(pickUtmZone(36.8219, 'WGS84')).toEqual({ zone: 37, hemisphere: 'S', epsg: 32737 });
  });

  it('round-trips WGS84 <-> 21037 <-> 32737 within 1 mm and matches pyproj', () => {
    const p21037 = transform(NBO_WGS84, 4326, 21037);
    expect(Math.hypot(p21037.e - NBO_PYPROJ_21037.e, p21037.n - NBO_PYPROJ_21037.n)).toBeLessThan(0.001);

    const p32737 = transform(p21037, 21037, 32737);
    expect(Math.hypot(p32737.e - NBO_PYPROJ_32737.e, p32737.n - NBO_PYPROJ_32737.n)).toBeLessThan(0.001);

    const backTo4326 = transform(p32737, 32737, 4326);
    const backTo21037 = transform(backTo4326, 4326, 21037);
    expect(Math.hypot(backTo21037.e - p21037.e, backTo21037.n - p21037.n)).toBeLessThan(0.001);
  });
});

describe('BIMStore site commands, scheduler, diagnostics, and .fundi persistence', () => {
  it('executes undoable site commands and notifies DerivationScheduler', async () => {
    const store = createBIMStore(emptyModel('Site Test'));
    const scheduler = new DerivationScheduler(store);
    let dirtyEvents = 0;
    scheduler.subscribe(() => {
      dirtyEvents += 1;
    });

    store.execute(Commands.setSiteCrs({ horizontalEpsg: 21037, verticalDatum: 'EGM96', originLatLon: [-1.2921, 36.8219] }));
    store.execute(
      Commands.setPlot({
        id: 'plot_1',
        provenance: 'map-derived',
        vertices: [
          { id: 'v1', e: 0, n: 0, provenance: 'map-derived' },
          { id: 'v2', e: 30, n: 0, provenance: 'map-derived' },
          { id: 'v3', e: 30, n: 20, provenance: 'map-derived' },
        ],
      }),
    );
    expect(getSiteDiagnostics(store.getModel().site)).toEqual({
      hasPreliminaryGeometry: true,
      warnings: ['PRELIMINARY – not a verified survey'],
    });

    store.execute(Commands.editPlotVertex('v3', { e: 35, provenance: 'field-verified' }));
    expect(store.getModel().site?.plot?.vertices[2]?.e).toBe(35);

    store.execute(
      Commands.addStation({ id: 'st1', name: 'ST-1', e: 10, n: 10, rl: 100.5, kind: 'control', provenance: 'field-verified' }),
    );
    store.execute(Commands.updateStation('st1', { rl: 100.75 }));
    expect(store.getModel().site?.stations[0]?.rl).toBe(100.75);

    store.execute(
      Commands.addBorehole({ id: 'bh1', kind: 'borehole', e: 12, n: 8, rl: 100.2, depth: 15, gwtDepth: 4.5, provenance: 'field-verified' }),
    );
    store.execute(Commands.updateBorehole('bh1', { gwtDepth: 5.0 }));
    expect(store.getModel().site?.boreholes[0]?.gwtDepth).toBe(5.0);

    store.execute(
      Commands.placeFootprint({
        id: 'fp1',
        rotationDeg: 0,
        polygon: [
          { x: 5, y: 5 },
          { x: 15, y: 5 },
          { x: 15, y: 12 },
          { x: 5, y: 12 },
        ],
      }),
    );
    expect(store.getModel().site?.footprints).toHaveLength(1);

    store.execute(Commands.removeBorehole('bh1'));
    store.execute(Commands.removeStation('st1'));
    expect(store.getModel().site?.boreholes).toHaveLength(0);
    expect(store.getModel().site?.stations).toHaveLength(0);

    // Undo removals restores borehole & station; redo removes again
    expect(store.undo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.getModel().site?.boreholes).toHaveLength(1);
    expect(store.getModel().site?.stations).toHaveLength(1);
    expect(store.redo()).toBe(true);
    expect(store.getModel().site?.boreholes).toHaveLength(0);

    await Promise.resolve();
    expect(dirtyEvents).toBeGreaterThan(0);
    scheduler.dispose();
  });

  it('round-trips site in .fundi and migrates old format=1 files with site undefined', async () => {
    const site: SiteModel = {
      crs: { horizontalEpsg: 21037, verticalDatum: 'EGM96', originLatLon: [-1.2921, 36.8219] },
      plot: {
        id: 'plot_1',
        provenance: 'cadastral',
        vertices: [
          { id: 'v1', e: 257500, n: 9857350, provenance: 'cadastral' },
          { id: 'v2', e: 257540, n: 9857350, provenance: 'cadastral' },
          { id: 'v3', e: 257540, n: 9857390, provenance: 'cadastral' },
        ],
      },
      stations: [{ id: 's1', name: 'BM1', e: 257510, n: 9857360, rl: 1655.2, kind: 'benchmark', provenance: 'field-verified' }],
      boreholes: [{ id: 'bh1', kind: 'borehole', e: 257520, n: 9857370, depth: 12, gwtDepth: 3.8, provenance: 'field-verified' }],
      terrain: { egSurfaceId: 'eg_1', fgSurfaceId: 'fg_1' },
      footprints: [{ id: 'fp_1', rotationDeg: 15, polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }],
    };
    const model = { ...emptyModel({ name: 'Site Project', ncaProjectNumber: 'NCA-1', date: '2026-12-12' }), site };
    const loaded = await loadFundi(await saveFundi(model, VIEWS));
    expect(loaded.report).toMatchObject({ ok: true, tampered: false, fixes: [] });
    expect(loaded.model.site).toEqual(canon(site));
    expect(getSiteDiagnostics(loaded.model.site)).toEqual({ hasPreliminaryGeometry: false, warnings: [] });

    // Simulate v1 file without site
    const legacyV1 = JSON.stringify({
      magic: 'FUNDI',
      format: 1,
      schema: 'fundi.bim.v1',
      model: emptyModel('Legacy V1'),
      views: VIEWS,
      extras: {},
    });
    const migrated = await loadFundi(legacyV1);
    expect(migrated.report.ok).toBe(true);
    expect(migrated.report.applied).toEqual([1, 2, 3, 4]);
    expect(migrated.model.site).toBeUndefined();
  });
});

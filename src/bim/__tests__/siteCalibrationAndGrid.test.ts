import { describe, expect, it } from 'vitest';
import type { SiteModel, ViewsState } from '../engine/bim-contract';
import { Commands, createBIMStore, emptyModel } from '../engine/bim-store';
import { parseDxf } from '../engine/dxf-reader';
import { loadFundi, saveFundi } from '../engine/fundi-file';
import { getSiteDiagnostics } from '../ProjectContext';
import {
  applyHelmert2D,
  applyVerticalCalibration,
  invertHelmert2D,
  solveHelmert2D,
  solveVerticalCalibration,
} from '../engine/site-calibration';
import { transform } from '../engine/site-crs';
import {
  exportCoordinateScheduleCsv,
  exportGeoJsonWgs84,
  exportGridAndBoundaryDxf,
  exportLevellingSheetPdf,
  exportTotalStationCsv,
} from '../engine/site-export';
import { footprintFromModel, modelToSite, siteToModel } from '../engine/site-transform';
import { generateSurveyGrid, importMeasuredRls } from '../engine/survey-grid';
import {
  clearCustomImageryProviders,
  listImageryProviders,
  registerLocalImageOverlay,
} from '../map/imageryProviders';
import { getContextCount, getViewportHost, resetViewportHost } from '../ViewportHost';

const VIEWS: ViewsState = {
  activeTabId: 'tab-plan',
  tabs: [{ id: 'tab-plan', kind: 'plan', label: 'Floor Plan' }],
  sections: [],
  elevations: [],
  details: [],
  saved3D: [],
};

describe('site-calibration (2D Helmert + vertical)', () => {
  it('recovers a known synthetic 2D Helmert transform within 1e-6 and inverts cleanly', () => {
    const trueScale = 1.0002;
    const trueRotDeg = 15.0;
    const theta = (trueRotDeg * Math.PI) / 180;
    const tE = 257500.0;
    const tN = 9857350.0;
    const a = trueScale * Math.cos(theta);
    const b = trueScale * Math.sin(theta);

    const sources = [
      { id: 'CP1', e: 0, n: 0 },
      { id: 'CP2', e: 100, n: 0 },
      { id: 'CP3', e: 100, n: 50 },
      { id: 'CP4', e: 0, n: 50 },
    ];
    const pairs = sources.map(s => ({
      id: s.id,
      source: { e: s.e, n: s.n },
      target: { e: a * s.e - b * s.n + tE, n: b * s.e + a * s.n + tN },
    }));

    const sol = solveHelmert2D(pairs);
    expect(sol.params.scale).toBeCloseTo(trueScale, 6);
    expect(sol.params.rotationDeg).toBeCloseTo(trueRotDeg, 6);
    expect(sol.params.tE).toBeCloseTo(tE, 6);
    expect(sol.params.tN).toBeCloseTo(tN, 6);
    expect(sol.rms).toBeLessThan(1e-6);

    const pt = { e: 37.5, n: 22.1 };
    const fwd = applyHelmert2D(pt, sol.params);
    const inv = invertHelmert2D(fwd, sol.params);
    expect(Math.hypot(inv.e - pt.e, inv.n - pt.n)).toBeLessThan(1e-9);
  });

  it('rejects degenerate/colinear control inputs and calibrates vertical shift & plane', () => {
    expect(() =>
      solveHelmert2D([
        { id: '1', source: { e: 10, n: 10 }, target: { e: 20, n: 20 } },
        { id: '2', source: { e: 10, n: 10 }, target: { e: 30, n: 30 } },
      ]),
    ).toThrow(/Degenerate/);

    const shiftRes = solveVerticalCalibration([{ id: 'BM1', e: 0, n: 0, sourceRl: 100, targetRl: 1650 }]);
    expect(shiftRes.params.mode).toBe('shift');
    expect(applyVerticalCalibration({ e: 50, n: 50, rl: 102 }, shiftRes.params)).toBeCloseTo(1652, 6);

    const planeRes = solveVerticalCalibration([
      { id: 'BM1', e: 0, n: 0, sourceRl: 100, targetRl: 100.5 },
      { id: 'BM2', e: 100, n: 0, sourceRl: 100, targetRl: 101.5 },
      { id: 'BM3', e: 0, n: 100, sourceRl: 100, targetRl: 102.5 },
    ]);
    expect(planeRes.params.mode).toBe('plane');
    expect(planeRes.rms).toBeLessThan(1e-6);
    expect(applyVerticalCalibration({ e: 50, n: 50, rl: 100 }, planeRes.params)).toBeCloseTo(102.0, 6);

    // Colinear BMs in E/N must throw
    expect(() =>
      solveVerticalCalibration([
        { id: 'BM1', e: 0, n: 0, sourceRl: 100, targetRl: 100 },
        { id: 'BM2', e: 10, n: 0, sourceRl: 100, targetRl: 101 },
        { id: 'BM3', e: 20, n: 0, sourceRl: 100, targetRl: 102 },
      ]),
    ).toThrow(/Colinear/);
  });
});

describe('survey-grid & site-export (CSV, GeoJSON, PDF, DXF)', () => {
  const plot = {
    id: 'plot_1',
    provenance: 'cadastral' as const,
    vertices: [
      { id: 'P1', e: 257500, n: 9857350, provenance: 'cadastral' as const },
      { id: 'P2', e: 257520, n: 9857350, provenance: 'cadastral' as const },
      { id: 'P3', e: 257520, n: 9857370, provenance: 'cadastral' as const },
      { id: 'P4', e: 257500, n: 9857370, provenance: 'cadastral' as const },
    ],
  };

  it('generates clipped survey grid with A1.. labels and imports measured RLs', () => {
    const grid = generateSurveyGrid({ plot, spacingE: 10, spacingN: 10, clipToPlot: true });
    expect(grid).toHaveLength(9);
    expect(grid[0]?.name).toBe('A1');
    expect(grid[8]?.name).toBe('C3');
    expect(grid.every(s => s.kind === 'grid' && s.provenance === 'cadastral')).toBe(true);

    const rotGrid = generateSurveyGrid({ plot, spacingE: 10, spacingN: 10, rotationDeg: 30, inset: 2, clipToPlot: true });
    expect(rotGrid.length).toBeGreaterThan(0);
    expect(rotGrid.length).toBeLessThan(9);

    const store = createBIMStore(emptyModel('Grid Test'));
    store.execute(Commands.setSiteCrs({ horizontalEpsg: 21037, verticalDatum: 'EGM96' }));
    store.execute(Commands.setPlot(plot));
    grid.forEach(s => store.execute(Commands.addStation(s)));

    const rlCsv = 'name,e,n,rl\nA1,257500,9857350,1651.25\nC3,257520,9857370,1652.75';
    const imp = importMeasuredRls(store, rlCsv);
    expect(imp.updatedCount).toBe(2);
    expect(store.getModel().site?.stations.find(s => s.name === 'A1')?.rl).toBeCloseTo(1651.25, 4);
  });

  it('exports CSV, WGS84 GeoJSON (lon,lat), jsPDF levelling sheet, and DXF round-tripping parseDxf', () => {
    const grid = generateSurveyGrid({ plot, spacingE: 10, spacingN: 10 });
    const site: SiteModel = {
      crs: { horizontalEpsg: 21037, verticalDatum: 'EGM96' },
      plot,
      stations: grid,
      boreholes: [{ id: 'BH1', kind: 'borehole', e: 257510, n: 9857360, depth: 12, provenance: 'field-verified' }],
    };

    const sched = exportCoordinateScheduleCsv(site);
    expect(sched.split('\n')[0]).toBe('Name,E,N,RL');

    const ts = exportTotalStationCsv(site);
    expect(ts.split('\n')[0]).toBe('PointID,Easting,Northing,Elevation,Code');

    const geo = exportGeoJsonWgs84(site);
    expect(geo.type).toBe('FeatureCollection');
    const firstPt = geo.features.find(f => f.geometry.type === 'Point');
    expect(firstPt).toBeDefined();
    const [lon, lat] = (firstPt!.geometry as { type: 'Point'; coordinates: [number, number] }).coordinates;
    // Nairobi ~ (36.82, -1.29) => lon > 30, lat < 0
    expect(lon).toBeGreaterThan(30);
    expect(lat).toBeLessThan(0);

    const pdf = exportLevellingSheetPdf(site, { name: 'Nairobi Site', date: '2026-12-13' });
    expect(pdf.length).toBeGreaterThan(500);
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');

    const dxf = exportGridAndBoundaryDxf(site);
    const parsed = parseDxf(dxf);
    expect(parsed.doc.entities.some(e => e.layer === 'BOUNDARY' && (e.type === 'POLYLINE' || e.type === 'LWPOLYLINE'))).toBe(true);
    expect(parsed.doc.entities.filter(e => e.layer === 'SURVEY_GRID' && e.type === 'POINT')).toHaveLength(9);
  });
});

describe('attestation, building georeference, imagery, CRS, .fundi, and context guard', () => {
  it('enforces attestation on upgradeProvenance, logs audit[], and updates diagnostics', () => {
    const store = createBIMStore(emptyModel('Attest'));
    store.execute(
      Commands.setPlot({
        id: 'p1',
        provenance: 'map-derived',
        vertices: [
          { id: 'v1', e: 0, n: 0, provenance: 'map-derived' },
          { id: 'v2', e: 20, n: 0, provenance: 'map-derived' },
          { id: 'v3', e: 20, n: 20, provenance: 'map-derived' },
        ],
      }),
    );
    expect(getSiteDiagnostics(store.getModel().site).hasPreliminaryGeometry).toBe(true);

    // Missing attestation fails
    expect(() =>
      store.execute(Commands.upgradeProvenance(['p1', 'v1', 'v2', 'v3'], 'field-verified', { by: '', date: '', ref: '' })),
    ).toThrow(/Attestation/);

    store.execute(
      Commands.upgradeProvenance(['p1', 'v1', 'v2', 'v3'], 'field-verified', {
        by: 'J. Kamau, LS',
        date: '2026-12-13',
        ref: 'ISK-1234',
        note: 'Total station survey',
      }),
    );
    expect(getSiteDiagnostics(store.getModel().site).hasPreliminaryGeometry).toBe(false);
    expect(store.getModel().site?.audit).toHaveLength(1);
    expect(store.getModel().site?.plot?.attestation?.ref).toBe('ISK-1234');
  });

  it('round-trips model<->site transform and derives footprintFromModel on a BIM box', () => {
    const fpTransform = { origin: { e: 257510, n: 9857360 }, rotationDeg: 30, modelOrigin: { x: 1, y: 1 } };
    const pt = { x: 11, y: 6 };
    const sitePt = modelToSite(pt, fpTransform);
    const back = siteToModel(sitePt, fpTransform);
    expect(Math.hypot(back.x - pt.x, back.y - pt.y)).toBeLessThan(1e-9);

    const model = emptyModel('Box');
    model.elements.push({
      id: 'slab_1',
      kind: 'slab',
      name: 'GF Slab',
      discipline: 'structural',
      storeyId: 'storey_0',
      layer: 'S-SLAB',
      material: 'concrete',
      ifcClass: 'IfcSlab',
      props: {},
      confidence: 1,
      boundary: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 8 }, { x: 0, y: 8 }],
      holes: [],
      thickness: 0.15,
      elevation: 0,
      topZ: 0,
      structural: true,
    });
    const derived = footprintFromModel(model);
    expect(derived).toHaveLength(4);
  });

  it('keeps imagery registry free of proprietary defaults, supports local image overlay, and checks Kenya CRS', () => {
    clearCustomImageryProviders();
    const providers = listImageryProviders();
    expect(providers).toHaveLength(1);
    expect(providers[0]?.id).toBe('osm-standard');
    expect(providers[0]?.urlTemplate).not.toMatch(/google|bing|mapbox|arcgis/i);
    expect(providers[0]?.licenceNote).toContain('check provider tile usage terms');

    const local = registerLocalImageOverlay({
      id: 'drone_1',
      name: 'Drone Ortho',
      imageUrl: 'blob:local',
      cornersEpsg: 21037,
      corners: [
        { e: 257500, n: 9857400 },
        { e: 257600, n: 9857400 },
        { e: 257600, n: 9857300 },
        { e: 257500, n: 9857300 },
      ],
    });
    expect(local.coordinatesWgs84).toHaveLength(4);

    // Kisumu (lon 34.75, lat -0.10 -> 21036) & Mombasa (lon 39.66, lat -4.04 -> 21037)
    const ksm = transform({ e: 34.75, n: -0.1 }, 4326, 21036);
    const ksmBack = transform(ksm, 21036, 4326);
    expect(Math.hypot(ksmBack.e - 34.75, ksmBack.n - -0.1)).toBeLessThan(1e-8);

    const msa = transform({ e: 39.66, n: -4.04 }, 4326, 21037);
    const msaBack = transform(msa, 21037, 4326);
    expect(Math.hypot(msaBack.e - 39.66, msaBack.n - -4.04)).toBeLessThan(1e-8);
  });

  it('round-trips calibration in .fundi and suspends/resumes ViewportHost with <=1 WebGL context', async () => {
    const cal = solveHelmert2D([
      { id: '1', source: { e: 0, n: 0 }, target: { e: 100, n: 200 } },
      { id: '2', source: { e: 50, n: 0 }, target: { e: 150, n: 200 } },
    ]);
    const store = createBIMStore(emptyModel('Cal'));
    store.execute(
      Commands.setSiteCalibration({
        horizontal: { params: cal.params, residuals: cal.residuals, rms: cal.rms, controlIds: cal.controlIds },
      }),
    );
    const loaded = await loadFundi(await saveFundi(store.getModel(), VIEWS));
    expect(loaded.report.ok).toBe(true);
    expect(loaded.model.site?.crs.calibration?.horizontal?.params.tE).toBeCloseTo(100, 6);

    resetViewportHost();
    const host = getViewportHost();
    expect(getContextCount()).toBeLessThanOrEqual(1);
    host.suspend();
    expect(host.isSuspended()).toBe(true);
    host.resume();
    expect(host.isSuspended()).toBe(false);
    expect(getContextCount()).toBeLessThanOrEqual(1);
    resetViewportHost();
  });
});

import { describe, expect, it } from 'vitest';
import type { SitePlot, SiteStation, SiteSurface } from '../engine/bim-contract';
import { Commands, createBIMStore, emptyModel } from '../engine/bim-store';
import { DerivationScheduler } from '../DerivationScheduler';
import { levellingToStations, traverseToStations } from '../engine/site-field-adapters';
import { commitSiteImport, importSiteFromCsv, importSiteFromDxf, verifySiteImport } from '../engine/site-import';
import { validateFootprint } from '../engine/site-rules';
import { buildSiteTerrain } from '../engine/site-terrain';
import { registerSiteLayers } from '../siteLayers';

const makeStation = (id: string, e: number, n: number, rl: number, provenance: SiteStation['provenance'] = 'field-verified'): SiteStation => ({
  id,
  name: id,
  e,
  n,
  rl,
  kind: 'spot',
  provenance,
});

describe('site-terrain TIN, contours, slopes, breaklines, sections, and perf', () => {
  it('interpolates RL exactly on a known tilted plane and computes slope/aspect', () => {
    // z = 100 + 0.1*E + 0.2*N => slope = sqrt(0.1^2 + 0.2^2)*100 = 22.36068%
    const planeFn = (e: number, n: number) => 100 + 0.1 * e + 0.2 * n;
    const pts = [
      makeStation('s1', 0, 0, planeFn(0, 0)),
      makeStation('s2', 20, 0, planeFn(20, 0)),
      makeStation('s3', 20, 20, planeFn(20, 20)),
      makeStation('s4', 0, 20, planeFn(0, 20)),
      makeStation('s5', 10, 10, planeFn(10, 10)),
    ];
    const surf: SiteSurface = {
      id: 'eg',
      name: 'Plane',
      kind: 'EG',
      stationIds: pts.map(p => p.id),
      provenance: 'field-verified',
      contourIntervalM: 1,
    };
    const tin = buildSiteTerrain(pts, surf);
    expect(tin.triangleCount).toBe(4);
    const hit = tin.interpolateRL(7.3, 14.1);
    expect(hit).not.toBeNull();
    expect(hit!.rl).toBeCloseTo(planeFn(7.3, 14.1), 5);
    expect(hit!.slopePct).toBeCloseTo(Math.hypot(0.1, 0.2) * 100, 3);
    expect(tin.slopeSummary.reduce((s, c) => s + c.area2D, 0)).toBeCloseTo(400, 4);

    // Section along diagonal (0,0) -> (20,20)
    const profile = tin.sampleProfile([{ e: 0, n: 0 }, { e: 20, n: 20 }], 5);
    expect(profile.totalLength).toBeCloseTo(Math.hypot(20, 20), 4);
    expect(profile.samples.length).toBeGreaterThanOrEqual(5);
    for (const s of profile.samples) {
      expect(s.rl).toBeCloseTo(planeFn(s.e, s.n), 4);
    }
  });

  it('generates closed contour loops on a pyramid/hill with index contours', () => {
    const pts = [
      makeStation('c0', 0, 0, 100),
      makeStation('c1', 20, 0, 100),
      makeStation('c2', 20, 20, 100),
      makeStation('c3', 0, 20, 100),
      makeStation('e1', 10, 0, 100),
      makeStation('e2', 20, 10, 100),
      makeStation('e3', 10, 20, 100),
      makeStation('e4', 0, 10, 100),
      makeStation('pk', 10, 10, 106),
    ];
    const tin = buildSiteTerrain(pts, {
      id: 'hill',
      name: 'Hill',
      kind: 'EG',
      stationIds: pts.map(p => p.id),
      provenance: 'field-verified',
      contourIntervalM: 1,
    });
    const levels = new Set(tin.contours.map(c => c.rl));
    expect(levels.has(101)).toBe(true);
    expect(levels.has(105)).toBe(true);
    const c105 = tin.contours.find(c => c.rl === 105);
    expect(c105?.isIndex).toBe(true);
    expect(c105?.closed).toBe(true);
  });

  it('honours breaklines, removes duplicates, and preserves UTM local-origin precision', () => {
    const baseE = 257500;
    const baseN = 9857350;
    // Rectangle stretched along E so Delaunay naturally connects (0,0)-(10,1) or (0,1)-(10,0);
    // force breakline across the other diagonal
    const pts = [
      makeStation('a', baseE + 0, baseN + 0, 1650.0, 'field-verified'),
      makeStation('b', baseE + 10, baseN + 0, 1650.0, 'field-verified'),
      makeStation('c', baseE + 10, baseN + 10, 1650.0, 'field-verified'),
      makeStation('d', baseE + 0, baseN + 10, 1650.0, 'field-verified'),
      makeStation('dup', baseE + 0.0002, baseN + 0.0002, 1650.0, 'map-derived'),
    ];
    const tin = buildSiteTerrain(pts, {
      id: 'bl',
      name: 'UTM Breakline',
      kind: 'EG',
      stationIds: pts.map(p => p.id),
      breaklines: [{ id: 'bl1', stationIds: ['a', 'c'] }],
      provenance: 'field-verified',
      contourIntervalM: 0.5,
    });
    expect(tin.duplicates).toHaveLength(1);
    expect(tin.duplicates[0]?.droppedId).toBe('dup');
    expect(tin.breaklinesApplied).toBe(1);
    // Verify edge (a, c) exists in triangles
    const idxA = tin.vertices.findIndex(v => v.id === 'a');
    const idxC = tin.vertices.findIndex(v => v.id === 'c');
    let hasAC = false;
    for (let t = 0; t < tin.triangleCount; t++) {
      const vs = [tin.triangles[t * 3], tin.triangles[t * 3 + 1], tin.triangles[t * 3 + 2]];
      if (vs.includes(idxA) && vs.includes(idxC)) hasAC = true;
    }
    expect(hasAC).toBe(true);
    expect(tin.interpolateRL(baseE + 5, baseN + 5)?.rl).toBeCloseTo(1650.0, 6);
  });

  it('builds a 50,000-point TIN in under 2 seconds', () => {
    const pts: SiteStation[] = new Array(50000);
    for (let i = 0; i < 50000; i++) {
      const gx = i % 250;
      const gy = Math.floor(i / 250);
      pts[i] = makeStation(`p${i}`, gx * 2 + (gy % 2) * 0.5, gy * 2, 100 + Math.sin(gx * 0.1) * 2);
    }
    const t0 = performance.now();
    const tin = buildSiteTerrain(
      pts,
      {
        id: 'perf50k',
        name: '50k',
        kind: 'EG',
        stationIds: [],
        provenance: 'field-verified',
        contourIntervalM: 1,
      },
      undefined,
      { generateContours: false, computeMetrics: false },
    );
    const elapsedMs = performance.now() - t0;
    console.log(`[P38 perf] 50k-point TIN: ${elapsedMs.toFixed(1)} ms (${tin.triangleCount} tris)`);
    expect(elapsedMs).toBeLessThan(2000);
    expect(tin.triangleCount).toBeGreaterThan(95000);
  });
});

describe('site-import (DXF + CSV + verification) & DerivationScheduler', () => {
  it('imports DXF boundary, spot levels, contours, and keeps unmatched in unresolved', () => {
    const dxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      // Closed boundary on BOUNDARY layer
      '0', 'LWPOLYLINE', '8', 'BOUNDARY', '70', '1', '90', '4',
      '10', '0', '20', '0', '10', '40', '20', '0', '10', '40', '20', '30', '10', '0', '20', '30',
      // Spot level POINT
      '0', 'POINT', '8', 'SPOT_LEVELS', '10', '10', '20', '10', '30', '101.5',
      // Spot level TEXT
      '0', 'TEXT', '8', 'TOPO', '10', '20', '20', '10', '40', '1', '1', '102.0',
      // Contour LWPOLYLINE with elevation
      '0', 'LWPOLYLINE', '8', 'CONTOUR', '38', '103.0', '70', '0', '90', '2',
      '10', '10', '20', '20', '10', '30', '20', '20',
      // Unmatched entity
      '0', 'LINE', '8', 'MISC_UNKNOWN', '10', '0', '20', '0', '11', '5', '21', '5',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');

    const res = importSiteFromDxf(dxf, { targetEpsg: 32737 });
    expect(res.plot?.vertices).toHaveLength(4);
    expect(res.plot?.provenance).toBe('imported');
    expect(res.stations.length).toBe(4);
    expect(res.unresolved).toHaveLength(1);
    expect(res.unresolved[0]?.layer).toBe('MISC_UNKNOWN');

    const store = createBIMStore(emptyModel('DXF Site'));
    const scheduler = new DerivationScheduler(store);
    commitSiteImport(store, res, { createEgSurface: true, contourIntervalM: 0.5 });
    const egId = store.getModel().site?.terrain?.egSurfaceId;
    expect(egId).toBeDefined();
    const tin = scheduler.getTerrain(egId!);
    expect(tin).not.toBeNull();
    expect(tin!.triangleCount).toBeGreaterThan(0);
    expect(store.undo()).toBe(true);
    expect(store.getModel().site?.stations ?? []).toHaveLength(0);
    scheduler.dispose();
  });

  it('imports CSV with WGS84->21037 CRS transform and flags seeded verification errors', () => {
    const csv = 'name;lon;lat;rl\nP1;36.8219;-1.2921;1650.0\nP2;36.8221;-1.2921;1651.0\nP3;36.8220;-1.2919;1652.0';
    const res = importSiteFromCsv(csv, { sourceEpsg: 4326, targetEpsg: 21037 });
    expect(res.stations).toHaveLength(3);
    expect(res.stations[0]!.e).toBeGreaterThan(257000);
    expect(res.stations[0]!.n).toBeGreaterThan(9857000);
    expect(res.verification.crsPlausible).toBe(true);

    // Seeded errors: duplicate, RL outlier, self-intersecting bowtie plot, outside point, implausible UTM
    const badPlot: SitePlot = {
      id: 'bad_plot',
      provenance: 'imported',
      vertices: [
        { id: 'v1', e: 0, n: 0, provenance: 'imported' },
        { id: 'v2', e: 10, n: 10, provenance: 'imported' },
        { id: 'v3', e: 10, n: 0, provenance: 'imported' },
        { id: 'v4', e: 0, n: 10, provenance: 'imported' },
      ],
    };
    const badStations: SiteStation[] = [
      makeStation('a', 2, 2, 100),
      makeStation('a_dup', 2, 2, 100),
      makeStation('b', 4, 2, 100.1),
      makeStation('c', 5, 2, 100.2),
      makeStation('d', 6, 2, 100.1),
      makeStation('out_and_outlier', 50, 50, 999.0),
    ];
    const report = verifySiteImport(badStations, badPlot, 0, 21037);
    expect(report.duplicatePoints).toHaveLength(1);
    expect(report.rlOutliers.length).toBeGreaterThanOrEqual(1);
    expect(report.boundarySelfIntersects).toBe(true);
    expect(report.pointsOutsidePlot).toContain('out_and_outlier');
    expect(report.crsPlausible).toBe(false);
  });
});

describe('site-field-adapters, site-rules, and siteLayers', () => {
  it('assigns field-verified only when levelling/traverse checks pass', () => {
    const okLvl = levellingToStations(
      { is_valid: true, rows: [{ station: 'BM1', rl: 100.0 }, { station: 'ST1', rl: 101.2 }] },
      { BM1: { e: 0, n: 0 }, ST1: { e: 10, n: 0 } },
    );
    expect(okLvl.provenance).toBe('field-verified');
    expect(okLvl.warnings).toHaveLength(0);

    const badLvl = levellingToStations({ is_valid: false, rows: [{ station: 'BM1', rl: 100.0 }] });
    expect(badLvl.provenance).toBe('imported');
    expect(badLvl.warnings.length).toBeGreaterThan(0);

    const okTrav = traverseToStations({
      closure_error: 0.01,
      stations: [{ station: 'T1', bearing: 45, distance: 20, easting: 14.14, northing: 14.14 }],
    });
    expect(okTrav.provenance).toBe('field-verified');

    const badTrav = traverseToStations({
      closure_error: 0.5,
      stations: [{ station: 'T1', bearing: 45, distance: 20, easting: 14.14, northing: 14.14 }],
    });
    expect(badTrav.provenance).toBe('imported');
    expect(badTrav.warnings.length).toBeGreaterThan(0);
  });

  it('validates footprint setbacks, coverage %, and plot ratio with disclaimer', () => {
    const plot: SitePlot = {
      id: 'p1',
      provenance: 'cadastral',
      vertices: [
        { id: '1', e: 0, n: 0, provenance: 'cadastral' },
        { id: '2', e: 20, n: 0, provenance: 'cadastral' },
        { id: '3', e: 20, n: 30, provenance: 'cadastral' },
        { id: '4', e: 0, n: 30, provenance: 'cadastral' },
      ],
    };
    const rules = { front: 3, rear: 2, left: 2, right: 2, default: 2, maxCoveragePct: 50, maxPlotRatio: 1.5 };
    const violating = validateFootprint(
      [{ x: 1, y: 1 }, { x: 19, y: 1 }, { x: 19, y: 25 }, { x: 1, y: 25 }],
      plot,
      rules,
      { storeys: 2 },
    );
    expect(violating.insideSetback).toBe(false);
    expect(violating.coveragePct).toBeCloseTo((18 * 24) / 600 * 100, 3);
    expect(violating.violations.length).toBeGreaterThanOrEqual(2);
    expect(violating.disclaimer).toBe('verify against county/planning rules');

    const ok = validateFootprint(
      [{ x: 4, y: 4 }, { x: 16, y: 4 }, { x: 16, y: 20 }, { x: 4, y: 20 }],
      plot,
      rules,
      { storeys: 2 },
    );
    expect(ok.insideSetback).toBe(true);
    expect(ok.violations).toHaveLength(0);
  });

  it('builds and registers siteLayers without creating a WebGL context', () => {
    const pts = [
      makeStation('s1', 0, 0, 100, 'map-derived'),
      makeStation('s2', 20, 0, 101, 'map-derived'),
      makeStation('s3', 10, 20, 102, 'map-derived'),
    ];
    const eg = buildSiteTerrain(pts, {
      id: 'eg',
      name: 'EG',
      kind: 'EG',
      stationIds: pts.map(p => p.id),
      provenance: 'map-derived',
      contourIntervalM: 0.5,
    });
    const site = {
      crs: { horizontalEpsg: 32737, verticalDatum: 'EGM96' },
      plot: {
        id: 'p1',
        provenance: 'map-derived' as const,
        vertices: [
          { id: '1', e: 0, n: 0, provenance: 'map-derived' as const },
          { id: '2', e: 20, n: 0, provenance: 'map-derived' as const },
          { id: '3', e: 10, n: 20, provenance: 'map-derived' as const },
        ],
      },
      stations: pts,
      boreholes: [{ id: 'bh1', kind: 'borehole' as const, e: 10, n: 8, rl: 101, depth: 10, provenance: 'field-verified' as const }],
      footprints: [{ id: 'fp1', rotationDeg: 0, polygon: [{ x: 5, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 10 }, { x: 5, y: 10 }] }],
    };
    const added: string[] = [];
    const fakeHost = { addLayer: (l: { id: string }) => added.push(l.id) } as unknown as Parameters<typeof registerSiteLayers>[0];
    const layers = registerSiteLayers(fakeHost, site, { egTerrain: eg, rules: { default: 2 } });
    expect(added).toEqual(['site-boundary', 'site-boreholes', 'site-footprints', 'site-terrain-eg', 'site-contours', 'site-setbacks']);
    layers.forEach(l => l.dispose());
  });
});

import { describe, expect, it } from 'vitest';
import type { SiteModel, ViewsState } from '../engine/bim-contract';
import { Commands, createBIMStore, emptyModel } from '../engine/bim-store';
import { loadFundi, saveFundi } from '../engine/fundi-file';
import { DEFAULT_SPT_CORRELATIONS, INDICATIVE_WARNING, interpolateSptCorrelation } from '../engine/geotech-correlations';
import {
  buildFenceSection,
  computeCharacteristicValue,
  getBoreholeProfile,
  getDesignSoilParams,
  getGwtDepth,
  getTopsoilThickness,
} from '../engine/site-geotech';
import { exportBoreholeLogPdf, exportBoreholeScheduleCsv, exportLabResultsCsv } from '../engine/site-geotech-export';
import { importLegacySoilDbRecords } from '../engine/site-geotech-import';
import { classifyAASHTO, classifyBS5930Note, classifyUSCS } from '../engine/soil-classify';
import { createSiteBoreholesLayer } from '../siteLayers';
import { applyDesignResultsCommand, isElementDesignStale } from '../StructuralBridge';

const VIEWS: ViewsState = {
  activeTabId: 'tab-plan',
  tabs: [{ id: 'tab-plan', kind: 'plan', label: 'Floor Plan' }],
  sections: [],
  elevations: [],
  details: [],
  saved3D: [],
};

describe('geotech commands, hash staleness, and .fundi persistence', () => {
  it('supports undo/redo for log/layer/spt/sample/lab/gw/paramSet and propagates staleness to StructuralBridge', async () => {
    const store = createBIMStore(emptyModel('Geotech Test'));
    store.execute(
      Commands.addElements([
        {
          id: 'col_1',
          kind: 'column',
          name: 'C1',
          discipline: 'structural',
          storeyId: 'storey_0',
          layer: 'S-COL',
          material: 'concrete',
          ifcClass: 'IfcColumn',
          props: {},
          confidence: 1,
          position: { x: 5, y: 5 },
          rotation: 0,
          shape: 'rect',
          width: 0.3,
          depth: 0.3,
          height: 3,
          baseOffset: 0,
          structural: true,
          flangeThickness: 0,
          webThickness: 0,
        },
      ]),
    );
    store.execute(Commands.addBorehole({ id: 'BH1', kind: 'borehole', e: 5, n: 5, rl: 100, depth: 12, provenance: 'field-verified' }));
    store.execute(
      Commands.addBoreholeLog({
        boreholeId: 'BH1',
        method: 'Rotary',
        date: '2026-12-13',
        loggedBy: 'Eng A',
        termDepth: 12,
        layers: [],
        spt: [],
        samples: [],
        labTests: [],
        gwObs: [],
        provenance: 'field-verified',
      }),
    );
    store.execute(
      Commands.addBoreholeLayer('BH1', {
        id: 'L1',
        fromM: 0,
        toM: 3,
        description: 'Stiff Clay',
        uscs: 'CL',
        params: { gamma: 19, gammaSat: 21, cPrime: 12, phiPrime: 26, cu: 60, E: 18000 },
      }),
    );
    store.execute(Commands.addSptReading('BH1', { depthM: 1.5, N: 14, n60: 14 }));
    store.execute(Commands.addBoreholeSample('BH1', { id: 'S1', depthM: 1.5, kind: 'U100' }));
    store.execute(Commands.addLabTest('BH1', { id: 'T1', sampleId: 'S1', type: 'atterberg', values: { LL: 42, PL: 18 } }));
    store.execute(Commands.addGwObs('BH1', { date: '2026-12-13', depthM: 4.0, note: 'Drilling' }));

    store.execute(
      Commands.createSoilParamSet({
        id: 'PS1',
        name: 'Clay Set',
        source: { boreholeIds: ['BH1'], layerIds: ['L1'], manual: false },
        gamma: 19,
        gammaSat: 21,
        cPrime: 12,
        phiPrime: 26,
        cu: 60,
        allowableBearingKpa: 180,
        gwtDepthM: 4.0,
        assumptions: ['BH1 L1'],
        verifyByEngineer: true,
      }),
    );

    const psVersionBefore = store.getModel().site!.geotech!.paramSets[0]!.version;
    const designCmd = applyDesignResultsCommand(
      [
        {
          elementId: 'col_1',
          utilization: 0.72,
          status: 'pass',
          soilParamSetId: 'PS1',
          soilParamSetVersion: psVersionBefore,
          soilSource: 'site',
        },
      ],
      store.getModel(),
      store.getVersion() + 1,
    );
    store.execute(designCmd);
    const elFresh = store.getElement('col_1')!;
    expect(isElementDesignStale(elFresh, store.getVersion(), store.getModel())).toBe(false);

    // Edit borehole layer -> bumps PS1.version -> marks design STALE
    store.execute(Commands.updateBoreholeLayer('BH1', 'L1', { params: { gamma: 18, cPrime: 5, phiPrime: 22 } }));
    const psVersionAfter = store.getModel().site!.geotech!.paramSets[0]!.version;
    expect(psVersionAfter).not.toBe(psVersionBefore);
    expect(isElementDesignStale(store.getElement('col_1')!, store.getVersion(), store.getModel())).toBe(true);

    // Undo restores previous hash
    expect(store.undo()).toBe(true);
    expect(store.getModel().site!.geotech!.paramSets[0]!.version).toBe(psVersionBefore);

    // .fundi round-trip
    const loaded = await loadFundi(await saveFundi(store.getModel(), VIEWS));
    expect(loaded.report.ok).toBe(true);
    expect(loaded.model.site?.geotech?.logs).toHaveLength(1);
    expect(loaded.model.site?.geotech?.paramSets).toHaveLength(1);
  });
});

describe('site-geotech selectors, classification, correlations, exports, and DB adapter', () => {
  const site: SiteModel = {
    crs: { horizontalEpsg: 32737, verticalDatum: 'EGM96' },
    stations: [],
    boreholes: [
      { id: 'BH1', kind: 'borehole', e: 0, n: 0, rl: 100, depth: 10, gwtDepth: 4.0, provenance: 'field-verified' },
      { id: 'BH2', kind: 'borehole', e: 30, n: 0, rl: 101, depth: 10, gwtDepth: 6.0, provenance: 'field-verified' },
    ],
    geotech: {
      logs: [
        {
          boreholeId: 'BH1',
          method: 'SPT',
          date: '2026-12-13',
          loggedBy: 'Eng',
          termDepth: 10,
          layers: [
            { id: 'L1', fromM: 0, toM: 0.4, description: 'Black cotton topsoil', uscs: 'CH', params: { gamma: 16, phiPrime: 18, cPrime: 5 } },
            { id: 'L2', fromM: 0.4, toM: 10, description: 'Medium sand', uscs: 'SP', params: { gamma: 18, gammaSat: 20, phiPrime: 30, cPrime: 0, cu: 0, E: 20000 } },
          ],
          spt: [{ depthM: 2.0, N: 15 }],
          samples: [{ id: 'S1', depthM: 2.0, kind: 'D' }],
          labTests: [{ id: 'LT1', sampleId: 'S1', type: 'atterberg', values: { LL: 45, PL: 20 } }],
          gwObs: [{ date: '2026-12-13', depthM: 4.0 }],
          provenance: 'field-verified',
        },
        {
          boreholeId: 'BH2',
          method: 'SPT',
          date: '2026-12-13',
          loggedBy: 'Eng',
          termDepth: 10,
          layers: [
            { id: 'L3', fromM: 0, toM: 0.8, description: 'Made ground fill', uscs: 'GM', params: { gamma: 17, phiPrime: 24, cPrime: 0 } },
            { id: 'L4', fromM: 0.8, toM: 10, description: 'Dense sand', uscs: 'SW', params: { gamma: 20, gammaSat: 22, phiPrime: 38, cPrime: 0, cu: 0, E: 30000 } },
          ],
          spt: [],
          samples: [],
          labTests: [],
          gwObs: [{ date: '2026-12-13', depthM: 6.0 }],
          provenance: 'field-verified',
        },
      ],
      paramSets: [],
    },
  };

  it('computes nearest/IDW soil params, GWT, topsoil thickness, characteristic values, and fence section', () => {
    expect(getBoreholeProfile(site, 'BH1')?.layers).toHaveLength(2);
    // Midpoint (15, 0) is equidistant from BH1(0,0) and BH2(30,0) -> IDW average!
    const midParams = getDesignSoilParams(site, { e: 15, n: 0, depthM: 2.0, method: 'idw' });
    expect(midParams?.phiPrime).toBeCloseTo(34, 4);
    expect(midParams?.gamma).toBeCloseTo(19, 4);

    const gwt = getGwtDepth(site, 15, 0, 'idw');
    expect(gwt.gwtDepthM).toBeCloseTo(5.0, 4);

    const top = getTopsoilThickness(site, 15, 0, 'idw');
    expect(top.thicknessM).toBeCloseTo(0.6, 4);

    const ch = computeCharacteristicValue([28, 30, 32], 'lower-bound');
    expect(ch.n).toBe(3);
    expect(ch.spread).toBe(4);
    expect(ch.value).toBeLessThan(ch.mean);

    const fence = buildFenceSection(site, [{ e: -5, n: 0 }, { e: 35, n: 0 }], 5);
    expect(fence.label).toBe('interpreted');
    expect(fence.stations.map(s => s.boreholeId)).toEqual(['BH1', 'BH2']);
  });

  it('classifies USCS (coarse/dual/fine) and AASHTO M 145 and marks BS 5930 descriptive-only', () => {
    expect(classifyUSCS({ passingNo4Pct: 35, passingNo200Pct: 2, cu: 6, cc: 2 }).symbol).toBe('GW');
    expect(classifyUSCS({ passingNo4Pct: 80, passingNo200Pct: 8, cu: 3, cc: 1, liquidLimit: 30, plasticLimit: 26 }).symbol).toBe('SP-SM');
    expect(classifyUSCS({ passingNo200Pct: 75, liquidLimit: 42, plasticLimit: 18 }).symbol).toBe('CL');
    expect(classifyUSCS({ passingNo200Pct: 75, liquidLimit: 65, plasticLimit: 40 }).symbol).toBe('MH');

    expect(classifyAASHTO({ passingNo10Pct: 40, passingNo40Pct: 20, passingNo200Pct: 10, liquidLimit: 20, plasticLimit: 16 }).group).toBe('A-1-a');
    expect(classifyAASHTO({ passingNo200Pct: 60, liquidLimit: 48, plasticLimit: 22 }).group).toBe('A-7-6');
    expect(classifyBS5930Note().automated).toBe(false);
  });

  it('interpolates SPT correlation tables with citations and out-of-range warnings', () => {
    const peck = DEFAULT_SPT_CORRELATIONS[0]!;
    const mid = interpolateSptCorrelation(peck, 15);
    expect(mid.value).toBeCloseTo(31.5, 4);
    expect(mid.outOfRange).toBe(false);
    expect(mid.label).toContain(INDICATIVE_WARNING);

    const high = interpolateSptCorrelation(peck, 65);
    expect(high.outOfRange).toBe(true);
    expect(high.label).toContain('outside');
  });

  it('exports borehole PDF, schedule/lab CSVs, converts legacy DB fixtures, and builds borehole strips', () => {
    const pdf = exportBoreholeLogPdf(site, 'BH1', { name: 'Geo Site' });
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
    expect(exportBoreholeScheduleCsv(site)).toContain('BH1,0.0000,0.0000,100.000,10.00,4.00');
    expect(exportLabResultsCsv(site)).toContain('BH1,S1,2.00,LT1,atterberg');

    const imported = importLegacySoilDbRecords({
      borings: [{ id: 1, boring_number: 'BH-DB-1', boring_type: 'SPT', easting: 10, northing: 20, elevation: 100, total_depth: 8, water_table_depth: 3 }],
      samples: [{ id: 11, boring_id: 1, sample_number: 'S-1', depth_from: 1, depth_to: 2, uscs_classification: 'CL', visual_description: 'Clay', spt_n_value: 10 }],
      tests: [{ id: 101, sample_id: 11, test_type: 'atterberg_limits', test_standard: 'ASTM D4318', results: { liquid_limit: 40, plastic_limit: 18 } }],
    });
    expect(imported.boreholes[0]?.provenance).toBe('imported');
    expect(imported.logs[0]?.layers[0]?.uscs).toBe('CL');

    const layer = createSiteBoreholesLayer(site);
    expect(layer.group.children.length).toBe(4); // 2 layers in BH1 + 2 layers in BH2
    layer.dispose();
  });
});

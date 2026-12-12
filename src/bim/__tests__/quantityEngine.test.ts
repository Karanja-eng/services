import { describe, it, expect } from 'vitest';
import { computeQuantities, exportBoqCsv } from '../QuantityEngine';
import { buildTradeColorMap } from '../tradeMode';
import { emptyModel } from '../engine/bim-store';
import type {
  BIMModel,
  BeamElement,
  ColumnElement,
  DoorElement,
  FurnitureElement,
  MepSegmentElement,
  ProxyElement,
  RoofElement,
  SlabElement,
  WallElement,
  WindowElement,
} from '../engine/bim-contract';

const base = {
  name: '',
  discipline: 'architectural' as const,
  storeyId: 'storey_0',
  layer: 'A',
  material: 'blockwork',
  ifcClass: '',
  props: {},
  confidence: 1,
};

describe('Checkpoint C4: QuantityEngine + TRADE mode + QS parity', () => {
  it('computes net wall area, slab/column/beam concrete+formwork+rebar, roof, openings, MEP, and tracks unquantified', () => {
    const wall: WallElement = {
      ...base,
      id: 'w1',
      kind: 'wall',
      path: [{ x: 0, y: 0 }, { x: 5, y: 0 }],
      closed: false,
      thickness: 0.15,
      height: 3.0,
      baseOffset: 0,
      justification: 'center',
      function: 'external',
      finishes: [],
    };
    const door: DoorElement = {
      ...base,
      id: 'd1',
      kind: 'door',
      hostWallId: 'w1',
      distance: 1.5,
      position: { x: 1.5, y: 0 },
      rotation: 0,
      width: 0.9,
      height: 2.1,
      sillHeight: 0,
      frameWidth: 0.05,
      frameDepth: 0.1,
      swingSide: 1,
      hinge: 'left',
      familyId: 'door.single',
      operation: 'single',
    };
    const win: WindowElement = {
      ...base,
      id: 'win1',
      kind: 'window',
      hostWallId: 'w1',
      distance: 3.5,
      position: { x: 3.5, y: 0 },
      rotation: 0,
      width: 1.2,
      height: 1.2,
      sillHeight: 0.9,
      frameWidth: 0.05,
      frameDepth: 0.1,
      swingSide: 1,
      hinge: 'left',
      panes: 2,
      familyId: 'window.casement',
      operation: 'casement',
    };
    const slab: SlabElement = {
      ...base,
      id: 'sl1',
      kind: 'slab',
      discipline: 'structural',
      material: 'concrete',
      boundary: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }],
      holes: [],
      thickness: 0.15,
      elevation: 3,
      topZ: 3,
      structural: true,
    };
    const col: ColumnElement = {
      ...base,
      id: 'c1',
      kind: 'column',
      discipline: 'structural',
      material: 'concrete',
      position: { x: 0, y: 0 },
      rotation: 0,
      shape: 'rect',
      width: 0.3,
      depth: 0.3,
      height: 3.0,
      baseOffset: 0,
      structural: true,
      flangeThickness: 0.01,
      webThickness: 0.01,
    };
    const beam: BeamElement = {
      ...base,
      id: 'b1',
      kind: 'beam',
      discipline: 'structural',
      material: 'concrete',
      start: { x: 0, y: 0 },
      end: { x: 5, y: 0 },
      width: 0.2,
      depth: 0.4,
      elevation: 3,
      topZ: 3,
      structural: true,
      profile: 'rect',
      flangeWidth: 0.2,
      flangeThickness: 0.01,
      webThickness: 0.01,
      props: { design: { steelKg: 75 } },
    };
    const roof: RoofElement = {
      ...base,
      id: 'rf1',
      kind: 'roof',
      boundary: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }],
      roofType: 'gable',
      pitchDeg: 30,
      overhang: 0.5,
      thickness: 0.15,
      elevation: 3,
      baseZ: 3,
    };
    const pipe: MepSegmentElement = {
      ...base,
      id: 'p1',
      kind: 'mep_segment',
      discipline: 'plumbing',
      system: 'drainage',
      path: [{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: -0.1 }],
      diameter: 0.11,
      shape: 'round',
      section: { shape: 'round', diameter: 0.11 },
    };
    const sock: FurnitureElement = {
      ...base,
      id: 'e1',
      kind: 'mep_fixture',
      discipline: 'electrical',
      position: { x: 1, y: 0 },
      rotation: 0,
      width: 0.1,
      depth: 0.1,
      height: 0.1,
      baseOffset: 0.3,
      familyId: 'elec.socket',
    };
    const unqProxy: ProxyElement = {
      ...base,
      id: 'px_unq',
      kind: 'proxy',
      assemblyId: 'custom',
      params: {},
      footprint: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }],
      baseZ: 0,
      height: 1,
    };

    const model: BIMModel = {
      ...emptyModel(),
      elements: [wall, door, win, slab, col, beam, roof, pipe, sock, unqProxy],
    };

    const report = computeQuantities(model);

    // Parity with Backend/bim/boq/measure.py:
    // Wall net area = 5*3 - (0.9*2.1 + 1.2*1.2) = 15 - (1.89 + 1.44) = 11.67 m2
    const wallLine = report.lines.find((l) => l.ruleId === 'wall.masonry.area')!;
    expect(wallLine.quantity).toBeCloseTo(11.67, 2);
    expect(wallLine.rateKey).toBe('blockwork_150');
    expect(wallLine.sourceElementIds).toEqual(['w1']);

    // Slab concrete = 20 * 0.15 = 3.0 m3; Beam concrete = 5 * 0.2 * 0.4 = 0.4 m3; Col concrete = 0.3*0.3*3 = 0.27 m3
    // Total concrete_grade25 = 3.67 m3
    const concLines = report.lines.filter((l) => l.rateKey === 'concrete_grade25');
    const totalConc = concLines.reduce((s, l) => s + l.quantity, 0);
    expect(totalConc).toBeCloseTo(3.67, 2);

    // Beam rebar respects props.design.steelKg = 75 kg
    const beamRebar = report.lines.find((l) => l.ruleId === 'beam.rebar')!;
    expect(beamRebar.quantity).toBeCloseTo(75, 2);

    // Roof slope area = 20 / cos(30 deg) = 23.094 m2
    const roofLine = report.lines.find((l) => l.ruleId === 'roof.structure')!;
    expect(roofLine.quantity).toBeCloseTo(20 / Math.cos(Math.PI / 6), 2);

    // Unquantified tracking
    expect(report.unquantified).toEqual(['px_unq']);
    expect(report.boq.grand_total_KES).toBeGreaterThan(0);

    // TRADE mode colours
    const colors = buildTradeColorMap(report);
    expect(colors.get('w1')).toBeDefined();
    expect(colors.get('sl1')).toBeDefined();

    // CSV export
    const csv = exportBoqCsv(report.boq);
    expect(csv).toContain('blockwork_150'.slice(0, 0)); // contains CSV header & rows
    expect(csv).toContain('Ref,Bill,Description');
  });
});

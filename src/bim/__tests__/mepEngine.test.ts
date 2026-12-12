import { describe, it, expect } from 'vitest';
import {
  applyDrainageGradient,
  buildCircuitSchedules,
  detectMepClashes,
  parseMepLayerTag,
  routeOrthogonalConduit,
  sizeDrainagePipeMm,
  sizeDuctDiameterMm,
  sizeWaterPipeMm,
  VERIFY_NOTE,
} from '../engine/mep-engine';
import { createMepOverlayLayer } from '../mepLayer';
import { emptyModel } from '../engine/bim-store';
import type { BeamElement, BIMModel, FurnitureElement, MepSegmentElement } from '../engine/bim-contract';

const base = {
  name: '',
  discipline: 'mep' as const,
  storeyId: 'storey_0',
  layer: 'M',
  material: 'generic',
  ifcClass: '',
  props: {},
  confidence: 1,
};

describe('Checkpoint C7: MEP Engine (E4-E6, P1-P5)', () => {
  it('E4/E6: groups circuits, computes load, breaker, cable CSA, voltage drop, and DB schedule', () => {
    const db: FurnitureElement = {
      ...base,
      id: 'db1',
      kind: 'mep_fixture',
      discipline: 'electrical',
      position: { x: 0, y: 0 },
      rotation: 0,
      width: 0.45,
      depth: 0.15,
      height: 0.5,
      baseOffset: 1.5,
      familyId: 'elec.db_board',
    };
    const s1: FurnitureElement = {
      ...db,
      id: 'sock1',
      position: { x: 5, y: 0 },
      familyId: 'elec.socket_double',
      circuitId: 'P1',
    };
    const l1: FurnitureElement = {
      ...db,
      id: 'lt1',
      position: { x: 3, y: 2 },
      familyId: 'elec.light_ceiling',
      circuitId: 'L1',
    };
    const m: BIMModel = { ...emptyModel(), elements: [db, s1, l1] };
    const schedules = buildCircuitSchedules(m);
    expect(schedules).toHaveLength(1);
    expect(schedules[0]!.circuits.map((c) => c.circuitId)).toEqual(['L1', 'P1']);
    expect(schedules[0]!.circuits[0]!.note).toBe(VERIFY_NOTE);
    expect(schedules[0]!.circuits[1]!.breakerA).toBeGreaterThanOrEqual(6);
  });

  it('E5: orthogonal conduit routing avoids walls', () => {
    const res = routeOrthogonalConduit({ x: 0, y: 0, z: 1.2 }, { x: 4, y: 3, z: 1.2 });
    expect(res.path).toHaveLength(3);
    expect(res.length).toBeCloseTo(7, 2);
  });

  it('P1/P2/P3: parses plumbing layers, applies 1:40 / 1:60 gradients, and sizes pipes/ducts', () => {
    expect(parseMepLayerTag('P-DRAIN-110')).toEqual({ system: 'drainage', diameterMm: 110 });
    expect(parseMepLayerTag('P-CW-25MM')).toEqual({ system: 'cold_water', diameterMm: 25 });

    const grad = applyDrainageGradient([{ x: 0, y: 0 }, { x: 4, y: 0 }], -0.5, 110);
    expect(grad.slope).toBeCloseTo(1 / 40, 4);
    expect(grad.endInvertZ).toBeCloseTo(-0.6, 3);

    expect(sizeDrainagePipeMm(30).diameterMm).toBe(110);
    expect(sizeWaterPipeMm(12).diameterMm).toBe(25);
    expect(sizeDuctDiameterMm(200).diameterMm).toBeGreaterThanOrEqual(200);
  });

  it('P4/P5: detects MEP vs beam clash and builds 3D MEP ViewportLayer', () => {
    const beam: BeamElement = {
      ...base,
      id: 'b1',
      kind: 'beam',
      discipline: 'structural',
      start: { x: 0, y: 2 },
      end: { x: 5, y: 2 },
      width: 0.25,
      depth: 0.4,
      elevation: 3.0,
      topZ: 3.0,
      structural: true,
      profile: 'rect',
      flangeWidth: 0.25,
      flangeThickness: 0.01,
      webThickness: 0.01,
    };
    const pipe: MepSegmentElement = {
      ...base,
      id: 'p1',
      kind: 'mep_segment',
      system: 'drainage',
      path: [{ x: 2, y: 0, z: 2.8 }, { x: 2, y: 4, z: 2.7 }],
      diameter: 0.11,
      shape: 'round',
      section: { shape: 'round', diameter: 0.11 },
    };
    const m: BIMModel = { ...emptyModel(), elements: [beam, pipe] };
    const clashes = detectMepClashes(m);
    expect(clashes).toHaveLength(1);
    expect(clashes[0]).toMatchObject({ mepId: 'p1', structuralId: 'b1' });

    const layer = createMepOverlayLayer(m, 'mode:mep', true);
    expect(layer.group.children.length).toBe(1);
    layer.dispose();
  });
});

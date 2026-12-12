import { describe, it, expect } from 'vitest';
import {
  createDoorWindowTradeLayer,
  createElectricalPlumbingTradeLayer,
  createInternalFinishesTradeLayer,
  createSubstructureTradeLayer,
} from '../takeoffLayers';
import { emptyModel } from '../engine/bim-store';
import type { BIMModel, DoorElement, SlabElement, SpaceElement } from '../engine/bim-contract';

const base = {
  name: '',
  discipline: 'architectural' as const,
  storeyId: 'storey_0',
  layer: 'A',
  material: 'generic',
  ifcClass: '',
  props: {},
  confidence: 1,
};

describe('Checkpoint C8: takeoff2 TRADE/MEP ViewportLayers', () => {
  it('builds all 4 TRADE/MEP ViewportLayers from BIMModel and disposes cleanly', () => {
    const door: DoorElement = {
      ...base,
      id: 'd1',
      kind: 'door',
      hostWallId: 'w1',
      distance: 1,
      position: { x: 1, y: 0 },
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
    const space: SpaceElement = {
      ...base,
      id: 'sp1',
      kind: 'space',
      boundary: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }],
      holes: [],
      number: '101',
      label: 'Room',
      area: 16,
      category: 'room',
    };
    const fdn: SlabElement = {
      ...base,
      id: 'fdn1',
      kind: 'slab',
      discipline: 'structural',
      boundary: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }],
      holes: [],
      thickness: 0.25,
      elevation: -0.5,
      topZ: -0.5,
      structural: true,
      slabType: 'foundation',
    };
    const m: BIMModel = { ...emptyModel(), elements: [door, space, fdn] };

    const layers = [
      createDoorWindowTradeLayer(m),
      createInternalFinishesTradeLayer(m),
      createSubstructureTradeLayer(m),
      createElectricalPlumbingTradeLayer(m),
    ];
    expect(layers[0]!.group.children.length).toBe(1);
    expect(layers[1]!.group.children.length).toBe(1);
    expect(layers[2]!.group.children.length).toBe(1);
    for (const l of layers) l.dispose();
  });
});

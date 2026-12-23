import { describe, it, expect } from 'vitest';
import { buildAnalyticalModel } from '../AnalyticalModelBuilder';
import { applyDesignResultsCommand, isElementDesignStale, getDesignSummary } from '../StructuralBridge';
import { createBuilderStructuralLayer, createStructuralOverlayLayer } from '../structuralLayer';
import { computeQuantities } from '../QuantityEngine';
import { createBIMStore, emptyModel, Commands } from '../engine/bim-store';
import type { BeamElement, ColumnElement, SlabElement, SpaceElement } from '../engine/bim-contract';

const base = {
  name: '',
  discipline: 'structural' as const,
  storeyId: 'storey_0',
  layer: 'S',
  material: 'concrete',
  ifcClass: '',
  props: {},
  confidence: 1,
};

const mkCol = (id: string, x: number, y: number): ColumnElement => ({
  ...base,
  id,
  kind: 'column',
  position: { x, y },
  rotation: 0,
  shape: 'rect',
  width: 0.3,
  depth: 0.3,
  height: 3.0,
  baseOffset: 0,
  structural: true,
  flangeThickness: 0.01,
  webThickness: 0.01,
});

const mkBeam = (id: string, x0: number, y0: number, x1: number, y1: number): BeamElement => ({
  ...base,
  id,
  kind: 'beam',
  start: { x: x0, y: y0 },
  end: { x: x1, y: y1 },
  width: 0.25,
  depth: 0.45,
  elevation: 3.0,
  topZ: 3.0,
  structural: true,
  profile: 'rect',
  flangeWidth: 0.25,
  flangeThickness: 0.01,
  webThickness: 0.01,
});

describe('Checkpoint C5: Structural Bridge + AnalyticalModelBuilder + Overlay Layer', () => {
  it('renders Structure Builder members in its shared 3D layer', () => {
    const layer = createBuilderStructuralLayer([
      {
        id: 'column-1',
        type: 'column',
        position: { x: 0, y: 0, z: 0 },
        properties: { width: 0.3, depth: 0.3, height: 3 },
      },
      {
        id: 'beam-1',
        type: 'beam',
        position: { start: { x: 0, y: 0, z: 3 }, end: { x: 5, y: 0, z: 3 } },
        properties: { width: 0.3, depth: 0.5 },
      },
    ]);

    expect(layer.group.children.map((child) => child.userData.elementId)).toEqual([
      'column-1',
      'beam-1',
    ]);
    layer.dispose();
  });

  it('builds analytical model, writes back design via Command, marks stale on edit, and feeds BOQ kg', () => {
    const slab: SlabElement = {
      ...base,
      id: 'sl1',
      kind: 'slab',
      boundary: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }],
      holes: [],
      thickness: 0.15,
      elevation: 3.0,
      topZ: 3.0,
      structural: true,
    };
    const space: SpaceElement = {
      ...base,
      id: 'sp1',
      kind: 'space',
      discipline: 'architectural',
      boundary: slab.boundary,
      holes: [],
      number: '101',
      label: 'Office',
      area: 20,
      category: 'office',
    };

    const store = createBIMStore({
      ...emptyModel(),
      elements: [
        mkCol('c1', 0, 0),
        mkCol('c2', 5, 0),
        mkCol('c3', 5, 4),
        mkCol('c4', 0, 4),
        mkBeam('b1', 0, 0, 5, 0),
        mkBeam('b2', 5, 0, 5, 4),
        slab,
        space,
      ],
    });

    const am = buildAnalyticalModel(store.getModel());
    expect(am.nodes).toHaveLength(8); // 4 base + 4 top merged nodes
    expect(am.members).toHaveLength(6); // 4 cols + 2 beams
    expect(am.supports).toHaveLength(4); // 4 base supports
    expect(am.loads.find((l) => l.loadCase === 'LL')?.intensityKNm2).toBe(2.5); // office BS 6399

    // Write back design result as 1 undoable Command
    const verAtDesign = store.getVersion();
    const cmd = applyDesignResultsCommand(
      [{ elementId: 'b1', utilization: 0.82, status: 'pass', steelKg: 142.5, depth: 0.5 }],
      store.getModel(),
      verAtDesign,
    );
    store.execute(cmd);

    const b1After = store.getElement('b1') as BeamElement;
    expect(b1After.depth).toBe(0.5);
    expect(getDesignSummary(b1After)?.utilization).toBeCloseTo(0.82);
    expect(isElementDesignStale(b1After, verAtDesign)).toBe(false);

    // BOQ reinforcement kg reflects written-back BBS/design steelKg
    const boqReport = computeQuantities(store.getModel());
    const beamRebar = boqReport.lines.find((l) => l.ruleId === 'beam.rebar')!;
    expect(beamRebar.quantity).toBeGreaterThanOrEqual(142.5);

    // Structural overlay ViewportLayer builds cleanly
    const layer = createStructuralOverlayLayer(store.getModel(), am, 'mode:structure', true);
    expect(layer.group.children.length).toBeGreaterThan(0);
    layer.dispose();

    // Moving a column marks existing design results STALE (not deleted)
    store.execute(Commands.updateElements([{ id: 'c1', patch: { position: { x: 0.5, y: 0 } } as any }]));
    const b1Stale = store.getElement('b1')!;
    expect(getDesignSummary(b1Stale)).not.toBeNull();
    expect(isElementDesignStale(b1Stale, store.getVersion())).toBe(true);

    // Undo restores
    store.undo(); // undo column move
    store.undo(); // undo design write-back
    expect((store.getElement('b1') as BeamElement).depth).toBe(0.45);
    expect(getDesignSummary(store.getElement('b1')!)).toBeNull();
  });
});

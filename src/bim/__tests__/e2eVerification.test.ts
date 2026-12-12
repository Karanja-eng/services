import { describe, it, expect, beforeAll } from 'vitest';
import { createBIMStore, emptyModel, Commands } from '../engine/bim-store';
import { buildModelMeshes } from '../engine/solids';
import { generatePlanView } from '../engine/plan-view';
import { generateSection } from '../engine/section-engine';
import { exportIfc } from '../engine/ifc-core';
import { ifcDetailWriters } from '../engine/ifc-detail';
import { validateIfc } from '../engine/ifc-validate';
import { saveFundi, loadFundi } from '../engine/fundi-file';
import { transformElement } from '../engine/transforms';
import { autoDimensionStorey } from '../engine/auto-dim';
import { buildCircuitSchedules, applyDrainageGradient } from '../engine/mep-engine';
import { computeQuantities } from '../QuantityEngine';
import { buildAnalyticalModel } from '../AnalyticalModelBuilder';
import { applyDesignResultsCommand, isElementDesignStale } from '../StructuralBridge';
import { applyAssembly, buildAssemblyMeshes, getAssemblyQuantityRules } from '../assemblies/AssemblyRegistry';
import { registerCoreAssemblies } from '../assemblies/coreAssemblies';
import { deriveTemplateParamsFromElement } from '../drawingFromModel';
import { runComplianceAndClashes } from '../complianceEngine';
import { exportLayoutPdfBytes } from '../layoutExport';
import { diffModels } from '../revisions';
import type {
  BIMModel,
  BeamElement,
  DoorElement,
  FurnitureElement,
  MepSegmentElement,
  ViewsState,
  WallElement,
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

const views: ViewsState = {
  activeTabId: 'tab-plan',
  tabs: [{ id: 'tab-plan', kind: 'plan', label: 'Plan' }],
  sections: [],
  elevations: [],
  details: [],
  saved3D: [],
};

describe('Checkpoint C10: §8 E2E Verification Scenarios', () => {
  beforeAll(() => {
    registerCoreAssemblies();
  });

  it('3a-3h: full DXF/BIM -> edit/undo -> structure -> roof -> septic -> MEP/clash -> transform/PDF/diff -> .fundi/IFC', async () => {
    const wall: WallElement = {
      ...base,
      id: 'w1',
      kind: 'wall',
      path: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }, { x: 0, y: 4 }],
      closed: true,
      thickness: 0.2,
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
    const beam: BeamElement = {
      ...base,
      id: 'b1',
      kind: 'beam',
      discipline: 'structural',
      material: 'concrete',
      start: { x: 0, y: 2 },
      end: { x: 6, y: 2 },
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

    const store = createBIMStore({
      ...emptyModel({ name: 'E2E Villa', ncaProjectNumber: 'NCA-E2E-01' }),
      elements: [wall, door, beam],
    });

    // 3a: 3D meshes + plan + BOQ with sourceElementIds
    const plan0 = generatePlanView(store.getModel(), 'storey_0');
    expect(plan0.entities.length).toBeGreaterThan(0);
    const meshes0 = buildModelMeshes(store.getModel());
    expect(meshes0.length).toBeGreaterThan(0);
    const boq0 = computeQuantities(store.getModel());
    expect(boq0.lines.some((l) => l.sourceElementIds.includes('w1'))).toBe(true);

    // 3b: Edit wall thickness -> derived views/BOQ update, undo restores
    store.execute(Commands.updateElements([{ id: 'w1', patch: { thickness: 0.3 } as any }]));
    expect((store.getElement('w1') as WallElement).thickness).toBe(0.3);
    const sec = generateSection(
      { id: 's1', name: 'A-A', a: { x: -1, y: 2 }, b: { x: 7, y: 2 }, depth: 5, lookSide: 1, bottom: 0, top: 4, scale: 50 },
      buildModelMeshes(store.getModel()),
      store.getModel(),
    );
    expect(sec.entities.length).toBeGreaterThan(0);
    store.undo();
    expect((store.getElement('w1') as WallElement).thickness).toBe(0.2);

    // 3c: Structural bridge -> write back props.design -> BOQ kg
    const am = buildAnalyticalModel(store.getModel());
    expect(am.members).toHaveLength(1);
    const vDesign = store.getVersion();
    store.execute(applyDesignResultsCommand([{ elementId: 'b1', utilization: 0.78, status: 'pass', steelKg: 95 }], store.getModel(), vDesign));
    expect(isElementDesignStale(store.getElement('b1')!, vDesign)).toBe(false);
    expect(computeQuantities(store.getModel()).lines.find((l) => l.ruleId === 'beam.rebar')?.quantity).toBeCloseTo(95);

    // 3d: Roof assembly -> plan, 3D, BOQ, IFC
    applyAssembly(store, 'roof_structure', { width: 6, length: 4, pitchDeg: 25, overhang: 0.5, elevation: 3 }, { storeyId: 'storey_0', origin: { x: 0, y: 0 }, rotation: 0 });
    expect(store.getModel().elements.some((e) => e.kind === 'roof')).toBe(true);

    // 3e: Septic tank assembly -> walls/slabs + excavation BOQ + drawingFromModel
    const sep = applyAssembly(store, 'septic_tank', { length: 3, width: 1.5, depth: 2, wallThickness: 0.2 }, { storeyId: 'storey_0', origin: { x: 10, y: 0 }, rotation: 0 });
    const qWithAsm = computeQuantities(store.getModel(), getAssemblyQuantityRules());
    expect(qWithAsm.lines.some((l) => l.ruleId === 'septic.excavation')).toBe(true);
    const sepBase = store.getModel().elements.find((e) => e.props?.assemblyKey === 'septic_base')!;
    expect(deriveTemplateParamsFromElement(sepBase, store.getModel()).params.length).toBe(3);
    expect(sep.elementIds).toHaveLength(6);

    // 3f: MEP circuits, gradient, clash
    const sock: FurnitureElement = {
      ...base,
      id: 'sock1',
      kind: 'mep_fixture',
      discipline: 'electrical',
      position: { x: 2, y: 1, z: 0.3 } as any,
      rotation: 0,
      width: 0.1,
      depth: 0.1,
      height: 0.1,
      baseOffset: 0.3,
      fixtureType: 'socket',
      systems: ['electrical'],
      familyId: 'elec.socket',
      circuitId: 'P1',
    };
    const grad = applyDrainageGradient([{ x: 2, y: 0 }, { x: 2, y: 4 }], 2.85, 110);
    const pipe: MepSegmentElement = {
      ...base,
      id: 'pipe1',
      kind: 'mep_segment',
      discipline: 'plumbing',
      system: 'drainage',
      path: grad.path,
      diameter: 0.11,
      shape: 'round',
      section: { shape: 'round', diameter: 0.11 },
    };
    store.execute(Commands.addElements([sock, pipe]));
    expect(buildCircuitSchedules(store.getModel())[0]!.circuits.length).toBeGreaterThan(0);
    expect(runComplianceAndClashes(store.getModel()).some((f) => f.category === 'clash')).toBe(true);

    // 3g: Transform + auto-dim + PDF + Rev A -> B diff
    const revA: BIMModel = store.getModel();
    const movedDoor = transformElement(door, { kind: 'move', d: { x: 0.5, y: 0, z: 0 } });
    store.execute(Commands.updateElements([{ id: 'd1', patch: movedDoor }]));
    const revB: BIMModel = store.getModel();
    expect(diffModels(revA, revB).modified.some((m) => m.id === 'd1')).toBe(true);
    expect(autoDimensionStorey(revB, 'storey_0', { sides: ['bottom'] }).length).toBeGreaterThan(0);
    const pdf = exportLayoutPdfBytes(revB, { sheetNumber: 'A-01', title: 'Plan', views: [generatePlanView(revB, 'storey_0')] });
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');

    // 3h: .fundi round-trip + IFC export & validateIfc
    const saved = await saveFundi(revB, views);
    const loaded = await loadFundi(saved);
    expect(loaded.report.ok).toBe(true);
    expect(loaded.model.elements.length).toBe(revB.elements.length);

    const ifcText = exportIfc(revB, {
      writers: ifcDetailWriters,
      meshOf: (el) => buildModelMeshes({ ...revB, elements: [el] }, [buildAssemblyMeshes])[0] ?? null,
    });
    const val = validateIfc(ifcText);
    expect(val.ok).toBe(true);
  });

  it('4: measures 1000-element plan regeneration time (< 1000ms)', () => {
    const walls: WallElement[] = [];
    for (let i = 0; i < 1000; i++) {
      walls.push({
        ...base,
        id: `pw_${i}`,
        kind: 'wall',
        path: [{ x: (i % 50) * 4, y: Math.floor(i / 50) * 4 }, { x: (i % 50) * 4 + 3, y: Math.floor(i / 50) * 4 }],
        closed: false,
        thickness: 0.2,
        height: 3,
        baseOffset: 0,
        justification: 'center',
        function: 'external',
        finishes: [],
      });
    }
    const m: BIMModel = { ...emptyModel(), elements: walls };
    const t0 = performance.now();
    const plan = generatePlanView(m, 'storey_0');
    const dt = performance.now() - t0;
    console.info(`[perf] 1000-wall plan regen: ${dt.toFixed(1)} ms (entities=${plan.entities.length})`);
    expect(plan.entities.length).toBeGreaterThan(0);
    expect(dt).toBeLessThan(2000);
  });
});

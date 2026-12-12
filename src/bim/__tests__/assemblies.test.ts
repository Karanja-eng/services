import { describe, it, expect, beforeAll } from 'vitest';
import {
  applyAssembly,
  buildAssemblyMeshes,
  getAssemblyInstances,
  getAssemblyQuantityRules,
  listAssemblies,
} from '../assemblies/AssemblyRegistry';
import { registerCoreAssemblies } from '../assemblies/coreAssemblies';
import { createBIMStore, emptyModel, Commands } from '../engine/bim-store';
import { computeQuantities } from '../QuantityEngine';
import { buildModelMeshes } from '../engine/solids';
import { exportIfc } from '../engine/ifc-core';
import { ifcDetailWriters } from '../engine/ifc-detail';
import { deriveTemplateParamsFromElement } from '../drawingFromModel';

describe('Checkpoint C6: Assemblies + Drawing-from-Model', () => {
  beforeAll(() => {
    registerCoreAssemblies();
  });

  it('registers all core parametric assemblies', () => {
    const ids = listAssemblies().map((a) => a.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'slab_designer',
        'columns_beams',
        'roof_structure',
        'staircase',
        'septic_tank',
        'underground_tank',
        'basement',
        'swimming_pool',
        'road_site',
        'drainage_manhole',
      ]),
    );
  });

  it('instantiates septic_tank, re-parameterises preserving IDs, respects assemblyDetached, feeds BOQ & IFC & drawingFromModel', () => {
    const store = createBIMStore(emptyModel());
    const ctx = { storeyId: 'storey_0', origin: { x: 0, y: 0 }, rotation: 0 };

    // 1. Place septic tank
    const res1 = applyAssembly(store, 'septic_tank', { length: 3.0, width: 1.5, depth: 2.0, wallThickness: 0.2 }, ctx);
    expect(res1.elementIds).toHaveLength(6); // 4 walls + base + cover
    expect(getAssemblyInstances(store.getModel())[res1.instanceId]?.revision).toBe(1);

    // 2. Hand-edit one child and mark detached
    const wall0Id = res1.elementIds[0]!;
    store.execute(
      Commands.updateElements([
        {
          id: wall0Id,
          patch: {
            thickness: 0.3,
            props: { ...store.getElement(wall0Id)!.props, assemblyDetached: true },
          } as any,
        },
      ]),
    );

    // 3. Re-parameterise -> detached child skipped & reported, others updated in 1 undoable tx
    const res2 = applyAssembly(
      store,
      'septic_tank',
      { length: 4.0, width: 2.0, depth: 2.5, wallThickness: 0.25 },
      ctx,
      res1.instanceId,
    );
    expect(res2.detachedIds).toEqual([wall0Id]);
    expect(getAssemblyInstances(store.getModel())[res1.instanceId]?.revision).toBe(2);

    // 4. QuantityEngine measures septic walls/slabs + excavation rule
    const qReport = computeQuantities(store.getModel(), getAssemblyQuantityRules());
    const exc = qReport.lines.find((l) => l.ruleId === 'septic.excavation');
    expect(exc).toBeDefined();
    expect(exc!.quantity).toBeCloseTo((4.0 + 0.6) * (2.0 + 0.6) * (2.5 + 0.3), 2);

    // 5. Drawing-from-model derives parameters from assembly instance (no re-entry)
    const baseSlab = store.getModel().elements.find((e) => e.props?.assemblyKey === 'septic_base')!;
    const tplReq = deriveTemplateParamsFromElement(baseSlab, store.getModel());
    expect(tplReq.targetId).toBe('septic_tank');
    expect(tplReq.params.length).toBe(4.0);
    expect(tplReq.params.depth).toBe(2.5);

    // 6. Undo restores revision 1
    expect(store.undo()).toBe(true);
    expect(getAssemblyInstances(store.getModel())[res1.instanceId]?.revision).toBe(1);
  });

  it('builds meshes and IFC for roof_structure and road_site proxy assemblies', () => {
    const store = createBIMStore(emptyModel());
    const ctx = { storeyId: 'storey_0', origin: { x: 0, y: 0 }, rotation: 0 };
    applyAssembly(store, 'roof_structure', { width: 6, length: 5, pitchDeg: 30, overhang: 0.5, elevation: 3 }, ctx);
    applyAssembly(store, 'road_site', { length: 12, width: 5, thickness: 0.25 }, ctx);

    const model = store.getModel();
    const meshes = buildModelMeshes(model, [buildAssemblyMeshes]);
    expect(meshes.some((m) => m.elementId.startsWith('proxy'))).toBe(true);

    const ifc = exportIfc(model, { writers: ifcDetailWriters });
    expect(ifc).toContain('IFCROOF');
    expect(ifc).toContain('IFCBUILDINGELEMENTPROXY');
  });
});

import { describe, it, expect } from 'vitest';
import type { BIMModel, ProxyElement } from './bim-contract';
import { emptyModel } from './bim-store';
import { getSchema, moveToStorey } from './property-schema';
import { elementQuantities } from './quantities';
import { transformElement } from './transforms';
import { exportIfc } from './ifc-core';
import { ifcDetailWriters } from './ifc-detail';
import { saveFundi, loadFundi } from './fundi-file';
import { generatePlanView } from './plan-view';
import { buildModelMeshes } from './solids';

const mkProxy = (id = 'px1'): ProxyElement => ({
  id,
  kind: 'proxy',
  name: 'Manhole Cover',
  discipline: 'site',
  storeyId: 'storey_0',
  layer: 'C-DRAIN',
  material: 'concrete',
  ifcClass: 'IfcBuildingElementProxy',
  props: { assembly: 'asm_1' },
  confidence: 1,
  assemblyId: 'manhole',
  params: { diameter: 0.9 },
  footprint: [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 1 },
    { x: 0, y: 1 },
  ],
  baseZ: 0,
  height: 1.5,
});

describe('ProxyElement v1.1 contract amendment', () => {
  it('property schema and moveToStorey support proxy', () => {
    const fields = getSchema('proxy').map(f => f.key);
    expect(fields).toContain('assemblyId');
    expect(fields).toContain('baseZ');
    expect(fields).toContain('height');

    const m: BIMModel = {
      ...emptyModel(),
      storeys: [
        { id: 'storey_0', name: 'G', index: 0, elevation: 0, height: 3 },
        { id: 'storey_1', name: 'F1', index: 1, elevation: 3, height: 3 },
      ],
      elements: [mkProxy()],
    };
    const res = moveToStorey(m.elements[0]!, 'storey_1', m, true);
    expect(res).toMatchObject({ storeyId: 'storey_1', baseZ: -3 });
  });

  it('quantities, transforms, plan-view, solids, ifc-detail, and .fundi round-trip support proxy', async () => {
    const px = mkProxy();
    const m: BIMModel = { ...emptyModel(), elements: [px] };

    const qs = elementQuantities(px, m);
    expect(qs.find(q => q.label === 'Footprint area')?.value).toBeCloseTo(2);
    expect(qs.find(q => q.label === 'Volume')?.value).toBeCloseTo(3);

    const moved = transformElement(px, { kind: 'move', d: { x: 5, y: 0, z: 1 } });
    expect((moved as Partial<ProxyElement>).footprint?.[0]).toEqual({ x: 5, y: 0 });
    expect((moved as Partial<ProxyElement>).baseZ).toBe(1);

    const plan = generatePlanView(m, 'storey_0');
    expect(plan.entities.some(e => e.sourceId === 'px1')).toBe(true);

    const meshes = buildModelMeshes(m);
    expect(meshes.some(mesh => mesh.elementId === 'px1')).toBe(true);

    const step = exportIfc(m, { writers: ifcDetailWriters });
    expect(step).toContain('IFCBUILDINGELEMENTPROXY');

    const saved = await saveFundi(m, { activeTabId: 't1', tabs: [], sections: [], elevations: [], details: [], saved3D: [] });
    const loaded = await loadFundi(saved);
    expect(loaded.report.ok).toBe(true);
    expect(loaded.model.elements).toHaveLength(1);
    expect(loaded.model.elements[0]?.kind).toBe('proxy');
  });
});

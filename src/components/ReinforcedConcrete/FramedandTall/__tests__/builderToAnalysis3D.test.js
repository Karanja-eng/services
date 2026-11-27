import {
  builderToAnalysis3D,
  resolveMaterialProperties,
  rectangularTorsionJ,
  CONCRETE_GRADES,
} from '../builderToAnalysis3D';

const makeColumn = (id, x, y, extra = {}) => ({
  id,
  type: 'column',
  layer: 'Floor 1',
  position: { x, y, z: 0 },
  properties: { width: 0.45, depth: 0.45, height: 3.5, material: 'C30', ...extra },
});

const makeBeam = (id, x0, y0, x1, y1, extra = {}) => ({
  id,
  type: 'beam',
  layer: 'Floor 1',
  position: { start: { x: x0, y: y0, z: 3.5 }, end: { x: x1, y: y1, z: 3.5 } },
  properties: { width: 0.3, depth: 0.6, material: 'C30', ...extra },
});

const makeSlab = (id, x, y, w, d, extra = {}) => ({
  id,
  type: 'slab',
  layer: 'Floor 1',
  position: { x, y, z: 3.5 },
  properties: { width: w, depth: d, thickness: 0.15, load: 5.0, ...extra },
});

describe('builderToAnalysis3D Compiler', () => {
  test('resolves material properties correctly for standard grades', () => {
    const c25 = resolveMaterialProperties('C25');
    expect(c25.E).toBe(31.5e9);
    expect(c25.nu).toBe(0.2);
    expect(c25.G).toBeCloseTo(31.5e9 / 2.4, 0);

    const c30 = resolveMaterialProperties('C30/37');
    expect(c30.E).toBe(33.0e9);

    const steel = resolveMaterialProperties('Steel');
    expect(steel.E).toBe(210.0e9);
    expect(steel.nu).toBe(0.3);
  });

  test('computes rectangular torsional constant J with positive values', () => {
    const J = rectangularTorsionJ(0.3, 0.6);
    expect(J).toBeGreaterThan(0);
    expect(J).toBeLessThan(0.3 * 0.6 * 0.6 * 0.6);
  });

  test('compiles a single bay frame and merges shared junction nodes', () => {
    const elements = [
      makeColumn('C1', 0, 0),
      makeColumn('C2', 5, 0),
      makeBeam('B1', 0, 0, 5, 0),
    ];

    const { ok, analyticalPayload, summary } = builderToAnalysis3D({ elements, floorHeight: 3.5 });

    expect(ok).toBe(true);
    expect(analyticalPayload.dimensions).toBe(3);
    expect(analyticalPayload.case_id).toBe('gravity');

    // 4 unique nodes:
    // (0,0,0) base C1
    // (5,0,0) base C2
    // (0,0,3.5) junction C1 & B1
    // (5,0,3.5) junction C2 & B1
    expect(analyticalPayload.nodes.length).toBe(4);
    expect(summary.nodeCount).toBe(4);
    expect(summary.memberCount).toBe(3);

    // Verify beam B1 connects directly to C1#end and C2#end nodes
    const mB1 = analyticalPayload.members.find((m) => m.id === 'B1');
    const mC1 = analyticalPayload.members.find((m) => m.id === 'C1');
    const mC2 = analyticalPayload.members.find((m) => m.id === 'C2');

    expect(mB1.i).toBe(mC1.j);
    expect(mB1.j).toBe(mC2.j);

    // Base supports: bottom nodes (0,0,0) and (5,0,0) must have 6-DOF fixed supports
    expect(analyticalPayload.supports.length).toBe(2);
    for (const sup of analyticalPayload.supports) {
      expect(sup.ux).toBe(true);
      expect(sup.uy).toBe(true);
      expect(sup.uz).toBe(true);
      expect(sup.rx).toBe(true);
      expect(sup.ry).toBe(true);
      expect(sup.rz).toBe(true);
    }
  });

  test('assigns correct orientation vecxz for beams and columns', () => {
    const elements = [
      makeColumn('C1', 0, 0),
      makeBeam('B1', 0, 0, 5, 0),
    ];

    const { analyticalPayload } = builderToAnalysis3D({ elements });
    const col = analyticalPayload.members.find((m) => m.id === 'C1');
    const beam = analyticalPayload.members.find((m) => m.id === 'B1');

    // Column has local x along +Z, vecxz along +Y
    expect(col.vecxz).toEqual([0.0, 1.0, 0.0]);

    // Beam has local x in XY plane, vecxz along +Z
    expect(beam.vecxz).toEqual([0.0, 0.0, 1.0]);
  });

  test('performs load takedown from beam self-weight and floor slabs', () => {
    const elements = [
      makeColumn('C1', 0, 0),
      makeColumn('C2', 5, 0),
      makeBeam('B1', 0, 0, 5, 0),
      makeSlab('S1', 0, 0, 5, 4, { load: 5.0 }), // 5x4 m slab under 5 kN/m^2
    ];

    const { analyticalPayload } = builderToAnalysis3D({ elements });

    expect(analyticalPayload.loads.length).toBeGreaterThan(0);
    // All gravity loads must be downward (fz < 0)
    for (const load of analyticalPayload.loads) {
      expect(load.fz).toBeLessThan(0);
    }
  });
});

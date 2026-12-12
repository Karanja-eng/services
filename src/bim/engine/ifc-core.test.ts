import { describe, expect, it } from 'vitest';
import type { BIMElement, BIMModel, MeshGeo } from './bim-contract';
import { createIfcWriter, exportIfc } from './ifc-core';
import { ifcGuid } from './ifc-guid';

const b = { discipline: 'architectural' as const, storeyId: 's1', layer: '0', material: 'concrete', ifcClass: '', props: {}, confidence: 1 };
const els: BIMElement[] = [
  { ...b, id: 'w1', kind: 'wall', name: "Wall 'A'", path: [{ x: 0, y: 0 }, { x: 5, y: 0 }], closed: false, thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'external', finishes: [] },
  { ...b, id: 'c1', kind: 'column', name: 'C1', position: { x: 1, y: 1 }, shape: 'rect', width: 0.3, depth: 0.3, webThickness: 0, flangeThickness: 0, height: 3, baseOffset: 0, rotation: 0 },
  { ...b, id: 'b1', kind: 'beam', name: 'B1', start: { x: 0, y: 0 }, end: { x: 4, y: 3 }, profile: 'rect', width: 0.2, depth: 0.4, flangeWidth: 0, flangeThickness: 0, webThickness: 0, topZ: 3 },
  { ...b, id: 'sl1', kind: 'slab', name: 'S1', boundary: [{ x: 0, y: 0 }, { x: 0, y: 4 }, { x: 5, y: 4 }, { x: 5, y: 0 }], holes: [[{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }]], thickness: 0.2, topZ: 3, spanDirection: 0, slabType: 'floor' },
];
const model: BIMModel = {
  schema: 'fundi.bim.v1', id: 'm1', storeys: [{ id: 's1', name: 'Ground', index: 0, elevation: 0, height: 3 }], elements: els, grids: [], sourceFiles: [], materials: {}, unresolved: [],
  meta: { name: "Café d'Or", location: 'Nairobi', client: '', ncaProjectNumber: '', date: '2026-01-01', author: 'Ann', revision: 'A', description: 'Test', custom: {} },
};
const count = (t: string, n: string): number => (t.match(new RegExp(`=${n}\\(`, 'g')) ?? []).length;
const tet: MeshGeo = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), normals: new Float32Array(12), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) };

describe('ifc-core', () => {
  const t4 = exportIfc(model, {}), t2 = exportIfc(model, { schema: 'IFC2X3' });
  it('has STEP markers and deterministic output', () => {
    expect(t4.startsWith('ISO-10303-21;')).toBe(true);
    expect(t4.trim().endsWith('END-ISO-10303-21;')).toBe(true);
    expect(exportIfc(model, {})).toBe(t4);
  });
  it('every #ref exists and ids increase', () => {
    for (const t of [t4, t2]) {
      const defs = [...t.matchAll(/^#(\d+)=/gm)].map(m => +m[1]);
      expect(defs.every((d, i) => d === i + 1)).toBe(true);
      const body = t.split('\n').filter(l => l.startsWith('#')).map(l => l.slice(l.indexOf('=') + 1).replace(/'[^']*'/g, ''));
      for (const l of body) for (const m of l.matchAll(/#(\d+)/g)) expect(+m[1]).toBeLessThanOrEqual(defs.length);
    }
  });
  it('guids are 22 chars and deterministic', () => {
    expect(ifcGuid('abc')).toMatch(/^[0-9A-Za-z_$]{22}$/);
    expect(ifcGuid('abc')).toBe(ifcGuid('abc'));
    expect(ifcGuid('abc')).not.toBe(ifcGuid('abd'));
    expect(createIfcWriter({ schema: 'IFC4', project: model.meta }).guid('x')).toBe(ifcGuid('x'));
  });
  it('escapes apostrophes, backslashes and non-ASCII', () => {
    expect(t4).toContain("'Caf\\X2\\00E9\\X0\\ d''Or'");
    const w = createIfcWriter({ schema: 'IFC4', project: model.meta });
    w.add('IfcLabelTest', 'a\\b');
    expect(w.serialize()).toContain("'a\\\\b'");
  });
  it('writes expected entity counts and containment', () => {
    expect(count(t4, 'IFCWALL')).toBe(1);
    expect(count(t2, 'IFCWALLSTANDARDCASE')).toBe(1);
    for (const t of [t4, t2]) {
      for (const n of ['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCBUILDINGSTOREY', 'IFCBUILDING', 'IFCSITE', 'IFCPROJECT']) expect(count(t, n)).toBe(1);
      expect(count(t, 'IFCRELCONTAINEDINSPATIALSTRUCTURE')).toBe(1);
      expect(t).toMatch(/IFCRELCONTAINEDINSPATIALSTRUCTURE\([^;]*,\(#\d+,#\d+,#\d+,#\d+\),#\d+\);/);
      expect(count(t, 'IFCRELAGGREGATES')).toBe(3);
      expect(count(t, 'IFCARBITRARYPROFILEDEFWITHVOIDS')).toBe(1);
    }
  });
  it('owner history only in IFC2X3', () => {
    expect(count(t2, 'IFCOWNERHISTORY')).toBe(1);
    expect(t4).not.toContain('IFCOWNERHISTORY');
    expect(t2).toContain("FILE_SCHEMA(('IFC2X3'))");
  });
  it('reals always contain a decimal point', () => {
    for (const l of t4.split('\n').filter(x => /^#\d+=(IFCCARTESIANPOINT|IFCDIRECTION|IFCEXTRUDEDAREASOLID|IFCRECTANGLEPROFILEDEF)\(/.test(x))) {
      const nums = l.replace(/#\d+/g, '').match(/-?\d[\w.-]*/g) ?? [];
      for (const n of nums) expect(n).toContain('.');
    }
    expect(t4).not.toMatch(/NaN|Infinity/);
  });
  it('tessellates per schema and uses custom writers and post', () => {
    const fur = { ...b, id: 'f1', kind: 'furniture', name: 'F', position: { x: 0, y: 0 }, z: 0, rotation: 0, mirrored: false, familyId: 'furn.desk', width: 1, depth: 1, height: 1 } as BIMElement;
    const m2 = { ...model, elements: [fur] };
    expect(count(exportIfc(m2, { meshOf: () => tet }), 'IFCTRIANGULATEDFACESET')).toBe(1);
    const x2 = exportIfc(m2, { schema: 'IFC2X3', meshOf: () => tet });
    expect(count(x2, 'IFCFACETEDBREP')).toBe(1);
    expect(count(x2, 'IFCFACE')).toBe(4);
    let seen = 0;
    const x = exportIfc(m2, { writers: { furniture: (_e, env) => env.w.add('IfcFurnishingElement', 'custom') }, post: env => { seen = env.refs.size; } });
    expect(x).toContain("'custom'");
    expect(seen).toBe(1);
  });
});

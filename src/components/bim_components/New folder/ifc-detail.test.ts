import { describe, expect, it } from 'vitest';
import type { BaseElement, BIMElement, BIMModel, DoorElement, StairElement, WallElement, WindowElement } from './bim-contract';
import type { IfcEnv, IfcRef, IfcVal, IfcWriter } from './ifc-core';
import { ifcDetailWriters, ifcPostProcess, validateIfc } from './ifc-detail';

type Rec = [string, IfcVal[]];
const fmt = (v: IfcVal): string => v === null ? '$' : typeof v === 'string' ? `'${v}'` : typeof v === 'number' ? (Number.isInteger(v) ? `${v}.` : String(v)) : typeof v === 'boolean' ? (v ? '.T.' : '.F.') : Array.isArray(v) ? `(${v.map(fmt).join(',')})` : 'ref' in v ? `#${v.ref}` : 'enumName' in v ? `.${v.enumName}.` : v.raw;
const En = (s: string): IfcVal => ({ enumName: s });

function mk(schema: 'IFC4' | 'IFC2X3') {
  const recs: Rec[] = [];
  let n = 0, g = 0;
  const add = (t: string, ...a: IfcVal[]): IfcRef => { recs.push([t, a]); return { ref: ++n }; };
  const guid = (): string => String(++g).padStart(22, '0');
  const oh = schema === 'IFC2X3' ? add('IfcOwnerHistory', null) : null;
  const ctx = add('IfcGeometricRepresentationContext', null, 'Model', 3);
  const pt = (p: number[]): IfcRef => add('IfcCartesianPoint', p);
  const w: IfcWriter = {
    schema, ownerHistory: oh, context3D: ctx, contextPlan: ctx, add, rel: add, guid,
    placement: (o, rz, rt) => add('IfcLocalPlacement', rt ?? null, add('IfcAxis2Placement3D', pt([o.x, o.y, o.z]), null, null)),
    rectProfile: (a, b) => add('IfcRectangleProfileDef', En('AREA'), null, null, a, b), circleProfile: r => add('IfcCircleProfileDef', En('AREA'), null, null, r),
    polygonProfile: pg => add('IfcArbitraryClosedProfileDef', En('AREA'), null, add('IfcPolyline', pg.outer.map(p => pt([p.x, p.y])))),
    extrude: (pr, d, pl) => add('IfcExtrudedAreaSolid', pr, pl ?? null, add('IfcDirection', [0, 0, 1]), d),
    bodyRep: it => add('IfcShapeRepresentation', ctx, 'Body', 'SweptSolid', it), axisRep: p => add('IfcShapeRepresentation', ctx, 'Axis', 'Curve2D', [add('IfcPolyline', p.map(q => pt([q.x, q.y])))]),
    productShape: r => add('IfcProductDefinitionShape', null, null, r),
    tessellated: () => add(schema === 'IFC4' ? 'IfcTriangulatedFaceSet' : 'IfcFacetedBrep', null),
    serialize: () => `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('t'),'2;1');\nFILE_NAME('t','',(''),(''),'','','');\nFILE_SCHEMA(('${schema}'));\nENDSEC;\nDATA;\n${recs.map((r, i) => `#${i + 1}=${r[0].toUpperCase()}(${r[1].map(fmt).join(',')});`).join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`,
  };
  return { w, recs };
}

const B = (id: string, kind: BaseElement['kind']): BaseElement => ({ id, kind, name: id, discipline: 'architectural', storeyId: 's1', layer: 'A-WALL', material: 'concrete', ifcClass: '', props: {}, confidence: 1 });
const wall: WallElement = { ...B('w1', 'wall'), kind: 'wall', path: [{ x: 0, y: 0 }, { x: 6, y: 0 }], closed: false, thickness: 0.23, height: 3, baseOffset: 0, justification: 'center', function: 'load_bearing', props: { IsExternal: true }, finishes: [{ side: 'left', material: 'plaster', thickness: 0.015 }, { side: 'right', material: 'plaster', thickness: 0.015 }] };
const op = { hostWallId: 'w1', rotation: 0, sillHeight: 0, frameWidth: 0.05, frameDepth: 0.1, swingSide: 1 as const, hinge: 'left' as const };
const door: DoorElement = { ...B('d1', 'door'), ...op, kind: 'door', distance: 2, position: { x: 2, y: 0 }, width: 0.9, height: 2.1, familyId: 'door.single', operation: 'single' };
const win: WindowElement = { ...B('x1', 'window'), ...op, kind: 'window', distance: 4, position: { x: 4, y: 0 }, width: 1.2, height: 1.2, sillHeight: 0.9, familyId: 'window.sliding', operation: 'sliding', panes: 2 };
const stair: StairElement = { ...B('st1', 'stair'), kind: 'stair', origin: { x: 1, y: 1 }, direction: 0, width: 1, shape: 'L', turn: 'left', risers: 16, flightSplit: 8, riserHeight: 0.175, treadDepth: 0.27, landingDepth: 1, waist: 0.15, handrail: true, baseZ: 0 };
const meta = { name: 'P', location: '', client: '', ncaProjectNumber: '', date: '', author: '', revision: '', description: '', custom: {} };

function run(schema: 'IFC4' | 'IFC2X3') {
  const { w, recs } = mk(schema), els: BIMElement[] = [wall, door, win, stair];
  const model: BIMModel = { schema: 'fundi.bim.v1', id: 'm', meta, storeys: [{ id: 's1', name: 'GF', index: 0, elevation: 0, height: 3 }], elements: els, grids: [], sourceFiles: [], materials: {}, unresolved: [] };
  const o = w.ownerHistory, G = (): string => w.guid('x');
  const proj = w.add('IfcProject', G(), o, 'P', null, null, null, null, [w.context3D], null), site = w.add('IfcSite', G(), o, 'S', null, null, null, null, En('ELEMENT'));
  const bld = w.add('IfcBuilding', G(), o, 'B', null, null, null, null, En('ELEMENT')), sto = w.add('IfcBuildingStorey', G(), o, 'GF', null, null, null, null, En('ELEMENT'), 0);
  for (const [a, b] of [[proj, site], [site, bld], [bld, sto]]) w.add('IfcRelAggregates', G(), o, null, null, a, [b]);
  const spl = w.placement({ x: 0, y: 0, z: 0 }, 0, null);
  const env: IfcEnv = { w, model, refs: new Map(), placements: new Map(), storeyRefs: new Map([['s1', sto]]), storeyPlacements: new Map([['s1', spl]]), meshOf: () => null };
  env.refs.set('w1', w.add('IfcWallStandardCase', G(), o, 'w1', null, null, w.placement({ x: 0, y: 0, z: 0 }, 0, spl), null, 'w1'));
  for (const e of els) ifcDetailWriters[e.kind]?.(e, env);
  ifcPostProcess(env);
  return { text: w.serialize(), recs, res: validateIfc(w.serialize()) };
}
const raw = (v: IfcVal | undefined): string => (v && typeof v === 'object' && 'raw' in v ? v.raw : '');

describe.each(['IFC4', 'IFC2X3'] as const)('P32 %s', schema => {
  const { text, recs, res } = run(schema);
  it('validates and creates openings, voids and fills', () => {
    expect(res.errors).toEqual([]);
    expect([res.counts.IFCOPENINGELEMENT, res.counts.IFCRELVOIDSELEMENT, res.counts.IFCRELFILLSELEMENT, res.counts.IFCDOOR, res.counts.IFCWINDOW]).toEqual([2, 2, 2, 1, 1]);
  });
  it('layer thicknesses sum to wall thickness', () => {
    const t = recs.filter(r => r[0] === 'IfcMaterialLayer').reduce((a, r) => a + Number(raw(r[1][1])), 0);
    expect(t).toBeCloseTo(0.23, 4);
  });
  it('psets carry LoadBearing and IsExternal from the element', () => {
    const v = (n: string): string[] => recs.filter(r => r[0] === 'IfcPropertySingleValue' && r[1][0] === n).map(r => raw(r[1][2]));
    expect(v('LoadBearing')[0]).toBe('IFCBOOLEAN(.T.)');
    expect(v('IsExternal')[0]).toBe('IFCBOOLEAN(.T.)');
    expect(recs.some(r => r[0] === 'IfcElementQuantity' && r[1][2] === (schema === 'IFC4' ? 'Qto_WallBaseQuantities' : 'BaseQuantities'))).toBe(true);
    expect(text).toContain("IFCLABEL('A-WALL')");
  });
  it('stair has flights, risers, treads and a landing', () => {
    const fl = recs.filter(r => r[0] === 'IfcStairFlight');
    expect(fl.map(r => [raw(r[1][8]), raw(r[1][9])])).toEqual([['8', '7'], ['8', '7']]);
    expect(recs.filter(r => r[0] === 'IfcSlab' && JSON.stringify(r[1]).includes('LANDING')).length).toBe(1);
    expect(res.counts.IFCSTAIR).toBe(1);
  });
  it('validateIfc catches missing refs, bad parens and passes valid input', () => {
    expect(validateIfc(text).ok).toBe(true);
    expect(validateIfc(text.replace('DATA;', 'DATA;\n#99998=IFCWALL($,#99999,$);')).errors.join()).toMatch(/undefined #99999/);
    expect(validateIfc(text.replace('IFCDOOR(', 'IFCDOOR((')).errors.join()).toMatch(/unbalanced/);
    expect(validateIfc("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=IFCX('abc);\nENDSEC;").ok).toBe(false);
  });
});

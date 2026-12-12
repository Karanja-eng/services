import type {
  BIMElement,
  BeamElement,
  ColumnElement,
  PropValue,
  ProxyElement,
  RoofElement,
  SlabElement,
  StairElement,
  Vec2,
  WallElement,
} from '../engine/bim-contract';
import { newId } from '../engine/bim-store';
import { registerAssembly, type AssemblyBuildContext } from './AssemblyRegistry';

const num = (p: Record<string, PropValue>, k: string, d: number): number =>
  typeof p[k] === 'number' && Number.isFinite(p[k] as number) ? (p[k] as number) : d;
const str = (p: Record<string, PropValue>, k: string, d: string): string =>
  typeof p[k] === 'string' ? (p[k] as string) : d;

const rotPt = (pt: Vec2, origin: Vec2, rot: number): Vec2 => {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return { x: origin.x + pt.x * c - pt.y * s, y: origin.y + pt.x * s + pt.y * c };
};

const rectPts = (w: number, d: number, origin: Vec2, rot: number): Vec2[] =>
  [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: d },
    { x: 0, y: d },
  ].map((p) => rotPt(p, origin, rot));

const baseProps = (ctx: AssemblyBuildContext, discipline: BIMElement['discipline'], layer: string, material: string) => ({
  name: '',
  discipline,
  storeyId: ctx.storeyId,
  layer,
  material,
  ifcClass: '',
  props: {},
  confidence: 1,
});

function makeBoxTankWalls(
  prefix: string,
  w: number,
  l: number,
  h: number,
  t: number,
  baseOffset: number,
  ctx: AssemblyBuildContext,
): WallElement[] {
  const pts = rectPts(w, l, ctx.origin, ctx.rotation);
  return pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length]!;
    return {
      ...baseProps(ctx, 'structural', 'S-WALL', 'concrete'),
      id: newId('wall'),
      kind: 'wall',
      name: `${prefix} Wall ${i + 1}`,
      path: [a, b],
      closed: false,
      thickness: t,
      height: h,
      baseOffset,
      justification: 'center',
      function: 'retaining',
      finishes: [],
      props: { assemblyKey: `${prefix}_wall_${i}` },
    };
  });
}

export function registerCoreAssemblies(): void {
  // 1. Slab Designer
  registerAssembly({
    id: 'slab_designer',
    label: 'Slab Designer',
    tool: '/drawing/slabs',
    discipline: 'structural',
    paramSchema: [],
    defaults: () => ({ width: 5, length: 4, thickness: 0.15, elevation: 3.0 }),
    drawingTargets: ['slab_plan_v3'],
    build(params, ctx) {
      const w = num(params, 'width', 5);
      const l = num(params, 'length', 4);
      const t = num(params, 'thickness', 0.15);
      const elev = num(params, 'elevation', 3.0);
      const slab: SlabElement = {
        ...baseProps(ctx, 'structural', 'S-SLAB', 'concrete'),
        id: newId('slab'),
        kind: 'slab',
        name: 'RC Slab',
        boundary: rectPts(w, l, ctx.origin, ctx.rotation),
        holes: [],
        thickness: t,
        elevation: elev,
        topZ: elev,
        structural: true,
        slabType: 'floor',
        props: { assemblyKey: 'slab_main' },
      };
      return { elements: [slab] };
    },
  });

  // 2. Columns & Beams Frame
  registerAssembly({
    id: 'columns_beams',
    label: 'Columns & Beams Bay',
    tool: '/drawing/columns_beams',
    discipline: 'structural',
    paramSchema: [],
    defaults: () => ({ spanX: 5, spanY: 4, height: 3.0, colSize: 0.3, beamW: 0.25, beamD: 0.45 }),
    drawingTargets: ['beam_detail', 'column_detail'],
    build(params, ctx) {
      const sx = num(params, 'spanX', 5);
      const sy = num(params, 'spanY', 4);
      const h = num(params, 'height', 3.0);
      const cs = num(params, 'colSize', 0.3);
      const bw = num(params, 'beamW', 0.25);
      const bd = num(params, 'beamD', 0.45);
      const corners = rectPts(sx, sy, ctx.origin, ctx.rotation);
      const cols: ColumnElement[] = corners.map((pt, i) => ({
        ...baseProps(ctx, 'structural', 'S-COLS', 'concrete'),
        id: newId('col'),
        kind: 'column',
        name: `C${i + 1}`,
        position: pt,
        rotation: ctx.rotation,
        shape: 'rect',
        width: cs,
        depth: cs,
        height: h,
        baseOffset: 0,
        structural: true,
        flangeThickness: 0.01,
        webThickness: 0.01,
        props: { assemblyKey: `col_${i}` },
      }));
      const beams: BeamElement[] = corners.map((a, i) => ({
        ...baseProps(ctx, 'structural', 'S-BEAM', 'concrete'),
        id: newId('beam'),
        kind: 'beam',
        name: `B${i + 1}`,
        start: a,
        end: corners[(i + 1) % corners.length]!,
        width: bw,
        depth: bd,
        elevation: h,
        topZ: h,
        structural: true,
        profile: 'rect',
        flangeWidth: bw,
        flangeThickness: 0.01,
        webThickness: 0.01,
        props: { assemblyKey: `beam_${i}` },
      }));
      return { elements: [...cols, ...beams] };
    },
  });

  // 3. Roof Structure / Roof Works
  registerAssembly({
    id: 'roof_structure',
    label: 'Roof Structure',
    tool: '/drawing/roof_structure',
    discipline: 'architectural',
    paramSchema: [],
    defaults: () => ({ width: 6, length: 5, pitchDeg: 25, overhang: 0.6, elevation: 3.0, roofType: 'gable' }),
    drawingTargets: ['roof_truss'],
    build(params, ctx) {
      const w = num(params, 'width', 6);
      const l = num(params, 'length', 5);
      const pitch = num(params, 'pitchDeg', 25);
      const overhang = num(params, 'overhang', 0.6);
      const elev = num(params, 'elevation', 3.0);
      const roofType = str(params, 'roofType', 'gable') as RoofElement['roofType'];
      const roof: RoofElement = {
        ...baseProps(ctx, 'architectural', 'A-ROOF', 'roofing_sheet'),
        id: newId('roof'),
        kind: 'roof',
        name: 'Roof Assembly',
        boundary: rectPts(w, l, ctx.origin, ctx.rotation),
        holes: [],
        roofType,
        pitchDeg: pitch,
        overhang,
        thickness: 0.15,
        elevation: elev,
        baseZ: elev,
        ridgeAngle: ctx.rotation,
        props: { assemblyKey: 'roof_main' },
      };
      return { elements: [roof] };
    },
  });

  // 4. Staircase
  registerAssembly({
    id: 'staircase',
    label: 'Staircase',
    tool: '/quantity/manual/staircase_takeoff',
    discipline: 'architectural',
    paramSchema: [],
    defaults: () => ({ width: 1.1, risers: 16, riserHeight: 0.175, treadDepth: 0.25, waist: 0.15 }),
    drawingTargets: ['stair_detail'],
    build(params, ctx) {
      const w = num(params, 'width', 1.1);
      const risers = Math.round(num(params, 'risers', 16));
      const rh = num(params, 'riserHeight', 0.175);
      const td = num(params, 'treadDepth', 0.25);
      const waist = num(params, 'waist', 0.15);
      const stair: StairElement = {
        ...baseProps(ctx, 'architectural', 'A-STRS', 'concrete'),
        id: newId('stair'),
        kind: 'stair',
        name: 'RC Staircase',
        position: ctx.origin,
        origin: ctx.origin,
        rotation: ctx.rotation,
        direction: ctx.rotation,
        width: w,
        length: risers * td,
        risers,
        riserHeight: rh,
        treadDepth: td,
        height: risers * rh,
        baseOffset: 0,
        baseZ: 0,
        stairType: 'straight',
        shape: 'straight',
        flightSplit: Math.floor(risers / 2),
        landingDepth: 1.0,
        turn: 1,
        waist,
        handrail: true,
        familyId: 'stair.straight',
        props: { assemblyKey: 'stair_main' },
      };
      return { elements: [stair] };
    },
  });

  // 5. Septic Tank (decomposes to walls + base/cover slabs + excavation rule + Cad_Generator target)
  registerAssembly({
    id: 'septic_tank',
    label: 'Septic Tank',
    tool: '/quantity/manual/septic-taking-off',
    discipline: 'mep',
    paramSchema: [],
    defaults: () => ({ length: 3.0, width: 1.5, depth: 2.0, wallThickness: 0.2 }),
    drawingTargets: ['septic_tank'],
    quantityRules: [
      {
        id: 'septic.excavation',
        match: (el) => el.kind === 'slab' && el.props?.assemblyKey === 'septic_base',
        bill: 'C',
        item: 'Septic tank pit excavation',
        measure: 'm3',
        compute: (el) => {
          const s = el as SlabElement;
          const l = num(s.props, 'tankLength', 3.0);
          const w = num(s.props, 'tankWidth', 1.5);
          const d = num(s.props, 'tankDepth', 2.0);
          return (l + 0.6) * (w + 0.6) * (d + 0.3);
        },
        describe: () => 'Excavate pit for septic tank not exceeding 3.0m deep',
        rateKey: 'excavate_foundation_trench',
      },
    ],
    build(params, ctx) {
      const l = num(params, 'length', 3.0);
      const w = num(params, 'width', 1.5);
      const d = num(params, 'depth', 2.0);
      const t = num(params, 'wallThickness', 0.2);
      const walls = makeBoxTankWalls('septic', l, w, d, t, -d, ctx);
      const baseSlab: SlabElement = {
        ...baseProps(ctx, 'structural', 'S-SLAB', 'concrete'),
        id: newId('slab'),
        kind: 'slab',
        name: 'Septic Base Slab',
        boundary: rectPts(l + 0.2, w + 0.2, ctx.origin, ctx.rotation),
        holes: [],
        thickness: 0.2,
        elevation: -d,
        topZ: -d,
        structural: true,
        slabType: 'foundation',
        props: { assemblyKey: 'septic_base', tankLength: l, tankWidth: w, tankDepth: d },
      };
      const coverSlab: SlabElement = {
        ...baseSlab,
        id: newId('slab'),
        name: 'Septic Cover Slab',
        thickness: 0.15,
        elevation: 0,
        topZ: 0,
        slabType: 'roof',
        props: { assemblyKey: 'septic_cover' },
      };
      return { elements: [...walls, baseSlab, coverSlab] };
    },
  });

  // 6. Underground Tank, Basement, Swimming Pool
  for (const spec of [
    { id: 'underground_tank', label: 'Underground Water Tank', tool: '/quantity/manual/Underground_tank', target: 'water_tank' },
    { id: 'basement', label: 'Basement', tool: '/quantity/manual/basement-taking-off', target: 'basement_plan' },
    { id: 'swimming_pool', label: 'Swimming Pool', tool: '/quantity/manual/swimming-pool-taking-off', target: 'swimming_pool' },
  ]) {
    registerAssembly({
      id: spec.id,
      label: spec.label,
      tool: spec.tool,
      discipline: 'structural',
      paramSchema: [],
      defaults: () => ({ length: 4.0, width: 3.0, depth: 2.5, wallThickness: 0.2 }),
      drawingTargets: [spec.target],
      build(params, ctx) {
        const l = num(params, 'length', 4.0);
        const w = num(params, 'width', 3.0);
        const d = num(params, 'depth', 2.5);
        const t = num(params, 'wallThickness', 0.2);
        const walls = makeBoxTankWalls(spec.id, l, w, d, t, -d, ctx);
        const base: SlabElement = {
          ...baseProps(ctx, 'structural', 'S-SLAB', 'concrete'),
          id: newId('slab'),
          kind: 'slab',
          name: `${spec.label} Base`,
          boundary: rectPts(l, w, ctx.origin, ctx.rotation),
          holes: [],
          thickness: 0.2,
          elevation: -d,
          topZ: -d,
          structural: true,
          slabType: 'foundation',
          props: { assemblyKey: `${spec.id}_base` },
        };
        return { elements: [...walls, base] };
      },
    });
  }

  // 7. External Works / Drainage Manhole / Road & Site
  registerAssembly({
    id: 'road_site',
    label: 'Road & Site Pavement',
    tool: '/drawing/roads',
    discipline: 'site',
    paramSchema: [],
    defaults: () => ({ length: 20, width: 6, thickness: 0.25 }),
    drawingTargets: ['road_cross_section'],
    build(params, ctx) {
      const l = num(params, 'length', 20);
      const w = num(params, 'width', 6);
      const t = num(params, 'thickness', 0.25);
      const px: ProxyElement = {
        ...baseProps(ctx, 'site', 'C-ROAD', 'concrete'),
        id: newId('proxy'),
        kind: 'proxy',
        name: 'Road Pavement',
        assemblyId: 'road_site',
        params: { length: l, width: w, thickness: t },
        footprint: rectPts(l, w, ctx.origin, ctx.rotation),
        baseZ: 0,
        height: t,
        props: { assemblyKey: 'road_pavement' },
      };
      return { elements: [px] };
    },
  });

  registerAssembly({
    id: 'drainage_manhole',
    label: 'Drainage Manhole',
    tool: '/quantity/manual/drainage-taking-off',
    discipline: 'mep',
    paramSchema: [],
    defaults: () => ({ width: 0.9, length: 0.6, depth: 1.2 }),
    drawingTargets: ['manhole_detail'],
    build(params, ctx) {
      const w = num(params, 'width', 0.9);
      const l = num(params, 'length', 0.6);
      const d = num(params, 'depth', 1.2);
      const px: ProxyElement = {
        ...baseProps(ctx, 'mep', 'C-DRAIN', 'concrete'),
        id: newId('proxy'),
        kind: 'proxy',
        name: 'Inspection Chamber',
        assemblyId: 'drainage_manhole',
        params: { width: w, length: l, depth: d },
        footprint: rectPts(w, l, ctx.origin, ctx.rotation),
        baseZ: -d,
        height: d,
        props: { assemblyKey: 'manhole_chamber' },
      };
      return { elements: [px] };
    },
  });
}

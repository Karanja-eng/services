import type { FamilyId, MaterialId, Mat4, MeshGeo, PropValue, Vec2, Vec3, Polygon } from './bim-contract';
import { meshBox, meshCylinder, meshExtrude, meshSweep, meshRevolve, meshTransform, meshBounds } from './geom-mesh';
export interface FamilyBuildParams { width: number; depth: number; height: number; operation?: string; hinge?: 'left' | 'right'; swingSide?: 1 | -1; panes?: number; wallThickness?: number; shape?: 'straight' | 'L' | 'U'; turn?: 'left' | 'right'; risers?: number; riserHeight?: number; treadDepth?: number; flightSplit?: number; landingDepth?: number; waist?: number; handrail?: boolean; props: Record<string, PropValue> }
export interface FamilyPart { part: string; materialId: MaterialId; geo: MeshGeo }
export interface FamilyDef { id: FamilyId; category: string; name: string; defaults: { width: number; depth: number; height: number }; build(p: FamilyBuildParams): FamilyPart[] }
type Parts = FamilyPart[];
type Sec = [number, number][];
const LT = 0.04, PI = Math.PI;
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const cl = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const X = v(1, 0, 0), Y = v(0, 1, 0), Z = v(0, 0, 1);
const M = (a: Vec3, b: Vec3, c: Vec3, t: Vec3): Mat4 => [a.x, a.y, a.z, 0, b.x, b.y, b.z, 0, c.x, c.y, c.z, 0, t.x, t.y, t.z, 1];
const P = (part: string, materialId: MaterialId, geo: MeshGeo): FamilyPart => ({ part, materialId, geo });
const B = (part: string, mat: MaterialId, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): FamilyPart =>
  P(part, mat, meshBox(v(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)), v(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1))));
const C = (part: string, mat: MaterialId, a: Vec3, b: Vec3, r: number, n = 12): FamilyPart => P(part, mat, meshCylinder(a, b, r, n, true));
const xf = (ps: Parts, m: Mat4): Parts => ps.map(p => ({ ...p, geo: meshTransform(p.geo, m) }));
const move = (ps: Parts, x: number, y: number, z: number): Parts => xf(ps, M(X, Y, Z, v(x, y, z)));
const yaw = (ps: Parts, a: number, px = 0, py = 0, tx = px, ty = py): Parts => {
  const c = Math.cos(a), s = Math.sin(a);
  return xf(ps, M(v(c, s, 0), v(-s, c, 0), Z, v(tx - c * px + s * py, ty - s * px - c * py, 0)));
};
const pitch = (ps: Parts, a: number, py: number, pz: number): Parts => {
  const c = Math.cos(a), s = Math.sin(a);
  return xf(ps, M(X, v(0, c, s), v(0, -s, c), v(0, py - c * py + s * pz, pz - s * py - c * pz)));
};
export function mirrorGeo(g: MeshGeo, axis: 0 | 1): MeshGeo {
  const positions = g.positions.slice(), normals = g.normals.slice(), indices = g.indices.slice();
  for (let i = axis; i < positions.length; i += 3) { positions[i] = -positions[i]!; normals[i] = -normals[i]!; }
  for (let i = 0; i + 2 < indices.length; i += 3) { indices[i + 1] = g.indices[i + 2]!; indices[i + 2] = g.indices[i + 1]!; }
  return { positions, normals, indices, ...(g.uvs ? { uvs: g.uvs.slice() } : {}) };
}
const mir = (ps: Parts, axis: 0 | 1): Parts => ps.map(p => ({ ...p, geo: mirrorGeo(p.geo, axis) }));
const area2 = (p: Vec2[]): number => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a.x * b.y - b.x * a.y; }, 0);
function sweeper(): (sec: Sec, len: number) => MeshGeo {
  const b = meshBounds(meshSweep([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 3 }, { x: 0, y: 3 }], [v(0, 0, 0), v(1, 0, 0)], true, false));
  const swap = b.max.y - b.min.y > 2, sy = b.max.y + b.min.y >= 0 ? 1 : -1, sz = b.max.z + b.min.z >= 0 ? 1 : -1;
  return (sec, len) => {
    const pr = sec.map(([y, z]) => (swap ? { x: z * sz, y: y * sy } : { x: y * sy, y: z * sz }));
    if (area2(pr) < 0) pr.reverse();
    return meshSweep(pr, [v(0, 0, 0), v(len, 0, 0)], true, false);
  };
}
function frame(w: number, h: number, sec: Sec, bottom: boolean, mat: MaterialId): Parts {
  const s = sweeper(), side = s(sec, h), run = s(sec, w);
  const out = [
    P('frame', mat, meshTransform(run, M(v(-1, 0, 0), Y, v(0, 0, -1), v(w / 2, 0, h)))),
    P('frame', mat, meshTransform(side, M(v(0, 0, -1), Y, X, v(-w / 2, 0, h)))),
    P('frame', mat, meshTransform(side, M(Z, Y, v(-1, 0, 0), v(w / 2, 0, 0)))),
  ];
  if (bottom) out.push(P('frame', mat, meshTransform(run, M(X, Y, Z, v(-w / 2, 0, 0)))));
  return out;
}
const fwOf = (p: FamilyBuildParams, d: number): number => cl(num(p.props.frameWidth, d), 0.02, Math.min(p.width, p.height) / 5);
const depthOf = (p: FamilyBuildParams): number => Math.max(num(p.wallThickness, p.depth), 0.06);
const openOf = (p: FamilyBuildParams): number => cl(num(p.props.openAngle, 0), 0, PI * 0.95);
const orient = (ps: Parts, p: FamilyBuildParams): Parts => {
  const a = p.hinge === 'right' ? mir(ps, 0) : ps;
  return p.swingSide === -1 ? mir(a, 1) : a;
};
const doorFrame = (p: FamilyBuildParams): Parts => {
  const d = depthOf(p), fw = fwOf(p, 0.05);
  return frame(p.width, p.height, [[-d / 2, 0], [d / 2, 0], [d / 2, fw], [d / 2 - LT, fw], [d / 2 - LT, fw + 0.012], [-d / 2, fw + 0.012]], false, 'timber');
};
function leaf(x0: number, x1: number, y0: number, top: number, p: FamilyBuildParams): Parts {
  const out: Parts = [], y1 = y0 + LT, z0 = 0.008, w = x1 - x0, s = Math.min(0.1, w / 4);
  if (p.props.glazed === true) out.push(
    B('leaf', 'timber', x0, x0 + s, y0, y1, z0, top), B('leaf', 'timber', x1 - s, x1, y0, y1, z0, top),
    B('leaf', 'timber', x0 + s, x1 - s, y0, y1, z0, z0 + 2 * s), B('leaf', 'timber', x0 + s, x1 - s, y0, y1, top - s, top),
    B('glass', 'glass', x0 + s, x1 - s, y0 + 0.016, y1 - 0.016, z0 + 2 * s, top - s));
  else {
    out.push(B('leaf', 'timber', x0, x1, y0, y1, z0, top));
    if (p.props.panelled === true) for (const [a, b] of [[x0 + s, x0 + w / 2 - s / 3], [x0 + w / 2 + s / 3, x1 - s]] as Sec)
      for (const [c, d] of [[0.2, top * 0.42], [top * 0.52, top - 0.14]] as Sec)
        out.push(B('panel', 'timber', a, b, y0 - 0.006, y0, c, d), B('panel', 'timber', a, b, y1, y1 + 0.006, c, d));
  }
  return out;
}
function lever(x: number, y0: number, dir: 1 | -1): Parts {
  const out: Parts = [], z = 1;
  for (const [f, s] of [[y0, -1], [y0 + LT, 1]] as Sec) out.push(
    C('handle', 'steel', v(x, f, z), v(x, f + s * 0.012, z), 0.026), C('handle', 'steel', v(x, f, z), v(x, f + s * 0.05, z), 0.009),
    C('handle', 'steel', v(x, f + s * 0.05, z), v(x + dir * 0.11, f + s * 0.05, z), 0.009));
  return out;
}
function swingLeaf(x0: number, x1: number, p: FamilyBuildParams): Parts {
  const d = depthOf(p), y0 = d / 2 - LT, top = p.height - fwOf(p, 0.05) - 0.003;
  const moved = yaw([...leaf(x0, x1, y0, top, p), ...lever(x1 - 0.07, y0, -1)], openOf(p), x0, d / 2);
  return [...moved, ...[0.2, top / 2, top - 0.2].map(z => C('hinge', 'steel', v(x0, d / 2, z - 0.05), v(x0, d / 2, z + 0.05), 0.008, 8))];
}
const door1 = (p: FamilyBuildParams): Parts => { const h = p.width / 2 - fwOf(p, 0.05); return orient([...doorFrame(p), ...swingLeaf(-h, h, p)], p); };
const door2 = (p: FamilyBuildParams): Parts => {
  const l = swingLeaf(-p.width / 2 + fwOf(p, 0.05), -0.0015, p);
  return orient([...doorFrame(p), ...l, ...mir(l, 0)], p);
};
const doorSlide = (p: FamilyBuildParams): Parts => {
  const fw = fwOf(p, 0.05), h = p.width / 2 - fw, top = p.height - fw - 0.04;
  return orient([...doorFrame(p), ...leaf(-h, 0.025, -0.045, top, p), ...leaf(-0.025, h, 0.005, top, p),
    ...lever(-h + 0.12, -0.045, -1), B('track', 'steel', -h, h, -0.05, 0.05, top, p.height - fw)], p);
};
const doorFold = (p: FamilyBuildParams): Parts => {
  const fw = fwOf(p, 0.05), n = 4, len = (p.width - 2 * fw) / n, top = p.height - fw - 0.04, a = Math.min(openOf(p), PI * 0.47);
  const out = [...doorFrame(p), B('track', 'steel', -p.width / 2 + fw, p.width / 2 - fw, -0.025, 0.025, top, p.height - fw)];
  let x = -p.width / 2 + fw, y = 0;
  for (let i = 0; i < n; i++) {
    const t = i % 2 ? -a : a;
    out.push(...yaw(leaf(0.001, len - 0.001, -LT / 2, top, p), t, 0, 0, x, y));
    x += len * Math.cos(t); y += len * Math.sin(t);
  }
  return orient(out, p);
};
const doorRevolve = (p: FamilyBuildParams): Parts => {
  const r = p.width / 2, h = p.height;
  const out = [P('drum', 'glass', meshCylinder(v(0, 0, 0), v(0, 0, h - 0.15), r, 32, false)),
    C('canopy', 'steel', v(0, 0, h - 0.15), v(0, 0, h), r, 32), C('post', 'steel', v(0, 0, 0), v(0, 0, h - 0.15), 0.04)];
  for (let i = 0; i < 4; i++) out.push(...yaw([B('wing', 'glass', 0.04, r - 0.03, -0.006, 0.006, 0.05, h - 0.17),
    B('wing_rail', 'steel', 0.04, r - 0.03, -0.02, 0.02, 0.01, 0.05)], PI / 4 + (i * PI) / 2 + openOf(p)));
  return orient(out, p);
};
const winFrame = (p: FamilyBuildParams): Parts => {
  const d = depthOf(p), fw = fwOf(p, 0.06);
  return frame(p.width, p.height, [[-d / 2, 0], [d / 2, 0], [d / 2, fw * 0.55], [0, fw * 0.55], [0, fw], [-d / 2, fw]], true, 'timber');
};
function sash(x0: number, x1: number, z0: number, z1: number, yc: number, bars: number): Parts {
  const s = Math.min(0.045, (x1 - x0) / 5, (z1 - z0) / 5), a = yc - 0.02, b = yc + 0.02;
  const out = [B('sash', 'timber', x0, x1, a, b, z0, z0 + s), B('sash', 'timber', x0, x1, a, b, z1 - s, z1),
    B('sash', 'timber', x0, x0 + s, a, b, z0 + s, z1 - s), B('sash', 'timber', x1 - s, x1, a, b, z0 + s, z1 - s),
    B('glass', 'glass', x0 + s, x1 - s, yc - 0.003, yc + 0.003, z0 + s, z1 - s)];
  for (let i = 1; i <= bars; i++) { const x = x0 + (i * (x1 - x0)) / (bars + 1); out.push(B('mullion', 'timber', x - 0.0125, x + 0.0125, yc - 0.012, yc + 0.012, z0 + s, z1 - s)); }
  return out;
}
const win = (kind: 'fixed' | 'casement' | 'sliding' | 'awning' | 'double_hung') => (p: FamilyBuildParams): Parts => {
  const fw = fwOf(p, 0.06), d = depthOf(p), h = p.width / 2 - fw, z0 = fw, z1 = p.height - fw, n = cl(Math.round(num(p.panes, 1)), 1, 8);
  const knob = (x: number, z: number, y: number): FamilyPart => B('handle', 'steel', x - 0.01, x + 0.01, y + 0.02, y + 0.045, z - 0.06, z + 0.06);
  const out = [...winFrame(p), B('sill', 'timber', -p.width / 2 - 0.05, p.width / 2 + 0.05, -d / 2, d / 2 + 0.05, -0.03, 0)];
  if (kind === 'fixed') out.push(...sash(-h, h, z0, z1, -0.02, n - 1));
  else if (kind === 'casement') {
    const w = (2 * h) / n;
    for (let i = 0; i < n; i++) { const a = -h + i * w; out.push(...yaw([...sash(a, a + w, z0, z1, 0.022, 0), knob(a + w - 0.025, (z0 + z1) / 2, 0.022)], openOf(p), a, 0.042)); }
  } else if (kind === 'sliding') out.push(...sash(-h, 0.025, z0, z1, -0.022, 0), ...sash(-0.025, h, z0, z1, 0.022, 0), knob(0, (z0 + z1) / 2, 0.022));
  else if (kind === 'awning') out.push(...pitch([...sash(-h, h, z0, z1, 0.022, n - 1), knob(0, z0 + 0.08, 0.022)], openOf(p), 0.042, z1));
  else { const m = (z0 + z1) / 2; out.push(...sash(-h, h, z0, m + 0.025, 0.022, n - 1), ...sash(-h, h, m - 0.025, z1, -0.022, n - 1), knob(0, m, 0.022)); }
  return orient(out, p);
};
function side(poly: Vec2[], x0: number, x1: number): MeshGeo {
  const outer = poly.filter((a, i) => { const b = poly[(i + 1) % poly.length]!; return Math.hypot(a.x - b.x, a.y - b.y) > 1e-6; });
  if (area2(outer) < 0) outer.reverse();
  return meshTransform(meshExtrude({ outer, holes: [] }, x0, x1), M(Y, Z, X, v(0, 0, 0)));
}
function rail(a: Vec2, b: Vec2, floor: (t: number) => number, top: (t: number) => number): Parts {
  const len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(len / 0.1 - 1e-9));
  const at = (t: number, z: number): Vec3 => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, z);
  const out = [C('handrail', 'timber', at(0, top(0)), at(1, top(1)), 0.025, 8)];
  for (let i = 0; i <= n; i++) {
    const t = i / n, end = i === 0 || i === n;
    out.push(C(end ? 'post' : 'baluster', end ? 'timber' : 'steel', at(t, floor(t)), at(t, top(t)), end ? 0.03 : 0.008, 6));
  }
  return out;
}
function stair(shape: 'straight' | 'L' | 'U') {
  return (p: FamilyBuildParams): Parts => {
    const w = p.width, n = cl(Math.round(num(p.risers, 16)), 2, 60), r = cl(num(p.riserHeight, 0.175), 0.05, 0.4), g = cl(num(p.treadDepth, 0.25), 0.1, 0.6);
    const waist = cl(num(p.waist, 0.15), 0, 0.6), mat = waist > 0 ? 'concrete' : 'timber', tt = Math.min(0.03, r / 2), hw = w / 2;
    const flight = (k: number, t: number, z0: number): Parts => {
      const out: Parts = [];
      for (let i = 0; i < k; i++) {
        const top = z0 + (i + 1) * r;
        out.push(B('riser', mat, -hw, hw, i * g, i * g + 0.015, z0 + i * r, top - tt));
        if (i < t) out.push(B('tread', mat, -hw, hw, i * g - 0.025, (i + 1) * g, top - tt, top));
      }
      if (t > 0 && waist > 0) {
        const drop = (waist * Math.hypot(r, g)) / g, poly: Vec2[] = [{ x: 0, y: z0 }];
        for (let i = 0; i < t; i++) { const z = z0 + (i + 1) * r - tt; poly.push({ x: i * g, y: z }, { x: (i + 1) * g, y: z }); }
        poly.push({ x: t * g, y: Math.max(z0, z0 + t * r - tt - drop) }, { x: Math.min(t * g, (g * (tt + drop)) / r), y: z0 });
        out.push(P('waist', 'concrete', side(poly, -hw, hw)));
      } else if (t > 0) {
        const poly = [{ x: 0, y: z0 }, { x: g, y: z0 }, { x: t * g, y: z0 + (t - 1) * r }, { x: t * g, y: z0 + t * r }, { x: 0, y: z0 + r }];
        for (const x of [-hw, hw - 0.045]) out.push(P('stringer', 'timber', side(poly, x, x + 0.045)));
      }
      const run = (k - 1) * g;
      if (p.handrail !== false && run > 0) for (const x of [-hw + 0.03, hw - 0.03])
        out.push(...rail({ x, y: 0 }, { x, y: run }, s => z0 + Math.min(k, Math.floor((s * run) / g + 1e-6) + 1) * r, s => z0 + r + ((s * run) / g) * r + 0.9));
      return out;
    };
    if (shape === 'straight') return flight(n, n, 0);
    const s = cl(Math.round(num(p.flightSplit, n / 2)), 1, n - 1), y1 = (s - 1) * g, zl = s * r, dir = p.turn === 'right' ? 1 : -1, gap = 0.1;
    const ld = Math.max(num(p.landingDepth, w), shape === 'L' ? w : 0.6), far = shape === 'U' ? dir * (1.5 * w + gap) : dir * hw;
    const x0 = Math.min(-dir * hw, far), x1 = Math.max(-dir * hw, far);
    const out = [...flight(s, s - 1, 0), B('landing', mat, x0, x1, y1 - 0.025, y1 + ld, zl - Math.max(waist, 0.05), zl)];
    const second = flight(n - s, n - s, zl);
    out.push(...(shape === 'L' ? yaw(second, -dir * (PI / 2), 0, 0, dir * hw, y1 + hw) : yaw(second, PI, 0, 0, dir * (w + gap), y1)));
    if (p.handrail !== false) out.push(...rail({ x: x0, y: y1 + ld - 0.03 }, { x: x1, y: y1 + ld - 0.03 }, () => zl, () => zl + 0.9));
    return out;
  };
}
const legs = (w: number, d: number, h: number, s: number, mat: MaterialId): Parts =>
  [-1, 1].flatMap(i => [-1, 1].map(j => B('leg', mat, i * (w / 2), i * (w / 2 - s), j * (d / 2), j * (d / 2 - s), 0, h)));
const bed = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [
  B('base', 'timber', -w / 2, w / 2, -d / 2, d / 2 - 0.06, 0.1, 0.3), ...legs(w, d, 0.1, 0.07, 'timber'),
  B('mattress', 'generic', -w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.02, d / 2 - 0.06, 0.3, 0.5),
  B('headboard', 'timber', -w / 2, w / 2, d / 2 - 0.06, d / 2, 0, h),
  ...[-1, 1].map(i => B('pillow', 'generic', i * 0.03, i * (w / 2 - 0.08), d / 2 - 0.5, d / 2 - 0.1, 0.5, 0.62))];
const table = (p: FamilyBuildParams): Parts => {
  const { width: w, depth: d, height: h } = p, top = B('top', 'timber', -w / 2, w / 2, -d / 2, d / 2, h - 0.035, h);
  if (p.props.drawers !== true) return [top, ...legs(w - 0.08, d - 0.08, h - 0.035, 0.05, 'timber')];
  const u = Math.min(0.42, w / 3);
  return [top, B('side', 'timber', -w / 2, -w / 2 + 0.03, -d / 2, d / 2, 0, h - 0.035), B('drawer_unit', 'timber', w / 2 - u, w / 2, -d / 2 + 0.02, d / 2, 0, h - 0.035),
    ...[0, 1, 2].map(i => B('handle', 'steel', w / 2 - u / 2 - 0.06, w / 2 - u / 2 + 0.06, -d / 2, -d / 2 + 0.02, h - 0.14 - i * 0.2, h - 0.12 - i * 0.2))];
};
const chair = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [
  B('seat', 'timber', -w / 2, w / 2, -d / 2, d / 2, 0.42, 0.46), ...legs(w, d, 0.42, 0.04, 'timber'),
  ...[-1, 1].map(i => B('back_post', 'timber', i * (w / 2), i * (w / 2 - 0.04), d / 2 - 0.04, d / 2, 0.46, h)),
  B('back', 'timber', -w / 2 + 0.04, w / 2 - 0.04, d / 2 - 0.03, d / 2, h - 0.2, h)];
const sofa = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => {
  const a = 0.18, n = Math.max(1, Math.round((w - 2 * a) / 0.65)), c = (w - 2 * a) / n;
  return [B('base', 'generic', -w / 2 + a, w / 2 - a, -d / 2, d / 2 - 0.2, 0.08, 0.3), ...legs(w, d, 0.08, 0.06, 'timber'),
    B('back', 'generic', -w / 2 + a, w / 2 - a, d / 2 - 0.2, d / 2, 0.08, h),
    ...[-1, 1].map(i => B('arm', 'generic', i * (w / 2), i * (w / 2 - a), -d / 2, d / 2, 0.08, h * 0.72)),
    ...Array.from({ length: n }, (_, i) => B('cushion', 'generic', -w / 2 + a + i * c + 0.008, -w / 2 + a + (i + 1) * c - 0.008, -d / 2, d / 2 - 0.2, 0.3, 0.45))];
};
const wardrobe = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => {
  const n = Math.max(2, Math.round(w / 0.55)), c = w / n, f = -d / 2;
  return [...[-1, 1].map(i => B('carcass', 'timber', i * (w / 2), i * (w / 2 - 0.018), f + 0.02, d / 2, 0, h)),
    B('carcass', 'timber', -w / 2, w / 2, f + 0.02, d / 2, h - 0.018, h), B('carcass', 'timber', -w / 2, w / 2, f + 0.02, d / 2, 0, 0.08),
    B('back', 'timber', -w / 2, w / 2, d / 2 - 0.006, d / 2, 0.08, h),
    ...Array.from({ length: n }, (_, i) => [B('door', 'timber', -w / 2 + i * c + 0.0015, -w / 2 + (i + 1) * c - 0.0015, f, f + 0.018, 0.083, h - 0.003),
      C('handle', 'steel', v(-w / 2 + (i + (i % 2 ? 0.1 : 0.9)) * c, f - 0.025, h / 2), v(-w / 2 + (i + (i % 2 ? 0.1 : 0.9)) * c, f, h / 2), 0.012, 8)]).flat()];
};
const counter = ({ width: w, depth: d, height: h, props }: FamilyBuildParams): Parts => {
  const t = h - 0.04, out = [B('plinth', 'timber', -w / 2, w / 2, -d / 2 + 0.07, d / 2, 0, 0.1), B('carcass', 'timber', -w / 2, w / 2, -d / 2 + 0.02, d / 2, 0.1, t - 0.18)];
  const a = Math.min(0.25, w * 0.35), b = d * 0.3;
  if (props.sink === false) return [...out, B('carcass', 'timber', -w / 2, w / 2, -d / 2 + 0.02, d / 2, t - 0.18, t), B('worktop', 'stone', -w / 2, w / 2, -d / 2, d / 2, t, h)];
  for (const i of [-1, 1]) out.push(B('carcass', 'timber', i * a, i * (w / 2), -d / 2 + 0.02, d / 2, t - 0.18, t), B('worktop', 'stone', i * a, i * (w / 2), -d / 2, d / 2, t, h),
    B('worktop', 'stone', -a, a, i * b, i * (d / 2), t, h), B('sink', 'steel', i * a, i * (a - 0.008), -b, b, t - 0.17, h), B('sink', 'steel', -a, a, i * b, i * (b - 0.008), t - 0.17, h));
  return [...out, B('sink', 'steel', -a, a, -b, b, t - 0.18, t - 0.17)];
};
const cooker = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [
  B('body', 'steel', -w / 2, w / 2, -d / 2 + 0.03, d / 2, 0, h - 0.02), B('hob', 'generic', -w / 2, w / 2, -d / 2 + 0.03, d / 2, h - 0.02, h),
  ...[-1, 1].flatMap(i => [-1, 1].map(j => C('burner', 'steel', v(i * w * 0.23, j * d * 0.2, h), v(i * w * 0.23, j * d * 0.2, h + 0.02), Math.min(w, d) * 0.13, 16))),
  ...[0, 1, 2, 3].map(i => C('knob', 'generic', v((i - 1.5) * w * 0.18, -d / 2, h - 0.09), v((i - 1.5) * w * 0.18, -d / 2 + 0.03, h - 0.09), 0.02)),
  B('handle', 'steel', -w * 0.35, w * 0.35, -d / 2, -d / 2 + 0.03, h - 0.2, h - 0.18)];
const fridge = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [
  B('body', 'steel', -w / 2, w / 2, -d / 2 + 0.07, d / 2, 0, h),
  ...([[0.02, h * 0.6], [h * 0.6 + 0.008, h]] as Sec).flatMap(([a, b]) => [B('door', 'steel', -w / 2, w / 2, -d / 2 + 0.03, -d / 2 + 0.065, a, b),
    B('handle', 'generic', w / 2 - 0.06, w / 2 - 0.035, -d / 2, -d / 2 + 0.03, a + (b - a) * 0.25, b - (b - a) * 0.25)])];
function rrect(w: number, d: number, r: number): Vec2[] {
  const q = Math.min(r, w / 2, d / 2) * 0.999;
  return [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([i, j], k) => Array.from({ length: 5 }, (_, s) => {
    const a = (k * PI) / 2 + (s * PI) / 8;
    return { x: i! * (w / 2 - q) + q * Math.cos(a), y: j! * (d / 2 - q) + q * Math.sin(a) };
  }));
}
function basinShell(part: string, mat: MaterialId, w: number, d: number, z0: number, z1: number, rim: number): Parts {
  const dz = (z1 - z0) / 4, outer = rrect(w, d, 0.02);
  const ring = (k: number): Polygon => ({ outer, holes: [rrect(w - 2 * rim - (3 - k) * 0.03, d - 2 * rim - (3 - k) * 0.03, 0.08).reverse()] });
  return [P(part, mat, meshExtrude({ outer, holes: [] }, z0, z0 + dz)), ...[1, 2, 3].map(k => P(part, mat, meshExtrude(ring(k), z0 + k * dz, z0 + (k + 1) * dz))),
    C('drain', 'steel', v(w * 0.25, 0, z0 + dz), v(w * 0.25, 0, z0 + dz + 0.004), 0.025)];
}
function bowl(rx: number, ry: number, cy: number, z: number, h: number, mat: MaterialId): FamilyPart {
  const g = meshRevolve(([[0.45, 0], [0.8, 0.4], [1, 1], [0.85, 1], [0.65, 0.55], [0, 0.4]] as Sec).map(([a, b]) => ({ x: a, y: b * h })), 24);
  const positions = g.positions.slice(), normals = g.normals.slice();
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = positions[i]! * rx; positions[i + 1] = positions[i + 1]! * ry + cy; positions[i + 2] = positions[i + 2]! + z;
    const a = normals[i]! / rx, b = normals[i + 1]! / ry, c = normals[i + 2]!, l = Math.hypot(a, b, c) || 1;
    normals.set([a / l, b / l, c / l], i);
  }
  return P('bowl', mat, { ...g, positions, normals });
}
const tap = (y: number, z: number): Parts => [C('tap', 'steel', v(0, y, z), v(0, y, z + 0.14), 0.018),
  C('tap', 'steel', v(0, y, z + 0.12), v(0, y - 0.12, z + 0.12), 0.012), B('tap', 'steel', -0.008, 0.008, y - 0.06, y, z + 0.14, z + 0.155)];
const wc = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [
  B('cistern', 'tile', -w / 2, w / 2, d / 2 - 0.18, d / 2, 0.4, h), bowl(w * 0.48, d * 0.34, -d * 0.16, 0, 0.4, 'tile'),
  B('neck', 'tile', -w * 0.2, w * 0.2, d * 0.1, d / 2, 0, 0.4),
  P('seat', 'generic', meshExtrude({ outer: rrect(w * 0.92, d * 0.64, w), holes: [rrect(w * 0.64, d * 0.46, w).reverse()] }, 0.4, 0.425)),
  ...move([P('seat', 'generic', meshExtrude({ outer: rrect(0.06, 0.04, 0.01), holes: [] }, h, h + 0.01))], 0, d / 2 - 0.09, 0)];
const basin = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [
  C('pedestal', 'tile', v(0, d * 0.1, 0), v(0, d * 0.1, h - 0.18), w * 0.14, 16), bowl(w / 2, d / 2, 0, h - 0.18, 0.18, 'tile'), ...tap(d / 2 - 0.05, h - 0.02)];
const shower = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => basinShell('tray', 'tile', w, d, 0, h, 0.04);
const bath = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [...basinShell('tub', 'tile', w, d, 0, h, 0.07), ...move(tap(d / 2 - 0.04, h), -w * 0.35, 0, 0)];
const sink = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [...basinShell('sink', 'steel', w, d, h - 0.2, h, 0.04), ...legs(w, d, h - 0.2, 0.04, 'steel'), ...tap(d / 2 - 0.02, h)];
const urinal = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [B('back', 'tile', -w / 2, w / 2, d - 0.04, d, -h / 2, h / 2),
  bowl(w / 2, d / 2, d / 2, -h / 2, h * 0.5, 'tile'), C('flush', 'steel', v(0, d - 0.06, h / 2), v(0, d - 0.06, h / 2 + 0.1), 0.012)];
const drain = ({ width: w }: FamilyBuildParams): Parts => [C('body', 'steel', v(0, 0, -0.04), v(0, 0, 0), w / 2, 20),
  ...[-2, -1, 0, 1, 2].map(i => B('grate', 'generic', -w * 0.3, w * 0.3, i * w * 0.13 - w * 0.025, i * w * 0.13 + w * 0.025, 0, 0.004))];
const plate = (gangs: number, kind: 'socket' | 'switch' | 'data' | 'jbox' | 'db') => ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => {
  const out = [B('plate', kind === 'db' ? 'steel' : 'generic', -w / 2, w / 2, 0, d, -h / 2, h / 2)];
  for (let i = 0; i < gangs; i++) {
    const x = -w / 2 + ((i + 0.5) * w) / gangs;
    if (kind === 'switch') out.push(B('rocker', 'plaster', x - 0.012, x + 0.012, d, d + 0.006, -0.02, 0.02));
    else if (kind === 'socket') for (const [a, b] of [[0, 0.016], [-0.012, -0.008], [0.012, -0.008]] as Sec) out.push(C('pin', 'steel', v(x + a, d, b), v(x + a, d + 0.002, b), 0.004, 8));
    else if (kind === 'data') out.push(B('port', 'steel', x - 0.008, x + 0.008, d, d + 0.003, -0.008, 0.008));
    else if (kind === 'db') out.push(B('door', 'steel', -w / 2 + 0.015, w / 2 - 0.015, d, d + 0.008, -h / 2 + 0.015, h / 2 - 0.015), B('latch', 'generic', w / 2 - 0.05, w / 2 - 0.035, d + 0.008, d + 0.016, -0.03, 0.03));
    else out.push(C('screw', 'steel', v(x, d, 0), v(x, d + 0.003, 0), 0.006, 8));
  }
  return out;
};
const disc = (mat: MaterialId, rim: MaterialId) => ({ width: w, height: h }: FamilyBuildParams): Parts => [
  C('base', rim, v(0, 0, -h * 0.4), v(0, 0, 0), w / 2, 24), C('face', mat, v(0, 0, -h), v(0, 0, -h * 0.4), w * 0.38, 24)];
const wallLight = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [B('base', 'steel', -w / 2, w / 2, 0, 0.02, -h / 2, h / 2), C('shade', 'glass', v(0, d / 2, -h * 0.35), v(0, d / 2, h * 0.35), d / 2 - 0.01, 16)];
const blades = (r: number, z: number, n: number): Parts => Array.from({ length: n }, (_, i) => yaw([B('blade', 'steel', r * 0.2, r, -r * 0.09, r * 0.09, z, z + 0.008)], (i * 2 * PI) / n)).flat();
const fan = ({ width: w, height: h }: FamilyBuildParams): Parts => [C('rod', 'steel', v(0, 0, -h + 0.08), v(0, 0, 0), 0.015), C('hub', 'steel', v(0, 0, -h), v(0, 0, -h + 0.08), 0.09, 16), ...blades(w / 2, -h + 0.03, 4)];
const diffuser = ({ width: w, height: h }: FamilyBuildParams): Parts => [1, 0.72, 0.44].map((k, i) => P('ring', 'steel', meshExtrude({ outer: rrect(w * k, w * k, 0.005), holes: [rrect(w * k - 0.06, w * k - 0.06, 0.005).reverse()] }, -h * (i + 1) / 3, -h * i / 3)));
const ac = ({ width: w, depth: d, height: h }: FamilyBuildParams): Parts => [B('body', 'generic', -w / 2, w / 2, 0, d, -h / 2 + 0.05, h / 2),
  B('base', 'generic', -w / 2, w / 2, 0, d * 0.7, -h / 2, -h / 2 + 0.05), ...[0, 1, 2].map(i => B('louvre', 'steel', -w * 0.45, w * 0.45, d * 0.72 + i * 0.015, d * 0.76 + i * 0.015, -h / 2 + 0.005 + i * 0.012, -h / 2 + 0.01 + i * 0.012))];
const exfan = ({ width: w, depth: d }: FamilyBuildParams): Parts => [P('ring', 'generic', meshTransform(meshExtrude({ outer: rrect(w, w, 0.02), holes: [rrect(w * 0.8, w * 0.8, w).reverse()] }, 0, d), M(X, Z, v(0, -1, 0), v(0, d, 0)))),
  ...xf([C('hub', 'steel', v(0, 0, 0), v(0, 0, 0.03), w * 0.08), ...blades(w * 0.38, 0.01, 5)], M(X, Z, v(0, -1, 0), v(0, d * 0.8, 0)))];
const sprinkler = ({ width: w, height: h }: FamilyBuildParams): Parts => [C('escutcheon', 'steel', v(0, 0, -0.008), v(0, 0, 0), w / 2, 16), C('stem', 'steel', v(0, 0, -h), v(0, 0, 0), 0.008, 8), C('deflector', 'steel', v(0, 0, -h - 0.003), v(0, 0, -h), w * 0.35, 16), C('bulb', 'glass', v(0, 0, -h * 0.8), v(0, 0, -h * 0.4), 0.004, 8)];
const extinguisher = ({ width: w, height: h }: FamilyBuildParams): Parts => [C('cylinder', 'steel', v(0, 0, 0), v(0, 0, h * 0.8), w / 2, 16), C('neck', 'steel', v(0, 0, h * 0.8), v(0, 0, h * 0.9), w * 0.18), B('valve', 'generic', -w * 0.3, w * 0.3, -0.015, 0.015, h * 0.9, h), C('hose', 'generic', v(w * 0.3, 0, h * 0.92), v(w * 0.55, 0, h * 0.4), 0.012, 8)];
type Row = [FamilyId, string, number, number, number, FamilyDef['build']];
const rows: Row[] = [
  ['door.single', 'Single door', 0.9, 0.2, 2.1, door1], ['door.double', 'Double door', 1.6, 0.2, 2.1, door2], ['door.sliding', 'Sliding door', 1.8, 0.2, 2.1, doorSlide], ['door.folding', 'Folding door', 2.4, 0.2, 2.1, doorFold], ['door.revolving', 'Revolving door', 2.2, 2.2, 2.4, doorRevolve], ['door.opening', 'Door opening', 0.9, 0.2, 2.1, p => orient(doorFrame(p), p)],
  ['window.fixed', 'Fixed window', 1.2, 0.2, 1.2, win('fixed')], ['window.casement', 'Casement window', 1.2, 0.2, 1.2, win('casement')], ['window.sliding', 'Sliding window', 1.5, 0.2, 1.2, win('sliding')], ['window.awning', 'Awning window', 0.9, 0.2, 0.6, win('awning')], ['window.double_hung', 'Double-hung window', 0.9, 0.2, 1.4, win('double_hung')], ['window.opening', 'Window opening', 1.2, 0.2, 1.2, p => orient(winFrame(p), p)],
  ['stair.straight', 'Straight stair', 1, 4, 2.8, stair('straight')], ['stair.L', 'L stair', 1, 3, 2.8, stair('L')], ['stair.U', 'U stair', 1, 3, 2.8, stair('U')],
  ['furn.bed_single', 'Single bed', 0.9, 1.9, 1, bed], ['furn.bed_double', 'Double bed', 1.5, 2, 1, bed], ['furn.desk', 'Desk', 1.4, 0.7, 0.75, table], ['furn.chair', 'Chair', 0.45, 0.45, 0.9, chair], ['furn.sofa', 'Sofa', 2, 0.9, 0.85, sofa], ['furn.table_dining', 'Dining table', 1.6, 0.9, 0.75, table], ['furn.wardrobe', 'Wardrobe', 1.2, 0.6, 2.1, wardrobe], ['furn.kitchen_counter', 'Kitchen counter', 1.2, 0.6, 0.9, counter], ['furn.cooker', 'Cooker', 0.6, 0.6, 0.9, cooker], ['furn.fridge', 'Fridge', 0.6, 0.65, 1.7, fridge],
  ['san.wc', 'WC', 0.38, 0.7, 0.8, wc], ['san.basin', 'Basin', 0.55, 0.45, 0.85, basin], ['san.shower', 'Shower tray', 0.9, 0.9, 0.08, shower], ['san.bath', 'Bath', 1.7, 0.75, 0.55, bath], ['san.sink', 'Sink', 0.8, 0.5, 0.9, sink], ['san.urinal', 'Urinal', 0.35, 0.3, 0.6, urinal], ['san.tap', 'Tap', 0.05, 0.14, 0.155, () => tap(0, 0)], ['san.floor_drain', 'Floor drain', 0.15, 0.15, 0.04, drain],
  ['elec.socket', 'Socket', 0.086, 0.012, 0.086, plate(1, 'socket')], ['elec.socket_double', 'Double socket', 0.146, 0.012, 0.086, plate(2, 'socket')], ['elec.switch', 'Switch', 0.086, 0.012, 0.086, plate(1, 'switch')], ['elec.switch_2gang', '2-gang switch', 0.086, 0.012, 0.086, plate(2, 'switch')], ['elec.light_ceiling', 'Ceiling light', 0.3, 0.3, 0.08, disc('glass', 'steel')], ['elec.light_wall', 'Wall light', 0.18, 0.12, 0.25, wallLight], ['elec.db_board', 'Distribution board', 0.4, 0.1, 0.5, plate(1, 'db')], ['elec.fan', 'Ceiling fan', 1.2, 1.2, 0.35, fan], ['elec.junction_box', 'Junction box', 0.1, 0.05, 0.1, plate(1, 'jbox')], ['elec.data_point', 'Data point', 0.086, 0.012, 0.086, plate(1, 'data')],
  ['hvac.diffuser', 'Diffuser', 0.6, 0.6, 0.05, diffuser], ['hvac.split_ac', 'Split AC', 0.9, 0.22, 0.3, ac], ['hvac.extract_fan', 'Extract fan', 0.25, 0.08, 0.25, exfan], ['fire.sprinkler', 'Sprinkler', 0.08, 0.08, 0.06, sprinkler], ['fire.extinguisher', 'Extinguisher', 0.16, 0.16, 0.55, extinguisher], ['fire.smoke_detector', 'Smoke detector', 0.12, 0.12, 0.05, disc('plaster', 'plaster')],
];
const CATS: Record<string, string> = { door: 'door', window: 'window', stair: 'stair', furn: 'furniture', san: 'sanitary', elec: 'electrical', hvac: 'hvac', fire: 'fire' };
export const BIM_FAMILIES: Record<FamilyId, FamilyDef> = Object.fromEntries(rows.map(([id, name, width, depth, height, build]) =>
  [id, { id, name, category: CATS[id.split('.')[0]!] ?? 'generic', defaults: { width, depth, height }, build }]));
export function registerFamily(def: FamilyDef): void { BIM_FAMILIES[def.id] = def; }
export function getFamily(id: FamilyId): FamilyDef | undefined { return Object.prototype.hasOwnProperty.call(BIM_FAMILIES, id) ? BIM_FAMILIES[id] : undefined; }
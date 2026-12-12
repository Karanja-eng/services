import { FAMILY_IDS } from './bim-contract';
import type { Affine2, DrawEntity, DrawStyle, FamilyId, Symbol2DParams, Vec2 } from './bim-contract';
import { affApply } from './geom-core';

type E = DrawEntity;
export type SymbolCategory = 'door' | 'window' | 'stair' | 'furniture' | 'sanitary' | 'electrical' | 'hvac' | 'fire';
export interface FamilyDef { category: SymbolCategory; name: string; w: number; d: number; has3D: boolean }
type FamKey = (typeof FAMILY_IDS)[number];
const fd = (category: SymbolCategory, name: string, w: number, d: number, has3D = true): FamilyDef => ({ category, name, w, d, has3D });
const dr = (n: string, w: number): FamilyDef => fd('door', n, w, 0.2);
const wi = (n: string): FamilyDef => fd('window', n, 1.2, 0.2);
const ee = (n: string, w = 0.25, d = 0.25): FamilyDef => fd('electrical', n, w, d, false);
export const FAMILY_DEFS: Readonly<Record<FamKey, FamilyDef>> = {
  'door.single': dr('Single swing door', 0.9), 'door.double': dr('Double swing door', 1.6), 'door.sliding': dr('Sliding door', 1.8),
  'door.folding': dr('Folding door', 2.4), 'door.revolving': dr('Revolving door', 2.0), 'door.opening': dr('Door opening', 0.9),
  'window.fixed': wi('Fixed window'), 'window.casement': wi('Casement window'), 'window.sliding': wi('Sliding window'),
  'window.awning': wi('Awning window'), 'window.double_hung': wi('Double-hung window'), 'window.opening': wi('Window opening'),
  'stair.straight': fd('stair', 'Straight stair', 1.0, 4.0), 'stair.L': fd('stair', 'L-shaped stair', 1.0, 3.0), 'stair.U': fd('stair', 'U-shaped stair', 1.0, 2.6),
  'furn.bed_single': fd('furniture', 'Single bed', 0.9, 2.0), 'furn.bed_double': fd('furniture', 'Double bed', 1.5, 2.0), 'furn.desk': fd('furniture', 'Desk', 1.2, 0.6),
  'furn.chair': fd('furniture', 'Chair', 0.45, 0.5), 'furn.sofa': fd('furniture', 'Sofa (3-seat)', 2.0, 0.85), 'furn.table_dining': fd('furniture', 'Dining table', 1.6, 0.9),
  'furn.wardrobe': fd('furniture', 'Wardrobe', 1.2, 0.6), 'furn.kitchen_counter': fd('furniture', 'Kitchen counter', 2.4, 0.6), 'furn.cooker': fd('furniture', 'Cooker', 0.6, 0.6),
  'furn.fridge': fd('furniture', 'Fridge', 0.7, 0.7),
  'san.wc': fd('sanitary', 'WC', 0.4, 0.7), 'san.basin': fd('sanitary', 'Wash basin', 0.55, 0.45), 'san.shower': fd('sanitary', 'Shower tray', 0.9, 0.9),
  'san.bath': fd('sanitary', 'Bath', 1.7, 0.75), 'san.sink': fd('sanitary', 'Kitchen sink (double bowl)', 1.2, 0.6), 'san.urinal': fd('sanitary', 'Urinal', 0.4, 0.35),
  'san.tap': fd('sanitary', 'Tap', 0.08, 0.08, false), 'san.floor_drain': fd('sanitary', 'Floor drain', 0.15, 0.15, false),
  'elec.socket': ee('Socket outlet 13A'), 'elec.socket_double': ee('Twin socket outlet 13A'), 'elec.switch': ee('Light switch 1-gang'),
  'elec.switch_2gang': ee('Light switch 2-gang'), 'elec.light_ceiling': ee('Ceiling light point'), 'elec.light_wall': ee('Wall light'),
  'elec.db_board': ee('Distribution board', 0.45, 0.15), 'elec.fan': ee('Ceiling fan', 0.3, 0.3), 'elec.junction_box': ee('Junction box', 0.15, 0.15), 'elec.data_point': ee('Data point', 0.2, 0.2),
  'hvac.diffuser': fd('hvac', 'Ceiling diffuser', 0.6, 0.6, false), 'hvac.split_ac': fd('hvac', 'Split AC indoor unit', 0.9, 0.3), 'hvac.extract_fan': fd('hvac', 'Extract fan', 0.3, 0.3, false),
  'fire.sprinkler': fd('fire', 'Sprinkler head', 0.15, 0.15, false), 'fire.extinguisher': fd('fire', 'Fire extinguisher', 0.25, 0.25, false), 'fire.smoke_detector': fd('fire', 'Smoke detector', 0.15, 0.15, false),
};
export function familyDef(id: string): FamilyDef | undefined {
  return Object.prototype.hasOwnProperty.call(FAMILY_DEFS, id) ? (FAMILY_DEFS as Readonly<Record<string, FamilyDef>>)[id] : undefined;
}

const TAU = Math.PI * 2, HP = Math.PI / 2, BUL = Math.tan(Math.PI / 8), MW = 0.35, DW = 0.18;
const v = (x: number, y: number): Vec2 => ({ x, y });
const num = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const pos = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(x, 1e4) : d);
interface K { o: E[]; L: string }
const sty = (L: string, w: number, lt?: string): DrawStyle => (lt ? { layer: L, lineweight: w, linetype: lt } : { layer: L, lineweight: w });
function ln(k: K, a: Vec2, b: Vec2, w = MW, r = '', lt?: string): void { k.o.push({ id: r, style: sty(k.L, w, lt), type: 'line', a, b }); }
function pl(k: K, points: Vec2[], closed: boolean, w = MW, r = '', lt?: string, bulges?: number[]): void {
  k.o.push(bulges ? { id: r, style: sty(k.L, w, lt), type: 'polyline', points, closed, bulges } : { id: r, style: sty(k.L, w, lt), type: 'polyline', points, closed });
}
function rc(k: K, x0: number, y0: number, x1: number, y1: number, w = MW, r = '', lt?: string): void { pl(k, [v(x0, y0), v(x1, y0), v(x1, y1), v(x0, y1)], true, w, r, lt); }
function rr(k: K, x0: number, y0: number, x1: number, y1: number, q0: number, w = DW, r = ''): void {
  const q = Math.min(q0, (x1 - x0) / 2, (y1 - y0) / 2);
  if (!(q > 1e-6)) { rc(k, x0, y0, x1, y1, w, r); return; }
  pl(k, [v(x0 + q, y0), v(x1 - q, y0), v(x1, y0 + q), v(x1, y1 - q), v(x1 - q, y1), v(x0 + q, y1), v(x0, y1 - q), v(x0, y0 + q)], true, w, r, undefined, [0, BUL, 0, BUL, 0, BUL, 0, BUL]);
}
function ci(k: K, x: number, y: number, radius: number, w = DW, r = ''): void { if (radius > 1e-9) k.o.push({ id: r, style: sty(k.L, w), type: 'circle', center: v(x, y), radius }); }
function ar(k: K, x: number, y: number, radius: number, start: number, end: number, w = DW, r = ''): void { if (radius > 1e-9) k.o.push({ id: r, style: sty(k.L, w), type: 'arc', center: v(x, y), radius, start, end }); }
function el(k: K, x: number, y: number, rx: number, ry: number, start = 0, end = TAU, w = DW, r = ''): void {
  if (!(rx > 1e-9 && ry > 1e-9)) return;
  const s = sty(k.L, w), center = v(x, y);
  k.o.push(rx >= ry ? { id: r, style: s, type: 'ellipse', center, major: v(rx, 0), ratio: ry / rx, start, end } : { id: r, style: s, type: 'ellipse', center, major: v(0, ry), ratio: rx / ry, start, end });
}
function tx(k: K, x: number, y: number, h: number, content: string, r = 'txt'): void { k.o.push({ id: r, style: sty(k.L, DW), type: 'text', position: v(x, y), height: Math.max(0.02, h), rotation: 0, content, anchor: 'center' }); }
function disc(cx: number, cy: number, rad: number, a0: number, a1: number, n = 12): Vec2[] {
  const full = a1 - a0 >= TAU - 1e-9, out: Vec2[] = [];
  for (let i = 0; i < (full ? n : n + 1); i++) { const a = a0 + ((a1 - a0) * i) / n; out.push(v(cx + rad * Math.cos(a), cy + rad * Math.sin(a))); }
  return out;
}
function fill(k: K, outer: Vec2[], r = 'fill'): void { k.o.push({ id: r, style: sty(k.L, DW), type: 'hatch', polygons: [{ outer, holes: [] }], pattern: 'SOLID', scale: 1, angle: 0 }); }
function arrow(k: K, pts: Vec2[], hs: number, r = 'arrow'): void {
  pl(k, pts, false, DW, r);
  const b = pts[pts.length - 1], a = pts[pts.length - 2];
  if (!a || !b) return;
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  if (L < 1e-9) return;
  const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, s = hs * 0.4;
  pl(k, [b, v(b.x - ux * hs - uy * s, b.y - uy * hs + ux * s), v(b.x - ux * hs + uy * s, b.y - uy * hs - ux * s)], true, DW, r + 'head');
}
function jambs(k: K, h: number, ht: number, frame: boolean): void {
  for (const s of [-1, 1]) {
    if (frame) rc(k, s * h, -ht, s * (h + 0.05), ht, MW, 'jamb'); else ln(k, v(s * h, -ht), v(s * h, ht), MW, 'jamb');
    const x0 = s * (h + (frame ? 0.05 : 0));
    for (const y of [-ht, ht]) ln(k, v(x0, y), v(x0 + s * 0.15, y), MW, 'wall');
  }
}
function leaf(k: K, hx: number, hy: number, dir: number, s: number, len: number): void {
  rc(k, hx, hy, hx + dir * 0.04, hy + s * len, MW, 'leaf');
  const a0 = dir > 0 ? 0 : Math.PI, a1 = s > 0 ? HP : -HP, d = (((a1 - a0) % TAU) + TAU) % TAU;
  if (Math.abs(d - HP) < 1e-9) ar(k, hx, hy, len, a0, a1, DW, 'swing'); else ar(k, hx, hy, len, a1, a0, DW, 'swing');
}
function door(k: K, op: string, w: number, t: number, hinge: 'left' | 'right', s: 1 | -1): void {
  const h = w / 2, ht = t / 2, hy = s * ht;
  jambs(k, h, ht, op !== 'opening' && op !== 'revolving');
  if (op === 'single') { const dir = hinge === 'left' ? 1 : -1; leaf(k, -dir * h, hy, dir, s, w); }
  else if (op === 'double') { leaf(k, -h, hy, 1, s, h); leaf(k, h, hy, -1, s, h); }
  else if (op === 'sliding') {
    rc(k, -h, -0.03, 0.05, 0, MW, 'leaf'); rc(k, -0.05, 0, h, 0.03, MW, 'leaf'); ln(k, v(-h, -0.05), v(h, -0.05), DW, 'rail', 'dashed');
    arrow(k, [v(-h * 0.4, s * (ht + 0.12)), v(h * 0.4, s * (ht + 0.12))], 0.08);
  } else if (op === 'folding') {
    const pts: Vec2[] = [];
    for (let i = 0; i <= 4; i++) pts.push(v(-h + (i * w) / 4, i % 2 ? hy + (s * w) / 8 : hy));
    pl(k, pts, false, MW, 'leaf');
  } else if (op === 'revolving') {
    ci(k, 0, 0, h, MW, 'drum'); ci(k, 0, 0, Math.min(0.05, h * 0.1), DW, 'hub');
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * HP; ln(k, v(0, 0), v(Math.cos(a) * h * 0.95, Math.sin(a) * h * 0.95), MW, 'leaf'); }
  }
}
function win(k: K, op: string, w: number, t: number, s: 1 | -1, panes: number): void {
  const h = w / 2, ht = t / 2;
  jambs(k, h, ht, op !== 'opening');
  if (op === 'opening') return;
  ln(k, v(-h - 0.05, -ht - 0.05), v(h + 0.05, -ht - 0.05), DW, 'sill');
  ln(k, v(-h, -ht), v(h, -ht), MW, 'frame'); ln(k, v(-h, ht), v(h, ht), MW, 'frame');
  if (op === 'sliding') {
    ln(k, v(-h, -0.015), v(0.05, -0.015), DW, 'glass'); ln(k, v(-0.05, 0.015), v(h, 0.015), DW, 'glass');
    arrow(k, [v(-h * 0.3, s * (ht + 0.1)), v(h * 0.3, s * (ht + 0.1))], 0.06);
  } else if (op === 'double_hung') { ln(k, v(-h, -0.015), v(h, -0.015), DW, 'glass'); ln(k, v(-h, 0.015), v(h, 0.015), DW, 'glass'); }
  else {
    ln(k, v(-h, 0), v(h, 0), DW, 'glass');
    if (op === 'casement') {
      const n = Math.max(1, Math.min(8, Math.round(panes))), pw = w / n;
      for (let i = 0; i < n; i++) { const x0 = -h + i * pw; pl(k, [v(x0, s * ht), v(x0 + pw / 2, s * (ht + pw * 0.6)), v(x0 + pw, s * ht)], false, DW, 'open', 'dashed'); }
    } else if (op === 'awning') pl(k, [v(-h, s * ht), v(0, s * (ht + w * 0.2)), v(h, s * ht)], false, DW, 'open', 'dashed');
  }
}
function stair(k: K, shape: 'straight' | 'L' | 'U', w: number, n0: number, T: number, split0: number, turn: 'left' | 'right', ld: number): void {
  const n = Math.max(2, Math.min(200, Math.round(n0))), sh = n < 4 ? 'straight' : shape, sg = turn === 'right' ? -1 : 1;
  const P = (x: number, y: number): Vec2 => v(x, sg * y), hw = w / 2, g = 0.1;
  const n1 = sh === 'straight' ? n : Math.max(2, Math.min(n - 2, Math.round(split0))), n2 = n - n1;
  const L1 = (n1 - 1) * T, L2 = (n2 - 1) * T;
  const tread = (a: Vec2, b: Vec2): void => ln(k, a, b, DW, 'tread'), rail = (a: Vec2, b: Vec2): void => ln(k, a, b, DW, 'rail');
  pl(k, [P(0, -hw), P(L1, -hw), P(L1, hw), P(0, hw)], true, MW, 'outline');
  for (let j = 0; j < (sh === 'straight' ? n - 1 : n1); j++) tread(P(j * T, -hw), P(j * T, hw));
  rail(P(0, -hw + 0.05), P(L1, -hw + 0.05)); rail(P(0, hw - 0.05), P(L1, hw - 0.05));
  const st = P(Math.min(0.15, L1 / 2), 0), path: Vec2[] = [st];
  if (sh === 'L') {
    pl(k, [P(L1, -hw), P(L1 + w, -hw), P(L1 + w, hw), P(L1, hw)], true, MW, 'landing');
    pl(k, [P(L1, hw), P(L1 + w, hw), P(L1 + w, hw + L2), P(L1, hw + L2)], true, MW, 'outline');
    for (let j = 0; j < n2 - 1; j++) tread(P(L1, hw + j * T), P(L1 + w, hw + j * T));
    rail(P(L1 + 0.05, hw), P(L1 + 0.05, hw + L2)); rail(P(L1 + w - 0.05, hw), P(L1 + w - 0.05, hw + L2));
    path.push(P(L1 + hw, 0), P(L1 + hw, hw + L2 - 0.05));
  } else if (sh === 'U') {
    const y2 = hw + g, y3 = y2 + w;
    pl(k, [P(L1, -hw), P(L1 + ld, -hw), P(L1 + ld, y3), P(L1, y3)], true, MW, 'landing');
    pl(k, [P(L1, y2), P(L1 - L2, y2), P(L1 - L2, y3), P(L1, y3)], true, MW, 'outline');
    for (let j = 0; j < n2 - 1; j++) tread(P(L1 - j * T, y2), P(L1 - j * T, y3));
    rail(P(L1 - L2, y2 + 0.05), P(L1, y2 + 0.05)); rail(P(L1 - L2, y3 - 0.05), P(L1, y3 - 0.05));
    path.push(P(L1 + ld / 2, 0), P(L1 + ld / 2, y2 + hw), P(L1 - L2 + 0.05, y2 + hw));
  } else path.push(P(L1 - 0.05, 0));
  ci(k, st.x, st.y, 0.05, DW, 'start'); arrow(k, path, 0.12);
  const u = P(Math.min(0.4, L1 * 0.5), -hw * 0.5);
  tx(k, u.x, u.y, Math.min(0.12, w * 0.15), 'UP', 'up');
  const xb = 0.6 * L1;
  pl(k, [P(xb - 0.15, -hw), P(xb - 0.03, -0.05), P(xb + 0.05, -0.02), P(xb - 0.05, 0.02), P(xb + 0.03, 0.05), P(xb + 0.15, hw)], false, MW, 'break');
  ln(k, P(xb, -hw + 0.1), P(L1, -hw + 0.1), DW, 'waist', 'hidden'); ln(k, P(xb, hw - 0.1), P(L1, hw - 0.1), DW, 'waist', 'hidden');
}
function chairAt(k: K, cx: number, cy: number, face: number): void {
  const c = Math.cos(face), s = Math.sin(face), q = 0.21, R = (x: number, y: number): Vec2 => v(cx + x * c - y * s, cy + x * s + y * c);
  pl(k, [R(-q, -q), R(q, -q), R(q, q), R(-q, q)], true, DW, 'chair'); ln(k, R(q - 0.05, -q), R(q - 0.05, q), DW, 'chair');
}
function misc(k: K, f: string, w: number, d: number, lbl: string): void {
  const hx = w / 2, hy = d / 2, r = Math.min(w, d) / 2, Q = Math.SQRT1_2;
  const cross = (rad: number): void => { const q = rad * Q; ln(k, v(-q, -q), v(q, q), DW, 'x'); ln(k, v(-q, q), v(q, -q), DW, 'x'); };
  switch (f) {
    case 'furn.bed_single': case 'furn.bed_double': {
      rc(k, -hx, -hy, hx, hy, MW, 'frame');
      const np = f === 'furn.bed_double' ? 2 : 1, pw = (w - 0.2 - 0.05 * (np - 1)) / np;
      for (let i = 0; i < np; i++) { const x0 = -hx + 0.1 + i * (pw + 0.05); rr(k, x0, hy - 0.4, x0 + pw, hy - 0.08, 0.06, DW, 'pillow'); }
      ln(k, v(-hx, hy - 0.55), v(hx, hy - 0.55), DW, 'fold'); ln(k, v(hx - 0.4, hy - 0.55), v(hx, hy - 0.95), DW, 'fold'); break;
    }
    case 'furn.desk':
      rc(k, -hx, -hy, hx, hy, MW, 'top'); rc(k, hx - 0.45, -hy + 0.03, hx - 0.03, hy - 0.03, DW, 'drawer', 'hidden');
      if (lbl.includes('chair')) chairAt(k, 0, -hy - 0.25, -HP); break;
    case 'furn.chair': {
      rr(k, -hx, -hy, hx, hy - 0.1, 0.05, MW, 'seat');
      const R = Math.max(w * 0.9, hx + 0.01), a = Math.asin(Math.min(1, hx / R)), cy = hy - R;
      ar(k, 0, cy, R, HP - a, HP + a, MW, 'back'); ar(k, 0, cy, Math.max(0.01, R - 0.06), HP - a, HP + a, DW, 'back'); break;
    }
    case 'furn.sofa': {
      const aw = Math.min(0.2, w * 0.15), bd = Math.min(0.2, d * 0.3), cw = (w - 2 * aw) / 3;
      rc(k, -hx, -hy, hx, hy, MW, 'frame'); rc(k, -hx, -hy, -hx + aw, hy, DW, 'arm'); rc(k, hx - aw, -hy, hx, hy, DW, 'arm'); rc(k, -hx + aw, hy - bd, hx - aw, hy, DW, 'back');
      for (let i = 0; i < 3; i++) { const x0 = -hx + aw + i * cw; rr(k, x0 + 0.01, -hy + 0.03, x0 + cw - 0.01, hy - bd, 0.05, DW, 'cushion'); }
      break;
    }
    case 'furn.table_dining': {
      rc(k, -hx, -hy, hx, hy, MW, 'top');
      const n = Math.max(1, Math.min(20, Math.floor(w / 0.6)));
      for (let i = 0; i < n; i++) { const cx = -hx + ((i + 0.5) * w) / n; chairAt(k, cx, -hy - 0.25, -HP); chairAt(k, cx, hy + 0.25, HP); }
      if (w >= 1.8) { chairAt(k, -hx - 0.25, 0, Math.PI); chairAt(k, hx + 0.25, 0, 0); }
      break;
    }
    case 'furn.wardrobe': {
      rc(k, -hx, -hy, hx, hy, MW, 'frame'); ln(k, v(-hx, -hy + 0.05), v(hx, -hy + 0.05), DW, 'door');
      const nd = Math.max(1, Math.min(8, Math.round(w / 0.5)));
      for (let i = 1; i < nd; i++) ln(k, v(-hx + (i * w) / nd, -hy), v(-hx + (i * w) / nd, -hy + 0.05), DW, 'door');
      ln(k, v(-hx, -hy + 0.05), v(hx, hy), DW, 'diag'); ln(k, v(-hx + 0.05, 0.05), v(hx - 0.05, 0.05), DW, 'rail', 'dashed'); break;
    }
    case 'furn.kitchen_counter': {
      rc(k, -hx, -hy, hx, hy, MW, 'top'); ln(k, v(-hx, -hy + 0.03), v(hx, -hy + 0.03), DW, 'edge');
      if (lbl === '' || lbl.includes('sink')) { rr(k, -hx + 0.15, -hy + 0.08, -hx + 0.6, hy - 0.08, 0.05, DW, 'bowl'); if (w >= 1.8) rr(k, -hx + 0.65, -hy + 0.08, -hx + 1.0, hy - 0.08, 0.05, DW, 'bowl'); }
      if (lbl.includes('hob')) for (const [dx, dy, q] of [[-0.13, 0.12, 0.08], [0.13, 0.12, 0.06], [-0.13, -0.12, 0.06], [0.13, -0.12, 0.08]] as const) ci(k, hx - 0.45 + dx, dy, q, DW, 'burner');
      break;
    }
    case 'furn.cooker': {
      rc(k, -hx, -hy, hx, hy, MW, 'body'); const q = Math.min(w, d);
      ci(k, -w * 0.22, hy - d * 0.3, q * 0.12, DW, 'burner'); ci(k, w * 0.22, hy - d * 0.3, q * 0.09, DW, 'burner');
      ci(k, -w * 0.22, -hy + d * 0.42, q * 0.09, DW, 'burner'); ci(k, w * 0.22, -hy + d * 0.42, q * 0.12, DW, 'burner');
      ln(k, v(-hx, -hy + 0.06), v(hx, -hy + 0.06), DW, 'oven'); break;
    }
    case 'furn.fridge': rc(k, -hx, -hy, hx, hy, MW, 'body'); ln(k, v(-hx, -hy + 0.05), v(hx, -hy + 0.05), DW, 'door'); tx(k, 0, 0, Math.min(0.12, r * 0.4), 'REF'); break;
    case 'san.wc': {
      const cd = Math.min(0.18, d * 0.3), by = (hy - cd - hy) / 2, bl = (d - cd) / 2;
      rc(k, -hx, hy - cd, hx, hy, MW, 'cistern'); el(k, 0, by, hx * 0.85, bl * 0.95, 0, TAU, MW, 'bowl'); el(k, 0, by, hx * 0.6, bl * 0.7, 0, TAU, DW, 'seat'); break;
    }
    case 'san.basin': rr(k, -hx, -hy, hx, hy, 0.08, MW, 'basin'); el(k, 0, -hy * 0.15, hx * 0.75, hy * 0.6, 0, TAU, DW, 'bowl'); ci(k, 0, hy - 0.06, 0.02, DW, 'tap'); break;
    case 'san.shower': rc(k, -hx, -hy, hx, hy, MW, 'tray'); ln(k, v(-hx, -hy), v(hx, hy), DW, 'diag'); ci(k, 0, 0, 0.04, DW, 'drain'); ln(k, v(-hx, -hy - 0.02), v(hx, -hy - 0.02), MW, 'screen'); break;
    case 'san.bath': rr(k, -hx, -hy, hx, hy, 0.05, MW, 'bath'); el(k, w * 0.05, 0, hx * 0.85, hy * 0.75, 0, TAU, DW, 'inner'); ci(k, -hx + 0.2, 0, 0.03, DW, 'drain'); break;
    case 'san.sink': {
      rc(k, -hx, -hy, hx, hy, MW, 'body');
      const bw = Math.max(0.05, (w * 0.55 - 0.15) / 2);
      for (let i = 0; i < 2; i++) { const x0 = -hx + 0.05 + i * (bw + 0.05); rr(k, x0, -hy + 0.06, x0 + bw, hy - 0.06, 0.04, DW, 'bowl'); ci(k, x0 + bw / 2, 0, 0.025, DW, 'drain'); }
      const xd = -hx + 0.15 + 2 * bw;
      for (let i = 1; i <= 5; i++) ln(k, v(xd, -hy + (i * d) / 6), v(hx - 0.05, -hy + (i * d) / 6), DW, 'rib');
      break;
    }
    case 'san.urinal': {
      const ry = Math.min(d * 0.95, hx);
      ln(k, v(-hx, hy), v(hx, hy), MW, 'back'); el(k, 0, hy, hx, ry, Math.PI, TAU, MW, 'bowl'); el(k, 0, hy, hx * 0.7, ry * 0.7, Math.PI, TAU, DW, 'inner'); ci(k, 0, hy - ry * 0.5, 0.02, DW, 'drain'); break;
    }
    case 'san.tap': ci(k, 0, 0, r, MW, 'body'); ln(k, v(0, 0), v(0, -r * 2.5), DW, 'spout'); break;
    case 'san.floor_drain': rc(k, -hx, -hy, hx, hy, MW, 'body'); ci(k, 0, 0, r * 0.7, DW, 'grate'); ln(k, v(-r * 0.5, -r * 0.2), v(r * 0.5, -r * 0.2), DW, 'grate'); ln(k, v(-r * 0.5, r * 0.2), v(r * 0.5, r * 0.2), DW, 'grate'); break;
    case 'elec.socket': case 'elec.socket_double': {
      ci(k, 0, 0, r, MW, 'body'); ln(k, v(-r, 0), v(r, 0), DW, 'bar'); fill(k, disc(0, 0, r, Math.PI, TAU));
      for (const x of f === 'elec.socket' ? [0] : [-r * 0.4, r * 0.4]) { const y0 = Math.sqrt(Math.max(0, r * r - x * x)); ln(k, v(x, y0), v(x, y0 + r * 0.6), MW, 'stalk'); }
      break;
    }
    case 'elec.switch': case 'elec.switch_2gang': {
      const q = r * 0.35, c = Q, s = Q, L = r * 1.2 - q;
      ci(k, 0, 0, q, MW, 'body'); ln(k, v(q * c, q * s), v(r * 1.2 * c, r * 1.2 * s), MW, 'arm');
      const tk = (t: number): void => { const b = v((q + L * t) * c, (q + L * t) * s); ln(k, b, v(b.x + s * r * 0.3, b.y - c * r * 0.3), MW, 'tick'); };
      tk(1); if (f === 'elec.switch_2gang') tk(0.7); break;
    }
    case 'elec.light_ceiling': ci(k, 0, 0, r, MW, 'body'); cross(r); break;
    case 'elec.light_wall': ci(k, 0, 0, r * 0.8, MW, 'body'); cross(r * 0.8); ln(k, v(-r, r), v(r, r), MW, 'wall'); break;
    case 'elec.db_board': rc(k, -hx, -hy, hx, hy, MW, 'body'); fill(k, [v(-hx, -hy), v(hx, -hy), v(hx, hy), v(-hx, hy)]); tx(k, 0, -hy - 0.1, 0.1, 'DB'); break;
    case 'elec.fan':
      ci(k, 0, 0, r, MW, 'body'); ci(k, 0, 0, r * 0.15, DW, 'hub');
      for (let i = 0; i < 3; i++) { const a = HP + (i * TAU) / 3; ln(k, v(0, 0), v(r * 0.8 * Math.cos(a), r * 0.8 * Math.sin(a)), DW, 'blade'); }
      break;
    case 'elec.junction_box': rc(k, -r, -r, r, r, MW, 'body'); ci(k, 0, 0, r * 0.5, DW, 'ring'); fill(k, disc(0, 0, r * 0.25, 0, TAU, 8)); break;
    case 'elec.data_point': pl(k, [v(-r, -r * 0.6), v(r, -r * 0.6), v(0, r * 0.8)], true, MW, 'body'); ln(k, v(0, -r * 0.6), v(0, -r), DW, 'stalk'); break;
    case 'hvac.diffuser': rc(k, -hx, -hy, hx, hy, MW, 'body'); ln(k, v(-hx, -hy), v(hx, hy), DW, 'x'); ln(k, v(-hx, hy), v(hx, -hy), DW, 'x'); rc(k, -hx * 0.6, -hy * 0.6, hx * 0.6, hy * 0.6, DW, 'inner'); break;
    case 'hvac.split_ac':
      rc(k, -hx, -hy, hx, hy, MW, 'body');
      for (let i = 1; i <= 3; i++) ln(k, v(-hx + 0.05, -hy + (i * d) / 5), v(hx - 0.05, -hy + (i * d) / 5), DW, 'vent');
      tx(k, 0, hy - d * 0.2, Math.min(0.1, d * 0.3), 'AC'); break;
    case 'hvac.extract_fan': rc(k, -hx, -hy, hx, hy, MW, 'body'); ci(k, 0, 0, r * 0.8, DW, 'ring'); cross(r * 0.8); break;
    case 'fire.sprinkler':
      ci(k, 0, 0, r * 0.6, MW, 'body'); fill(k, disc(0, 0, r * 0.3, 0, TAU, 12));
      for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * HP, c = Math.cos(a), s = Math.sin(a); ln(k, v(r * 0.6 * c, r * 0.6 * s), v(r * c, r * s), DW, 'ray'); }
      break;
    case 'fire.extinguisher': rr(k, -hx * 0.6, -hy, hx * 0.6, hy * 0.6, 0.03, MW, 'body'); ln(k, v(-hx * 0.3, hy * 0.6), v(hx * 0.5, hy), DW, 'handle'); tx(k, 0, -hy * 0.2, Math.min(0.08, d * 0.3), 'FE'); break;
    case 'fire.smoke_detector': ci(k, 0, 0, r, MW, 'body'); ci(k, 0, 0, r * 0.5, DW, 'ring'); tx(k, 0, 0, r * 0.6, 'S'); break;
    default: break;
  }
}
function layerOf(f: string, c: SymbolCategory): string {
  if (c === 'electrical') return /light|switch/.test(f) ? 'E-LITE' : 'E-POWR';
  return { door: 'A-DOOR', window: 'A-GLAZ', stair: 'A-STAIR', furniture: 'A-FURN', sanitary: 'P-FIXT', hvac: 'M-HVAC', fire: 'F-PROT', electrical: 'E-POWR' }[c];
}
function draw(k: K, f: string, c: SymbolCategory, w: number, d: number, p: Partial<Symbol2DParams>): void {
  const op = f.slice(f.indexOf('.') + 1);
  if (c === 'door') door(k, op, w, pos(p.wallThickness, d), p.hinge === 'right' ? 'right' : 'left', p.swingSide === -1 ? -1 : 1);
  else if (c === 'window') win(k, op, w, pos(p.wallThickness, d), p.swingSide === 1 ? 1 : -1, num(p.panes, 1));
  else if (c === 'stair') { const n = num(p.risers, 17); stair(k, op === 'L' ? 'L' : op === 'U' ? 'U' : 'straight', w, n, pos(p.treadDepth, 0.25), num(p.flightSplit, Math.ceil(n / 2)), p.turn === 'right' ? 'right' : 'left', pos(p.landingDepth, w)); }
  else misc(k, f, w, d, (typeof p.label === 'string' ? p.label : '').toLowerCase());
}
const allFin = (x: unknown): boolean => (typeof x === 'number' ? Number.isFinite(x) : Array.isArray(x) ? x.every(allFin) : x !== null && typeof x === 'object' ? Object.values(x).every(allFin) : true);
function xf(e: E, m: Affine2, mir: boolean, rot: number): E {
  const P = (q: Vec2): Vec2 => affApply(m, q), Lv = (q: Vec2): Vec2 => v(m[0] * q.x + m[2] * q.y, m[1] * q.x + m[3] * q.y);
  const ring = (rg: Vec2[]): Vec2[] => { const q = rg.map(P); return mir ? q.reverse() : q; };
  switch (e.type) {
    case 'line': return { ...e, a: P(e.a), b: P(e.b) };
    case 'polyline': return e.bulges ? { ...e, points: e.points.map(P), bulges: e.bulges.map((b) => (mir ? -b : b)) } : { ...e, points: e.points.map(P) };
    case 'arc': return mir ? { ...e, center: P(e.center), start: Math.PI - e.end + rot, end: Math.PI - e.start + rot } : { ...e, center: P(e.center), start: e.start + rot, end: e.end + rot };
    case 'circle': return { ...e, center: P(e.center) };
    case 'ellipse': { const keep = !mir || e.end - e.start >= TAU - 1e-9; return { ...e, center: P(e.center), major: Lv(e.major), start: keep ? e.start : -e.end, end: keep ? e.end : -e.start }; }
    case 'spline': return { ...e, controlPoints: e.controlPoints.map(P) };
    case 'text': return { ...e, position: P(e.position), rotation: e.rotation + rot };
    case 'hatch': return { ...e, polygons: e.polygons.map((g) => ({ outer: ring(g.outer), holes: g.holes.map(ring) })) };
    case 'insert': return { ...e, position: P(e.position), rotation: e.rotation + rot };
    case 'leader': return { ...e, points: e.points.map(P) };
    default: return e;
  }
}
export function buildSymbol2D(familyId: FamilyId, p: Symbol2DParams, idPrefix?: string): DrawEntity[] {
  const q: Partial<Symbol2DParams> = p ?? {}, id = typeof familyId === 'string' ? familyId : '', def = familyDef(id);
  const px = num(q.position?.x, 0), py = num(q.position?.y, 0), rot = num(q.rotation, 0);
  const w = pos(q.width, def ? def.w : 0.5), d = pos(q.depth, def ? def.d : 0.5);
  const k: K = { o: [], L: def ? layerOf(id, def.category) : 'X-UNKNOWN' };
  if (def) draw(k, id, def.category, w, d, q);
  if (!def || k.o.length === 0) {
    k.L = 'X-UNKNOWN'; rc(k, -w / 2, -d / 2, w / 2, d / 2, MW, 'box'); tx(k, 0, 0, Math.min(w, d) * 0.5, '?', 'q');
    k.o.push({ id: 'warn', style: sty('X-WARN', DW), type: 'text', position: v(0, -d / 2 - 0.15), height: 0.1, rotation: 0, content: `UNKNOWN FAMILY: ${id}`, anchor: 'center' });
  }
  const mir = q.mirrored === true, sx = mir ? -1 : 1, c = Math.cos(rot), s = Math.sin(rot);
  const m: Affine2 = [c * sx, s * sx, -s, c, px, py];
  const pre = idPrefix ?? `s2d:${id}:${Math.round(px * 1000)}:${Math.round(py * 1000)}`;
  return k.o.map((e, i) => xf({ ...e, id: `${pre}:${i}${e.id ? '-' + e.id : ''}` }, m, mir, rot)).filter(allFin);
}
export function symbolBlocks(): Record<string, DrawEntity[]> {
  const out: Record<string, DrawEntity[]> = {};
  for (const f of FAMILY_IDS) { const n = f.replace(/\./g, '_'); out[n] = buildSymbol2D(f, { position: v(0, 0), rotation: 0, width: 1, depth: 1, wallThickness: 0.2 }, `blk:${n}`); }
  return out;
}
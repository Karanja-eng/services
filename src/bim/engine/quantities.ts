import type { BIMElement, BIMModel, DoorElement, ElementKind, Vec2, WallElement, WindowElement } from './bim-contract';
import { bulgePolyline, dist2, dist3, polylineLength } from './geom-core';
import { ensureCCW, offsetPolygon, polyArea } from './geom-poly';

export type QUnit = 'm' | 'm2' | 'm3' | 'deg' | '';
export interface Quantity { label: string; value: number; unit: QUnit }
type Opening = DoorElement | WindowElement;
const f = (n: number) => (Number.isFinite(n) ? n : 0);
const q = (label: string, value: number, unit: QUnit = ''): Quantity => ({ label, value: f(value), unit });
const ringA = (r: Vec2[]) => (r.length < 3 ? 0 : Math.abs(f(polyArea(r))));
const netA = (b: Vec2[], h: Vec2[][]) => Math.max(0, ringA(b) - h.reduce((s, x) => s + ringA(x), 0));
const ringP = (r: Vec2[]) => (r.length < 2 ? 0 : f(polylineLength(r, true)));
const isOpening = (e: BIMElement): e is Opening => e.kind === 'door' || e.kind === 'window';
const pos = (n: number) => Math.max(0, f(n));

function wallQ(w: WallElement, ops: Opening[]): Quantity[] {
  const pts = w.bulges?.some(b => b !== 0) ? bulgePolyline(w.path, w.bulges, w.closed) : w.path;
  const L = pts.length > 1 ? f(polylineLength(pts, w.closed)) : 0, H = pos(w.height), T = pos(w.thickness);
  const oa = ops.reduce((s, x) => s + pos(x.width) * Math.max(0, Math.min(pos(x.height), H - pos(x.sillHeight))), 0);
  const gross = L * H, net = Math.max(0, gross - oa);
  return [q('Length', L, 'm'), q('Height', H, 'm'), q('Gross side area', gross, 'm2'), q('Openings', ops.length), q('Opening area', oa, 'm2'),
    q('Net side area', net, 'm2'), q('Volume', net * T, 'm3'), ...w.finishes.map(x => q(`Finish ${x.side} (${x.material}) area`, net, 'm2'))];
}
function roofPlan(boundary: Vec2[], overhang: number): number {
  if (boundary.length < 3) return 0;
  if (!(overhang > 0)) return ringA(boundary);
  return offsetPolygon({ outer: ensureCCW(boundary), holes: [] }, overhang, 'miter').reduce((s, p) => s + netA(p.outer, p.holes), 0);
}
export function elementQuantities(el: BIMElement, model: BIMModel): Quantity[] {
  switch (el.kind) {
    case 'wall': return wallQ(el, model.elements.filter((e): e is Opening => isOpening(e) && e.hostWallId === el.id));
    case 'column': {
      const w = pos(el.width), d = pos(el.depth), h = pos(el.height);
      const A = el.shape === 'circle' ? Math.PI * w * w / 4 : el.shape === 'rect' ? w * d : w * pos(el.flangeThickness) + Math.max(0, d - pos(el.flangeThickness)) * pos(el.webThickness);
      const per = el.shape === 'circle' ? Math.PI * w : 2 * (w + d);
      return [q('Height', h, 'm'), q('Section area', A, 'm2'), q('Perimeter', per, 'm'), q('Volume', A * h, 'm3'), q('Formwork area', per * h, 'm2')];
    }
    case 'beam': {
      const L = f(dist2(el.start, el.end)), w = pos(el.width), d = pos(el.depth), fw = pos(el.flangeWidth), ft = pos(el.flangeThickness), wt = pos(el.webThickness);
      const A = el.profile === 'rect' ? w * d : el.profile === 'T' ? fw * ft + Math.max(0, d - ft) * wt : 2 * fw * ft + Math.max(0, d - 2 * ft) * wt;
      const soffit = el.profile === 'rect' ? w : el.profile === 'T' ? wt : fw;
      return [q('Length', L, 'm'), q('Section area', A, 'm2'), q('Volume', A * L, 'm3'), q('Soffit area', soffit * L, 'm2'), q('Sides area', 2 * d * L, 'm2')];
    }
    case 'slab': {
      const A = netA(el.boundary, el.holes), P = ringP(el.boundary) + el.holes.reduce((s, h) => s + ringP(h), 0), t = pos(el.thickness);
      return [q('Area', A, 'm2'), q('Volume', A * t, 'm3'), q('Perimeter', P, 'm'), q('Edge area', P * t, 'm2')];
    }
    case 'roof': {
      const plan = roofPlan(el.boundary, pos(el.overhang)), p = el.roofType === 'flat' ? 0 : Math.min(80, pos(el.pitchDeg)) * Math.PI / 180, slope = plan / Math.cos(p);
      return [q('Plan area', plan, 'm2'), q('Slope area', slope, 'm2'), q('Pitch', p * 180 / Math.PI, 'deg'), q('Volume', slope * pos(el.thickness), 'm3')];
    }
    case 'door': case 'window':
      return [q('Count', 1), q('Width', pos(el.width), 'm'), q('Height', pos(el.height), 'm'), q('Area', pos(el.width) * pos(el.height), 'm2'),
        ...(el.kind === 'window' ? [q('Sill height', pos(el.sillHeight), 'm')] : [])];
    case 'stair': {
      const r = Math.max(0, Math.round(f(el.risers))), fl = el.shape === 'straight' ? 1 : 2, tr = Math.max(0, r - fl);
      return [q('Flights', fl), q('Risers', r), q('Treads', tr), q('Total going', tr * pos(el.treadDepth), 'm'), q('Total rise', r * pos(el.riserHeight), 'm'),
        q('Pitch', Math.atan2(pos(el.riserHeight), pos(el.treadDepth)) * 180 / Math.PI, 'deg')];
    }
    case 'space': {
      const A = netA(el.boundary, el.holes), h = model.storeys.find(s => s.id === el.storeyId)?.height ?? 0;
      return [q('Area', A, 'm2'), q('Perimeter', ringP(el.boundary), 'm'), q('Volume', A * pos(h), 'm3')];
    }
    case 'mep_segment': {
      let L = 0;
      for (let i = 1; i < el.path.length; i++) L += f(dist3(el.path[i - 1], el.path[i]));
      const s = el.section, A = s.shape === 'round' ? Math.PI * pos(s.diameter) ** 2 / 4 : pos(s.width) * pos(s.height);
      return [q('Length', L, 'm'), q('Section area', A, 'm2'), q('Volume', A * L, 'm3')];
    }
    case 'mep_fixture': return [q('Count', 1), q('Elevation', f(el.position.z), 'm')];
    case 'furniture': return [q('Count', 1), q('Footprint area', pos(el.width) * pos(el.depth), 'm2')];
    case 'proxy': {
      const A = el.footprint.length >= 3 ? Math.abs(polyArea(el.footprint)) : 0;
      const P = el.footprint.length >= 2 ? ringP(el.footprint) : 0;
      const H = pos(el.height);
      return [q('Count', 1), q('Footprint area', A, 'm2'), q('Perimeter', P, 'm'), q('Height', H, 'm'), q('Volume', A * H, 'm3')];
    }
  }
}
export function projectSummary(m: BIMModel): { counts: Partial<Record<ElementKind, number>>; totals: Quantity[] } {
  const counts: Partial<Record<ElementKind, number>> = {}, byHost = new Map<string, Opening[]>();
  for (const e of m.elements) {
    counts[e.kind] = (counts[e.kind] ?? 0) + 1;
    if (isOpening(e) && e.hostWallId) { const a = byHost.get(e.hostWallId); if (a) a.push(e); else byHost.set(e.hostWallId, [e]); }
  }
  let floor = 0, space = 0, wall = 0, roof = 0;
  for (const e of m.elements) {
    if (e.kind === 'slab' && e.slabType !== 'roof') floor += netA(e.boundary, e.holes);
    else if (e.kind === 'space') space += netA(e.boundary, e.holes);
    else if (e.kind === 'roof') roof += roofPlan(e.boundary, pos(e.overhang));
    else if (e.kind === 'wall') wall += wallQ(e, byHost.get(e.id) ?? []).find(x => x.label === 'Net side area')?.value ?? 0;
  }
  return { counts, totals: [q('Storeys', m.storeys.length), q('Floor slab area', floor, 'm2'), q('Space area', space, 'm2'), q('Wall net side area', wall, 'm2'), q('Roof plan area', roof, 'm2')] };
}

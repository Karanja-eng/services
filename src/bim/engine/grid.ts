import type { Box2, DrawEntity, Vec2 } from './bim-contract';

export interface GridOptions { spacing: number; majorEvery?: number; origin?: Vec2; rotation?: number; minPx?: number; unitScale?: number; maxLines?: number }
export interface Grid { lines(view: Box2, pxToWorld: number): DrawEntity[]; snapPoint(p: Vec2): Vec2; setOptions(o: Partial<GridOptions>): void; readonly spacing: number }

export function createGrid(init: GridOptions): Grid {
  let o = { majorEvery: 5, origin: { x: 0, y: 0 } as Vec2, rotation: 0, minPx: 8, unitScale: 1, maxLines: 3000, ...init };
  const ok = () => o.spacing > 0 && Number.isFinite(o.spacing) && Number.isFinite(o.rotation);
  const loc = (p: Vec2): Vec2 => { const c = Math.cos(o.rotation), s = Math.sin(o.rotation), dx = p.x - o.origin.x, dy = p.y - o.origin.y; return { x: dx * c + dy * s, y: -dx * s + dy * c } };
  const wld = (u: number, v: number): Vec2 => { const c = Math.cos(o.rotation), s = Math.sin(o.rotation); return { x: o.origin.x + u * c - v * s, y: o.origin.y + u * s + v * c } };
  return {
    get spacing() { return o.spacing },
    setOptions(p) { o = { ...o, ...p } },
    snapPoint(p) {
      if (!ok() || !Number.isFinite(p.x + p.y)) return p;
      const q = loc(p); return wld(Math.round(q.x / o.spacing) * o.spacing, Math.round(q.y / o.spacing) * o.spacing);
    },
    lines(view, px) {
      if (!ok() || !(px > 0) || !Number.isFinite(px)) return [];
      const cs = [view.min, { x: view.max.x, y: view.min.y }, view.max, { x: view.min.x, y: view.max.y }].map(loc);
      if (cs.some(q => !Number.isFinite(q.x + q.y))) return [];
      const u0 = Math.min(...cs.map(q => q.x)), u1 = Math.max(...cs.map(q => q.x)), v0 = Math.min(...cs.map(q => q.y)), v1 = Math.max(...cs.map(q => q.y));
      const me = Math.max(1, Math.round(o.majorEvery)); let mult = 1;
      while ((o.spacing * mult / px < o.minPx || (u1 - u0 + (v1 - v0)) / (o.spacing * mult) > o.maxLines) && mult < 1e12) mult *= Math.max(me, 2);
      const st = o.spacing * mult, out: DrawEntity[] = [], lab = (st * me) / px >= 70;
      const add = (ax: 'u' | 'v', k: number) => {
        const major = (k * mult) % me === 0, t = k * st, id = `_grid:${ax}:${k}`;
        const style = { layer: '_GRID', color: major ? '#6b7280' : '#3f4651', lineweight: major ? 0.18 : 0.06, linetype: 'continuous' };
        out.push(ax === 'u' ? { id, style, type: 'line', a: wld(t, v0), b: wld(t, v1) } : { id, style, type: 'line', a: wld(u0, t), b: wld(u1, t) });
        if (lab && major) out.push({ id: id + ':t', style, type: 'text', position: ax === 'u' ? wld(t + 3 * px, v0 + 3 * px) : wld(u0 + 3 * px, t + 3 * px), height: 9 * px, rotation: o.rotation, content: `${+(t / o.unitScale).toFixed(4)}`, anchor: 'left' });
      };
      for (let k = Math.ceil(u0 / st); k <= Math.floor(u1 / st); k++) add('u', k);
      for (let k = Math.ceil(v0 / st); k <= Math.floor(v1 / st); k++) add('v', k);
      return out;
    },
  };
}

import type { Polygon, Vec2 } from './bim-contract';

/** angle: radians. origin, delta, dashes: metres at scale 1. delta.x = shift along the line, delta.y = line spacing. */
export interface HatchLine { angle: number; origin: Vec2; delta: Vec2; dashes: number[] }
export interface HatchPattern { name: string; lines: HatchLine[] }

const D = Math.PI / 180;
const L = (deg: number, ox: number, oy: number, dx: number, dy: number, ...dashes: number[]): HatchLine =>
  ({ angle: deg * D, origin: { x: ox, y: oy }, delta: { x: dx, y: dy }, dashes });

const earth = [0, 0.0375, 0.075].flatMap(o => [
  L(0, 0, o, 0.1, 0.1, 0.1, -0.1),
  L(90, 0.0125 + o, 0.0875, 0.1, 0.1, 0.1, -0.1),
]);

const TABLE: Record<string, HatchLine[]> = {
  concrete: [L(50, 0, 0, 0.04, 0.11, 0.02, -0.12), L(355, 0.02, 0.01, -0.03, 0.09, 0.015, -0.1), L(100, 0.05, 0.03, 0.05, 0.13, 0.018, -0.14)],
  brick: [L(0, 0, 0, 0, 0.075), L(90, 0, 0, 0.075, 0.1125, 0.075, -0.075)],
  blockwork: [L(0, 0, 0, 0, 0.2), L(90, 0, 0, 0.2, 0.2, 0.2, -0.2)],
  stone: [L(0, 0, 0, 0, 0.18), L(90, 0, 0, 0.18, 0.13, 0.18, -0.18), L(65, 0.07, 0.04, 0.11, 0.17, 0.06, -0.25)],
  timber: [L(0, 0, 0, 0.07, 0.03, 0.25, -0.03), L(6, 0, 0.012, 0.11, 0.055, 0.12, -0.1)],
  steel: [L(45, 0, 0, 0, 0.08), L(45, 0.02, 0, 0, 0.08)],
  insulation: [L(60, 0, 0, 0.05, 0.0866, 0.1, -0.1), L(120, 0.1, 0, 0.05, 0.0866, 0.1, -0.1)],
  earth,
  plaster: [L(45, 0, 0, 0.02, 0.025, 0, -0.04)],
  tile: [L(0, 0, 0, 0, 0.3), L(90, 0, 0, 0, 0.3)],
  glass: [L(45, 0, 0, 0.06, 0.12, 0.1, -0.04, 0.02, -0.04)],
  generic: [L(45, 0, 0, 0, 0.1)],
};

export const HATCH_NAMES: readonly string[] = Object.keys(TABLE);

export function hatchPattern(name: string): HatchPattern {
  const key = Object.prototype.hasOwnProperty.call(TABLE, name) ? name : 'generic';
  return { name: key, lines: TABLE[key]!.map(l => ({ angle: l.angle, origin: { ...l.origin }, delta: { ...l.delta }, dashes: [...l.dashes] })) };
}

const MAX_SEGMENTS = 200000, MAX_LINES = 20000;

export function hatchSegments(pattern: HatchPattern, polygons: Polygon[], scale: number, angle: number): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [];
  if (!(scale > 0) || !Number.isFinite(scale) || !Number.isFinite(angle)) return out;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  for (const pg of polygons) {
    const rings = [pg.outer, ...pg.holes].filter(r => r.length >= 3 && r.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
    if (!rings.length) continue;
    for (const f of pattern.lines) {
      const ux = Math.cos(f.angle + angle), uy = Math.sin(f.angle + angle), nx = -uy, ny = ux;
      const ox = (f.origin.x * ca - f.origin.y * sa) * scale, oy = (f.origin.x * sa + f.origin.y * ca) * scale;
      const t0 = ox * ux + oy * uy, v0 = ox * nx + oy * ny;
      const flip = f.delta.y < 0 ? -1 : 1, gap = f.delta.y * flip * scale, shift = f.delta.x * flip * scale;
      if (!(gap > 1e-6)) continue;
      const verts = rings.map(r => r.map(p => ({ t: p.x * ux + p.y * uy, v: p.x * nx + p.y * ny })));
      let lo = Infinity, hi = -Infinity;
      for (const r of verts) for (const p of r) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
      if ((hi - lo) / gap > MAX_LINES) continue;
      const cuts = new Map<number, number[]>();
      for (const r of verts) for (let i = 0; i < r.length; i++) {
        const a = r[i]!, b = r[(i + 1) % r.length]!;
        if (a.v === b.v) continue;
        const min = Math.min(a.v, b.v), max = Math.max(a.v, b.v);
        for (let k = Math.ceil((min - v0) / gap); v0 + k * gap < max; k++) {
          const v = v0 + k * gap;
          if (v < min) continue;
          const t = a.t + ((v - a.v) / (b.v - a.v)) * (b.t - a.t);
          const list = cuts.get(k);
          if (list) list.push(t); else cuts.set(k, [t]);
        }
      }
      const dashes = f.dashes.map(d => d * scale), period = dashes.reduce((s, d) => s + Math.abs(d), 0);
      for (const k of [...cuts.keys()].sort((a, b) => a - b)) {
        const ts = cuts.get(k)!.sort((a, b) => a - b), v = v0 + k * gap;
        const at = (t: number): Vec2 => ({ x: t * ux + v * nx, y: t * uy + v * ny });
        const emit = (a: number, b: number): void => {
          if (b - a > 1e-9 && out.length < MAX_SEGMENTS) out.push([at(a), at(b)]);
        };
        for (let i = 0; i + 1 < ts.length; i += 2) {
          const a = ts[i]!, b = ts[i + 1]!;
          if (!(period > 1e-6)) { emit(a, b); continue; }
          const phase = t0 + k * shift;
          let s = phase + Math.floor((a - phase) / period) * period;
          if ((b - s) / period > MAX_LINES) continue;
          while (s < b && out.length < MAX_SEGMENTS) {
            for (const d of dashes) {
              const len = Math.abs(d);
              if (d > 0) emit(Math.max(a, s), Math.min(b, s + len));
              else if (d === 0 && s >= a && s < b) emit(s, Math.min(b, s + 0.002 * scale));
              s += len;
            }
          }
        }
      }
    }
  }
  return out;
}

const fmt = (n: number): string => String(Math.round(n * 1e6) / 1e6);

export function patternToPat(name: string): string {
  const p = hatchPattern(name);
  const rows = p.lines.map(l => [l.angle / D, l.origin.x, l.origin.y, l.delta.x, l.delta.y, ...l.dashes].map(fmt).join(', '));
  return [`*${p.name.toUpperCase()},${p.name} (units: metres)`, ...rows, ''].join('\n');
}

export function parsePat(text: string): { patterns: HatchPattern[]; warnings: string[] } {
  const patterns: HatchPattern[] = [], warnings: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.split(';')[0]!.trim();
    if (!line) return;
    if (line.startsWith('*')) { patterns.push({ name: line.slice(1).split(',')[0]!.trim().toLowerCase(), lines: [] }); return; }
    const n = line.split(',').map(s => (s.trim() === '' ? NaN : Number(s)));
    const cur = patterns[patterns.length - 1];
    if (!cur || n.length < 5 || !n.every(Number.isFinite)) { warnings.push(`line ${i + 1} ignored`); return; }
    cur.lines.push(L(n[0]!, n[1]!, n[2]!, n[3]!, n[4]!, ...n.slice(5)));
  });
  return { patterns, warnings };
}

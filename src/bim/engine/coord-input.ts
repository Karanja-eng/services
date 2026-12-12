import type { Vec2 } from './bim-contract';

export interface CoordResult { point?: Vec2; distance?: number; angle?: number; error?: string }
const UF: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1, ft: 0.3048, in: 0.0254, "'": 0.3048, '"': 0.0254 };
const NUM = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(mm|cm|m|ft|in|'|")?$/i;
const len = (s: string, u: number): number | null => { const r = NUM.exec(s.replace(/\s+/g, '')); if (!r) return null; const v = parseFloat(r[1]) * (r[2] ? (UF[r[2].toLowerCase()] ?? 1) : u); return Number.isFinite(v) ? v : null };
const toks = (s: string): string[] => {
  const t = (/[,;]/.test(s) ? s.split(/\s*[,;]\s*/) : s.split(/\s+/)).filter(Boolean), o: string[] = [];
  for (const x of t) { if (/^(mm|cm|m|ft|in)$/i.test(x) && o.length) o[o.length - 1] += x; else o.push(x) }
  return o;
};

/** unitScale = metres per bare (unit-less) number. dir = cursor direction from `last` (for direct distance entry). Results in metres/radians. */
export function parseCoordinate(text: string, last?: Vec2, unitScale = 0.001, dir?: Vec2): CoordResult {
  let s = (text ?? '').trim();
  if (!s) return { error: 'Empty input' };
  const rel = s[0] === '@'; if (rel) s = s.slice(1).trim();
  if (rel && !last) return { error: 'Relative coordinate needs a previous point' };
  const base: Vec2 = rel && last ? last : { x: 0, y: 0 }, i = s.indexOf('<');
  if (i >= 0) {
    const ds = s.slice(0, i).trim(), as = s.slice(i + 1).trim(), d = len(ds, unitScale), am = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*°?$/.exec(as);
    if (d === null) return { error: `Invalid distance: "${ds}"` };
    if (!am) return { error: `Invalid angle: "${as}"` };
    const a = parseFloat(am[1]) * Math.PI / 180;
    return { point: { x: base.x + d * Math.cos(a), y: base.y + d * Math.sin(a) }, distance: d, angle: a };
  }
  const t = toks(s);
  if (t.length === 1 && !rel) {
    const d = len(t[0], unitScale); if (d === null) return { error: `Invalid number: "${t[0]}"` };
    const r: CoordResult = { distance: d };
    if (last && dir) { const l = Math.hypot(dir.x, dir.y); if (l > 1e-12) r.point = { x: last.x + (dir.x / l) * d, y: last.y + (dir.y / l) * d } }
    return r;
  }
  if (t.length !== 2) return { error: 'Expected "x,y", "distance<angle" or a distance' };
  const x = len(t[0], unitScale), y = len(t[1], unitScale);
  if (x === null) return { error: `Invalid number: "${t[0]}"` };
  if (y === null) return { error: `Invalid number: "${t[1]}"` };
  return { point: { x: base.x + x, y: base.y + y } };
}

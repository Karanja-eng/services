export interface Pt { x: number; y: number }

const n = (v: number) => Math.round(v * 100) / 100;
const NUM = '-?\\d+(?:\\.\\d+)?(?:e[-+]?\\d+)?';

export const pinPath = (p: Pt) => `M${n(p.x)} ${n(p.y)}`;
export const arrowPath = (a: Pt, b: Pt) => `M${n(a.x)} ${n(a.y)} L${n(b.x)} ${n(b.y)}`;

export function parseAnchor(d: string): Pt | null {
  const m = new RegExp(`^\\s*M\\s*(${NUM})[ ,]\\s*(${NUM})`, 'i').exec(d);
  return m ? { x: +m[1], y: +m[2] } : null;
}

export function parseArrow(d: string): { a: Pt; b: Pt } | null {
  const m = new RegExp(`^\\s*M\\s*(${NUM})[ ,]\\s*(${NUM})\\s*L\\s*(${NUM})[ ,]\\s*(${NUM})`, 'i').exec(d);
  return m ? { a: { x: +m[1], y: +m[2] }, b: { x: +m[3], y: +m[4] } } : null;
}

function resample(pts: Pt[], step: number): Pt[] {
  if (pts.length < 2 || step <= 0) return pts;
  const ring = [...pts, pts[0]];
  const out: Pt[] = [pts[0]];
  let acc = 0;
  for (let i = 1; i < ring.length; i++) {
    let a = ring[i - 1];
    const b = ring[i];
    let seg = Math.hypot(b.x - a.x, b.y - a.y);
    while (seg > 0 && acc + seg >= step) {
      const t = (step - acc) / seg;
      a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      out.push(a);
      seg = Math.hypot(b.x - a.x, b.y - a.y);
      acc = 0;
    }
    acc += seg;
  }
  return out;
}

/**
 * Freehand stroke -> closed revision cloud (BS 8888 convention: continuous outward-bulging arcs).
 * `step` = arc chord length in world units. Returns null if the stroke is too small to form a cloud.
 */
export function cloudPath(raw: Pt[], step: number): string | null {
  const pts = resample(raw, step);
  if (pts.length < 4) return null;
  const area = pts.reduce((s, p, i) => {
    const q = pts[(i + 1) % pts.length];
    return s + (p.x * q.y - q.x * p.y);
  }, 0);
  const sweep = area > 0 ? 1 : 0; // screen coords (y down): positive area = clockwise => sweep 1 bulges outward
  let d = `M${n(pts[0].x)} ${n(pts[0].y)}`;
  for (let i = 1; i <= pts.length; i++) {
    const p = pts[i % pts.length];
    const q = pts[i - 1];
    const r = Math.hypot(p.x - q.x, p.y - q.y) * 0.62; // >0.5 of chord => shallow scallop
    if (r > 0) d += ` A${n(r)} ${n(r)} 0 0 ${sweep} ${n(p.x)} ${n(p.y)}`;
  }
  return d + ' Z';
}

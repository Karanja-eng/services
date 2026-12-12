import type { ElevationEntity, InteriorElevation, Point } from './interiorElevationTypes';

export interface Dimension {
  from: Point;
  to: Point;
  /** position of the dimension line: y for horizontal, x for vertical */
  at: number;
  axis: 'x' | 'y';
  value: number;
}

export const title = (d: InteriorElevation) => `${d.room_name.toUpperCase()} — ${d.face_label}`;

/** Overall width, ceiling height, and a running chain locating every opening. */
export function buildDimensions(d: InteriorElevation): Dimension[] {
  const w = d.width_mm;
  const h = d.ceiling_height_mm;
  const dims: Dimension[] = [
    { from: [0, 0], to: [w, 0], at: d.openings.length ? -700 : -350, axis: 'x', value: w },
    { from: [0, 0], to: [0, h], at: -350, axis: 'y', value: h },
  ];
  if (d.openings.length) {
    const stops = [0, w];
    for (const o of d.openings) stops.push(o.u_mm, o.u_mm + o.width_mm);
    const sorted = [...new Set(stops.map(Math.round))].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1], sorted[i]];
      dims.push({ from: [a, 0], to: [b, 0], at: -350, axis: 'x', value: b - a });
    }
  }
  return dims;
}

// Pattern lines in mm as in acadiso.pat: [angle, offsetX, offsetY, ...dashes]
const PATTERNS: Record<string, { scale: number; lines: number[][] }> = {
  NET: { scale: 94.5, lines: [[0, 0, 3.175], [90, 0, 3.175]] }, // ~300 mm tiles
  ANSI31: { scale: 25, lines: [[45, 0, 3.175]] },
  GRASS: {
    scale: 8,
    lines: [
      [90, 17.9605, 17.9605, 4.7625, -31.1582],
      [45, 0, 25.4, 4.7625, -20.6375],
      [135, 0, 25.4, 4.7625, -20.6375],
    ],
  },
};

type Pair = [number, string | number];

const escapeText = (s: string) =>
  s.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) =>
    `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);

/** Minimal ASCII DXF: no TABLES section, so layers are only referenced by name. */
export function toDxf(data: InteriorElevation): string {
  const out: Pair[] = [
    [0, 'SECTION'], [2, 'HEADER'], [9, '$ACADVER'], [1, 'AC1015'],
    [9, '$INSUNITS'], [70, 4], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'ENTITIES'],
  ];
  let handle = 0x100;
  const head = (type: string, layer: string, subclass: string) =>
    out.push([0, type], [5, (handle++).toString(16).toUpperCase()], [100, 'AcDbEntity'],
      [8, layer], [100, subclass]);

  const line = (layer: string, a: Point, b: Point) => {
    head('LINE', layer, 'AcDbLine');
    out.push([10, a[0]], [20, a[1]], [30, 0], [11, b[0]], [21, b[1]], [31, 0]);
  };
  const text = (layer: string, at: Point, height: number, value: string, rotation = 0) => {
    head('TEXT', layer, 'AcDbText');
    out.push([10, at[0]], [20, at[1]], [30, 0], [40, height], [1, escapeText(value)],
      [50, rotation], [100, 'AcDbText']);
  };
  const polyline = (e: ElevationEntity) => {
    head('LWPOLYLINE', e.layer, 'AcDbPolyline');
    out.push([90, e.points.length], [70, e.closed ? 1 : 0]);
    for (const [x, y] of e.points) out.push([10, x], [20, y]);
  };
  const hatch = (e: ElevationEntity) => {
    const def = PATTERNS[e.pattern ?? ''];
    if (!def) throw new Error(`Unknown hatch pattern: ${e.pattern}`);
    const loops = [e.points, ...e.holes];
    head('HATCH', e.layer, 'AcDbHatch');
    out.push([10, 0], [20, 0], [30, 0], [210, 0], [220, 0], [230, 1],
      [2, e.pattern!], [70, 0], [71, 0], [91, loops.length]);
    loops.forEach((loop, i) => {
      out.push([92, i === 0 ? 3 : 2], [72, 0], [73, 1], [93, loop.length]);
      for (const [x, y] of loop) out.push([10, x], [20, y]);
      out.push([97, 0]);
    });
    out.push([75, 0], [76, 1], [52, 0], [41, def.scale], [77, 0], [78, def.lines.length]);
    for (const [angle, ox, oy, ...dashes] of def.lines) {
      const r = (angle * Math.PI) / 180;
      const [x, y] = [ox * def.scale, oy * def.scale];
      out.push([53, angle], [43, 0], [44, 0],
        [45, +(x * Math.cos(r) - y * Math.sin(r)).toFixed(4)],
        [46, +(x * Math.sin(r) + y * Math.cos(r)).toFixed(4)],
        [79, dashes.length]);
      for (const dash of dashes) out.push([49, +(dash * def.scale).toFixed(4)]);
    }
    out.push([98, 0]);
  };

  for (const e of data.entities) {
    if (e.type === 'line') line(e.layer, e.points[0], e.points[1]);
    else if (e.type === 'polyline') polyline(e);
    else hatch(e);
  }

  for (const d of buildDimensions(data)) {
    const along = d.axis === 'x' ? 0 : 1;
    const place = (p: Point): Point => (along === 0 ? [p[0], d.at] : [d.at, p[1]]);
    const [a, b] = [place(d.from), place(d.to)];
    line('A-DIMS', d.from, a);
    line('A-DIMS', d.to, b);
    line('A-DIMS', a, b);
    for (const p of [a, b]) line('A-DIMS', [p[0] - 40, p[1] - 40], [p[0] + 40, p[1] + 40]);
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    text('A-DIMS', along === 0 ? [mid[0] - 150, mid[1] + 40] : [mid[0] - 40, mid[1] - 150],
      100, String(Math.round(d.value)), along === 0 ? 0 : 90);
  }

  for (const n of data.finish_annotations) {
    const [a, t] = [n.anchor, n.text_position];
    line('A-ANNO', a, t);
    line('A-ANNO', t, [t[0] + 200, t[1]]);
    const angle = Math.atan2(t[1] - a[1], t[0] - a[0]);
    for (const side of [-0.35, 0.35]) {
      line('A-ANNO', a, [a[0] + 100 * Math.cos(angle + side), a[1] + 100 * Math.sin(angle + side)]);
    }
    text('A-ANNO', [t[0] + 240, t[1] - 60], 120, n.text);
  }

  text('A-ANNO', [0, buildDimensions(data)[0].at - 400], 200, title(data));
  out.push([0, 'ENDSEC'], [0, 'EOF']);
  return out.map(([code, value]) => `${code}\n${value}`).join('\n') + '\n';
}

import type { DxfEntity, ModelBounds } from './cadHost';
import { SECTION_MARKER_LAYER, endLetter, displayLabel } from './sectionTypes';
import type { Section, SectionBounds } from './sectionTypes';

type V2 = [number, number];
const add = (a: V2, b: V2, k = 1): V2 => [a[0] + b[0] * k, a[1] + b[1] * k];

/**
 * Plan-view section line, BS 8888 style: heavy ends, thin chain line between,
 * arrows pointing in the viewing direction, the section letter at each arrow.
 * `scale` multiplies all symbol sizes (default sizes suit ~1:100 plans in mm).
 */
export function buildSectionMarker(
  section: Pick<Section, 'id' | 'label' | 'cut_plane'>,
  bounds: ModelBounds,
  scale = 1,
  layer: string = SECTION_MARKER_LAYER,
): DxfEntity[] {
  const { axis, offset_mm: off, direction = 1, extent_mm } = section.cut_plane;
  const margin = 1500 * scale;
  const [lo, hi] = extent_mm
    ? [Math.min(...extent_mm), Math.max(...extent_mm)]
    : axis === 'x'
      ? [bounds.minY - margin, bounds.maxY + margin]
      : [bounds.minX - margin, bounds.maxX + margin];

  const at = (t: number): V2 => (axis === 'x' ? [off, t] : [t, off]);
  const view: V2 = axis === 'x' ? [direction, 0] : [0, direction];
  const perp: V2 = [-view[1], view[0]];
  const endLen = Math.min(1200 * scale, (hi - lo) / 3);
  const shaft = 800 * scale;
  const head = 250 * scale;
  const halfHead = 100 * scale;
  const id = section.id;

  const line = (a: V2, b: V2, lineweight: number, extra: Record<string, unknown> = {}): DxfEntity => ({
    type: 'LINE', layer, color: 7, lineweight, start: a, end: b, section_id: id, ...extra,
  });

  const out: DxfEntity[] = [
    line(at(lo), at(lo + endLen), 70),
    line(at(hi - endLen), at(hi), 70),
    line(at(lo + endLen), at(hi - endLen), 18, { linetype: 'DASHDOT' }),
  ];

  for (const t of [lo, hi]) {
    const base = at(t);
    const tip = add(base, view, shaft);
    out.push(line(base, tip, 50));
    out.push({
      type: 'HATCH', layer, color: 7, lineweight: 13, solid_fill: true, pattern_name: 'SOLID', section_id: id,
      paths: [[tip, add(add(tip, view, head), perp, halfHead), add(add(tip, view, head), perp, -halfHead)]],
    });
    out.push({
      type: 'TEXT', layer, color: 7, lineweight: 25, text: endLetter(section.label), height: 300 * scale,
      halign: 'center', position: add(tip, view, head + 350 * scale), section_id: id,
    });
  }
  return out;
}

/** Title block under the elevation: "SECTION A-A" with an underline and the cut-plane note. */
export function buildSectionTitle(
  section: Pick<Section, 'id' | 'label' | 'cut_plane'>,
  bounds: SectionBounds | null,
  layer: string,
): DxfEntity[] {
  const b = bounds ?? { min_u: 0, min_v: 0, max_u: 0, max_v: 0 };
  const cx = (b.min_u + b.max_u) / 2;
  const y = b.min_v - 1500;
  const { axis, offset_mm, direction = 1 } = section.cut_plane;
  const width = Math.max(b.max_u - b.min_u, 4000);
  return [
    { type: 'TEXT', layer, color: 7, lineweight: 35, text: displayLabel(section.label), height: 250,
      halign: 'center', position: [cx, y] },
    { type: 'LINE', layer, color: 7, lineweight: 50, start: [cx - width / 2, y - 120], end: [cx + width / 2, y - 120] },
    { type: 'TEXT', layer, color: 8, lineweight: 18, text: `Cut at ${axis} = ${offset_mm} mm, looking ${direction > 0 ? '+' : '-'}${axis}`,
      height: 120, halign: 'center', position: [cx, y - 450] },
  ];
}

import type { DimStyle } from './bim-contract';
export const DEF_STYLE = 'ISO-25', DEF_SCALE = 50;
const S = (o: Partial<DimStyle> & { name: string }): DimStyle => ({ textHeightMm: 2.5, arrowSizeMm: 2.5, arrow: 'closed', extOffsetMm: 1, extExtendMm: 1.25, baselineSpacingMm: 7, textGapMm: 0.7, precision: 0, unitsDisplay: 'mm', suffix: '', color: '#1a9850', lineweight: 0.18, ...o });
export const DIM_STYLES: Readonly<Record<string, DimStyle>> = {
  'ISO-25': S({ name: 'ISO-25' }),
  'ARCH-TICK': S({ name: 'ARCH-TICK', arrow: 'tick', arrowSizeMm: 2, extOffsetMm: 2, extExtendMm: 2, baselineSpacingMm: 8 }),
  'METRIC-M': S({ name: 'METRIC-M', unitsDisplay: 'm', precision: 3, textHeightMm: 3, arrowSizeMm: 3, extOffsetMm: 1.5, extExtendMm: 1.5, baselineSpacingMm: 8, textGapMm: 1 }),
};
export interface ResolvedStyle { style: DimStyle; scale: number; text: number; arrow: number; extOffset: number; extExtend: number; spacing: number; gap: number }
export function resolveStyle(name: string, scale: number): ResolvedStyle {
  const style = DIM_STYLES[name] ?? DIM_STYLES[DEF_STYLE], sc = Number.isFinite(scale) && scale > 0 ? scale : 1, m = (x: number) => x / 1000 * sc;
  return { style, scale: sc, text: m(style.textHeightMm), arrow: m(style.arrowSizeMm), extOffset: m(style.extOffsetMm), extExtend: m(style.extExtendMm), spacing: m(style.baselineSpacingMm), gap: m(style.textGapMm) };
}
export function formatLength(v: number, s: DimStyle): string {
  const x = Math.abs(v) * (s.unitsDisplay === 'mm' ? 1000 : 1);
  return Number.isFinite(x) ? x.toFixed(Math.max(0, Math.min(8, s.precision))) + s.suffix : '?';
}
export function formatAngle(r: number): string {
  const d = Math.abs(r) * 180 / Math.PI;
  return Number.isFinite(d) ? `${+d.toFixed(2)}°` : '?';
}
/** Pure helpers for ElevationView: types, labels and dimension geometry. */

export interface LineEntity {
  type: 'LINE'; layer: string; start: number[]; end: number[];
  lineweight: number; linetype: string; role: string;
}
export interface TextEntity {
  type: 'TEXT'; layer: string; insert: number[]; height: number; text: string; role: string;
  rotation?: number;
}
export type DxfEntity = LineEntity | TextEntity;

export interface StoreyLine { y_mm: number; label: string }
export interface Opening {
  id: string; kind: 'door' | 'window';
  width_mm: number; height_mm: number; sill_mm: number; head_mm: number;
  x0_mm: number; x1_mm: number; y0_mm: number; y1_mm: number;
}
export interface ElevationResponse {
  elevation_entities: DxfEntity[]; storey_lines: StoreyLine[]; openings: Opening[];
}

/** Implement this over your MLightCAD instance. */
export interface CadViewport {
  /** Create the layer if needed and remove everything on it. */
  resetLayer(layer: string): void;
  addEntities(layer: string, entities: DxfEntity[]): void;
}

const CARDINALS: Record<number, string> = { 0: 'NORTH', 90: 'EAST', 180: 'SOUTH', 270: 'WEST' };
const norm = (deg: number) => ((deg % 360) + 360) % 360;

/** Must match layer_name() in elevation.py. */
export function layerName(deg: number): string {
  const d = norm(deg);
  return `ELEVATION_${CARDINALS[d] ?? String(d).replace('.', '_')}`;
}

export function elevationLabel(deg: number): string {
  const d = norm(deg);
  return CARDINALS[d] ? `${CARDINALS[d]} ELEVATION` : `ELEVATION ${d}°`;
}

export const drawingTitle = (deg: number, scale: number) => `${elevationLabel(deg)} 1:${scale}`;

const line = (layer: string, x0: number, y0: number, x1: number, y1: number): DxfEntity => ({
  type: 'LINE', layer, start: [x0, y0, 0], end: [x1, y1, 0],
  lineweight: 18, linetype: 'CONTINUOUS', role: 'dimension',
});
const text = (layer: string, x: number, y: number, value: string, rotation = 0): DxfEntity => ({
  type: 'TEXT', layer, insert: [x, y, 0], height: 180, text: value, role: 'dimension', rotation,
});

/** Chain dimension between successive storey lines, left of the building. */
export function storeyDimensions(storeys: StoreyLine[], layer: string): DxfEntity[] {
  const ys = [...new Set(storeys.map((s) => s.y_mm))].sort((a, b) => a - b);
  const x = -1500;
  return ys.slice(1).flatMap((y1, i) => {
    const y0 = ys[i];
    return [
      line(layer, x, y0, x, y1),
      line(layer, x - 100, y0, x + 100, y0),
      line(layer, x - 100, y1, x + 100, y1),
      text(layer, x - 150, (y0 + y1) / 2, String(Math.round(y1 - y0)), 90),
    ];
  });
}

export function openingLabels(openings: Opening[], layer: string): DxfEntity[] {
  return openings.flatMap((o) => [
    text(layer, o.x0_mm, o.y1_mm + 80,
      `${o.kind === 'door' ? 'D' : 'W'} ${o.width_mm} x ${o.height_mm}`),
    text(layer, o.x0_mm, o.y0_mm - 260, `SILL ${o.sill_mm} / HEAD ${o.head_mm}`),
  ]);
}

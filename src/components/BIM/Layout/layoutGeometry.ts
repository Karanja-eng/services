// All units are paper millimetres, origin top-left of the sheet.
// backend/routes/export_layout.py mirrors SHEETS, margins, title block and LABEL_H.
export const SHEETS = {
  A0: { w: 1189, h: 841 },
  A1: { w: 841, h: 594 },
  A2: { w: 594, h: 420 },
} as const;
export type SheetSize = keyof typeof SHEETS;

export const MARGIN = 10;
export const BINDING_MARGIN = 25;
export const TITLE_BLOCK = { w: 180, h: 50 };
export const GRID = 10;
export const LABEL_H = 10; // strip under the drawing for "NAME 1:100"
export const PAD = 5;

export type ViewType = 'floorPlan' | 'section' | 'elevation' | 'detail';
export interface ViewRef {
  viewId: string;
  viewType: ViewType;
  name: string;
  /** Real-world size of the view in mm. */
  extent: { width: number; height: number };
}
export interface Rect { x: number; y: number; w: number; h: number }
export interface Frame extends ViewRef, Rect { id: string; scale: number }

export const scalesFor = (t: ViewType): number[] =>
  t === 'detail' ? [5, 10, 20, 25, 50, 100] : [50, 100, 200, 500];
export const defaultScale = (t: ViewType) => (t === 'detail' ? 20 : 100);

export const snap = (v: number) => Math.round(v / GRID) * GRID;
const up = (v: number) => Math.ceil(v / GRID - 1e-9) * GRID;
const down = (v: number) => Math.floor(v / GRID + 1e-9) * GRID;

export const sizeAtScale = (e: ViewRef['extent'], scale: number) => ({
  w: up(e.width / scale + 2 * PAD),
  h: up(e.height / scale + 2 * PAD + LABEL_H),
});

/** Most detailed standard scale at which the view fits inside w × h, or null. */
export function scaleForFrame(v: ViewRef, w: number, h: number): number | null {
  return scalesFor(v.viewType).find((s) => {
    const n = sizeAtScale(v.extent, s);
    return n.w <= w && n.h <= h;
  }) ?? null;
}

export function drawableArea(size: SheetSize) {
  const { w, h } = SHEETS[size];
  return { left: BINDING_MARGIN, top: MARGIN, right: w - MARGIN, bottom: h - MARGIN };
}
export function titleBlockRect(size: SheetSize): Rect {
  const a = drawableArea(size);
  return { x: a.right - TITLE_BLOCK.w, y: a.bottom - TITLE_BLOCK.h, ...TITLE_BLOCK };
}
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Snap to grid, keep inside the border and off the title block. Null if impossible. */
export function placeRect(size: SheetSize, r: Rect): Rect | null {
  const a = drawableArea(size);
  const minX = up(a.left), minY = up(a.top);
  const maxX = down(a.right - r.w), maxY = down(a.bottom - r.h);
  if (maxX < minX || maxY < minY) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  const out = { ...r, x: clamp(snap(r.x), minX, maxX), y: clamp(snap(r.y), minY, maxY) };
  const tb = titleBlockRect(size);
  if (!overlaps(out, tb)) return out;
  const above = down(tb.y - r.h);
  if (above >= minY) return { ...out, y: above };
  const leftOf = down(tb.x - r.w);
  return leftOf >= minX ? { ...out, x: leftOf } : null;
}

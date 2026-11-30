import { useMemo } from 'react';

export const DEFAULT_GRID = { spacingX: 6, spacingY: 6, originX: 0, originY: 0, snap: true };

/** Fill in defaults and reject non-positive spacings. */
export function normalizeGrid(g) {
  const sx = Number(g?.spacingX);
  const sy = Number(g?.spacingY);
  const ox = Number(g?.originX);
  const oy = Number(g?.originY);
  return {
    spacingX: sx > 0 ? sx : DEFAULT_GRID.spacingX,
    spacingY: sy > 0 ? sy : DEFAULT_GRID.spacingY,
    originX: Number.isFinite(ox) ? ox : 0,
    originY: Number.isFinite(oy) ? oy : 0,
    snap: g?.snap !== false,
  };
}

/**
 * useGridSnap
 *
 * Snap helpers derived from ws.grid = { spacingX, spacingY, originX, originY, snap }.
 * Every helper takes a world point {x, y} and an optional `free` flag (for example
 * while Alt is held) that bypasses snapping. When grid.snap is false nothing snaps.
 *
 *   snapPoint(p, free)                nearest grid intersection
 *   snapCell(p, free)                 centre of the grid cell containing p
 *   snapEdge(p, free)                 nearest cell-edge midpoint, with the
 *                                     orientation {rotation, length} of that edge
 *   snapCenter(type, rotation, p, free)
 *                                     snap an element centre by element type:
 *                                     column/footing -> intersection,
 *                                     slab -> cell centre,
 *                                     beam/wall -> edge midpoint along its axis
 */
export default function useGridSnap(rawGrid) {
  const sx = rawGrid?.spacingX;
  const sy = rawGrid?.spacingY;
  const ox = rawGrid?.originX;
  const oy = rawGrid?.originY;
  const snapFlag = rawGrid?.snap;

  return useMemo(() => {
    const grid = normalizeGrid({ spacingX: sx, spacingY: sy, originX: ox, originY: oy, snap: snapFlag });
    const { spacingX, spacingY, originX, originY } = grid;

    const lineX = (v) => originX + Math.round((v - originX) / spacingX) * spacingX;
    const lineY = (v) => originY + Math.round((v - originY) / spacingY) * spacingY;
    const cellX = (v) => originX + (Math.floor((v - originX) / spacingX) + 0.5) * spacingX;
    const cellY = (v) => originY + (Math.floor((v - originY) / spacingY) + 0.5) * spacingY;
    const active = (free) => grid.snap && !free;

    const snapPoint = (p, free = false) => (active(free) ? { x: lineX(p.x), y: lineY(p.y) } : { x: p.x, y: p.y });

    const snapCell = (p, free = false) => (active(free) ? { x: cellX(p.x), y: cellY(p.y) } : { x: p.x, y: p.y });

    const snapEdge = (p, free = false) => {
      if (!active(free)) return { x: p.x, y: p.y, rotation: 0, length: spacingX };
      const h = { x: cellX(p.x), y: lineY(p.y) };
      const v = { x: lineX(p.x), y: cellY(p.y) };
      const dh = (p.x - h.x) ** 2 + (p.y - h.y) ** 2;
      const dv = (p.x - v.x) ** 2 + (p.y - v.y) ** 2;
      return dh <= dv
        ? { x: h.x, y: h.y, rotation: 0, length: spacingX }
        : { x: v.x, y: v.y, rotation: 90, length: spacingY };
    };

    const snapCenter = (type, rotation, p, free = false) => {
      if (!active(free)) return { x: p.x, y: p.y };
      if (type === 'slab') return snapCell(p);
      if (type === 'beam' || type === 'wall') {
        const r = ((((Number(rotation) || 0) % 180) + 180) % 180);
        if (r === 0) return { x: cellX(p.x), y: lineY(p.y) };
        if (r === 90) return { x: lineX(p.x), y: cellY(p.y) };
        return snapPoint(p);
      }
      return snapPoint(p);
    };

    return { grid, snapPoint, snapCell, snapEdge, snapCenter };
  }, [sx, sy, ox, oy, snapFlag]);
}

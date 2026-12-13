import type { BIMModel, Id, Polygon, SiteFootprint, SlabElement, Vec2, WallElement } from './bim-contract';
import { ensureCCW, polyArea, polygonBoolean } from './geom-poly';

export interface FootprintTransform {
  origin?: { e: number; n: number };
  rotationDeg: number;
  modelOrigin?: Vec2;
}

/** Transform a local BIM model point { x, y } into site coordinates { e, n }. */
export function modelToSite(pt: Vec2, fp: FootprintTransform): { e: number; n: number } {
  const ox = fp.modelOrigin?.x ?? 0;
  const oy = fp.modelOrigin?.y ?? 0;
  const se = fp.origin?.e ?? 0;
  const sn = fp.origin?.n ?? 0;
  const theta = (fp.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const dx = pt.x - ox;
  const dy = pt.y - oy;
  return {
    e: se + dx * cos - dy * sin,
    n: sn + dx * sin + dy * cos,
  };
}

/** Inverse transform: site coordinates { e, n } into local BIM model { x, y }. */
export function siteToModel(pt: { e: number; n: number }, fp: FootprintTransform): Vec2 {
  const ox = fp.modelOrigin?.x ?? 0;
  const oy = fp.modelOrigin?.y ?? 0;
  const se = fp.origin?.e ?? 0;
  const sn = fp.origin?.n ?? 0;
  const theta = (fp.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const de = pt.e - se;
  const dn = pt.n - sn;
  return {
    x: ox + de * cos + dn * sin,
    y: oy - de * sin + dn * cos,
  };
}

export function modelPolygonToSite(poly: ReadonlyArray<Vec2>, fp: FootprintTransform): Vec2[] {
  return poly.map(p => {
    const s = modelToSite(p, fp);
    return { x: s.e, y: s.n };
  });
}

export function sitePolygonToModel(poly: ReadonlyArray<{ e: number; n: number }>, fp: FootprintTransform): Vec2[] {
  return poly.map(p => siteToModel(p, fp));
}

/**
 * Derive a ground-floor building footprint polygon (in model coordinates) from
 * existing slabs or walls on `storeyId` (defaults to ground storey).
 */
export function footprintFromModel(model: BIMModel, storeyId?: Id): Vec2[] {
  const targetStoreyId =
    storeyId ??
    model.storeys.find(s => s.elevation === 0)?.id ??
    model.storeys[0]?.id;

  const slabs = model.elements.filter(
    (e): e is SlabElement => e.kind === 'slab' && (!targetStoreyId || e.storeyId === targetStoreyId),
  );

  if (slabs.length > 0) {
    const polys: Polygon[] = slabs
      .filter(s => s.boundary.length >= 3)
      .map(s => ({ outer: ensureCCW(s.boundary), holes: [] }));
    if (polys.length === 1) return polys[0]!.outer;
    if (polys.length > 1) {
      const unioned = polygonBoolean(polys, [], 'union');
      if (unioned.length > 0) {
        unioned.sort((a, b) => Math.abs(polyArea(b.outer)) - Math.abs(polyArea(a.outer)));
        return unioned[0]!.outer;
      }
    }
  }

  // Fallback: bounding box of walls on the target storey
  const walls = model.elements.filter(
    (e): e is WallElement => e.kind === 'wall' && (!targetStoreyId || e.storeyId === targetStoreyId),
  );
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const w of walls) {
    const pad = (w.thickness || 0.2) * 0.5;
    for (const p of w.path) {
      if (p.x - pad < minX) minX = p.x - pad;
      if (p.y - pad < minY) minY = p.y - pad;
      if (p.x + pad > maxX) maxX = p.x + pad;
      if (p.y + pad > maxY) maxY = p.y + pad;
    }
  }
  if (minX < maxX && minY < maxY) {
    return [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
  }
  return [];
}

/** Return the footprint polygon in site { x: e, y: n } coordinates. */
export function footprintSitePolygon(fp: SiteFootprint): Vec2[] {
  if (!fp.origin && !fp.modelOrigin && fp.rotationDeg === 0) return fp.polygon;
  return modelPolygonToSite(fp.polygon, fp);
}

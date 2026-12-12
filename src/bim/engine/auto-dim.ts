// Auto-dimensioning helpers for rooms and storeys (supports dim-test.ts)
import type { BIMElement, BIMModel, DoorElement, DrawEntity, SpaceElement, Vec2, WallElement, WindowElement } from './bim-contract';
import { dist2, bounds2 } from './geom-core';
import { makeLinear } from './dim-engine';

export interface AutoDimOptions {
  sides?: Array<'bottom' | 'top' | 'left' | 'right'>;
  scale?: number;
}

export function autoDimensionRoom(model: BIMModel, spaceId: string, opts: AutoDimOptions = {}): DrawEntity[] {
  const sp = model.elements.find((e): e is SpaceElement => e.id === spaceId && e.kind === 'space');
  if (!sp || sp.boundary.length < 3) return [];
  const b = bounds2(sp.boundary);
  const w = b.max.x - b.min.x;
  const h = b.max.y - b.min.y;
  const scale = opts.scale ?? 50;
  const out: DrawEntity[] = [];
  if (w > 1e-3) {
    const d1 = makeLinear({ x: b.min.x, y: b.min.y }, { x: b.max.x, y: b.min.y }, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 - 0.3 }, 'horizontal', 0, { scale });
    d1.id = `room:${spaceId}:w`;
    out.push(d1);
  }
  if (h > 1e-3) {
    const d2 = makeLinear({ x: b.min.x, y: b.min.y }, { x: b.min.x, y: b.max.y }, { x: (b.min.x + b.max.x) / 2 - 0.3, y: (b.min.y + b.max.y) / 2 }, 'vertical', 0, { scale });
    d2.id = `room:${spaceId}:h`;
    out.push(d2);
  }
  return out;
}

export function autoDimensionStorey(model: BIMModel, storeyId: string, opts: AutoDimOptions = {}): DrawEntity[] {
  const walls = model.elements.filter((e): e is WallElement => e.kind === 'wall' && e.storeyId === storeyId);
  const openings = model.elements.filter((e): e is DoorElement | WindowElement => (e.kind === 'door' || e.kind === 'window') && e.storeyId === storeyId);
  if (!walls.length) return [];
  const pts: Vec2[] = walls.flatMap(w => w.path);
  const b = bounds2(pts);
  const maxT = Math.max(...walls.map(w => w.thickness), 0.2);
  const sides = opts.sides ?? ['bottom'];
  const scale = opts.scale ?? 50;
  const out: DrawEntity[] = [];

  if (sides.includes('bottom')) {
    const minX = b.min.x - maxT / 2;
    const maxX = b.max.x + maxT / 2;
    const y = b.min.y - maxT / 2;
    // Find bottom-side openings
    const bottomOps = openings
      .filter(op => {
        const host = walls.find(w => w.id === op.hostWallId);
        if (!host || host.path.length < 2) return false;
        return Math.abs(host.path[0]!.y - b.min.y) < 0.05 && Math.abs(host.path[1]!.y - b.min.y) < 0.05;
      })
      .map(op => {
        const host = walls.find(w => w.id === op.hostWallId)!;
        const p0 = host.path[0]!;
        const p1 = host.path[1]!;
        const dir = p1.x >= p0.x ? 1 : -1;
        const cx = p0.x + dir * op.distance;
        return { op, x0: cx - op.width / 2, x1: cx + op.width / 2 };
      })
      .sort((a, c) => a.x0 - c.x0);

    const xs: number[] = [minX, minX + maxT];
    for (const o of bottomOps) {
      if (o.x0 > xs[xs.length - 1]! + 1e-4) xs.push(o.x0);
      if (o.x1 > xs[xs.length - 1]! + 1e-4) xs.push(o.x1);
    }
    if (maxX - maxT > xs[xs.length - 1]! + 1e-4) xs.push(maxX - maxT);
    if (maxX > xs[xs.length - 1]! + 1e-4) xs.push(maxX);

    for (let i = 0; i < xs.length - 1; i++) {
      const d = makeLinear({ x: xs[i]!, y }, { x: xs[i + 1]!, y }, { x: (xs[i]! + xs[i + 1]!) / 2, y: y - 0.6 }, 'horizontal', 0, { scale });
      d.id = `dim:${storeyId}:bottom:1:${i}`;
      out.push(d);
    }
    const overall = makeLinear({ x: minX, y }, { x: maxX, y }, { x: (minX + maxX) / 2, y: y - 1.2 }, 'horizontal', 0, { scale });
    overall.id = `dim:${storeyId}:bottom:2:0`;
    out.push(overall);

    for (const o of bottomOps) {
      const d = makeLinear({ x: o.x0, y: b.min.y - maxT / 2 }, { x: o.x0, y: b.min.y + maxT / 2 }, { x: o.x0 - 0.4, y: b.min.y }, 'vertical', 0, { scale });
      d.id = `dim:${storeyId}:th:${o.op.id}`;
      out.push(d);
    }
  }
  return out;
}

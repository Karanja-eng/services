import { AcDbLayerTableRecord, AcDbLine, AcDbPolyline, AcGePoint2d, AcGePoint3d } from '@mlightcad/data-model';
import { acapRunDatabaseEdit } from '../interop/compat/cadSimpleViewer';
import { Commands, newId } from '../../bim/engine/bim-store';
import type {
  BIMElement,
  BIMModel,
  BIMStoreAPI,
  BeamElement,
  ColumnElement,
  DoorElement,
  Id,
  RoofElement,
  SlabElement,
  SpaceElement,
  StairElement,
  Vec2,
  WallElement,
  WindowElement,
} from '../../bim/engine/bim-contract';

const LAYER_BY_KIND: Record<string, string> = {
  column: 'S-COLS',
  beam: 'S-BEAM',
  wall: 'A-WALL',
  slab: 'S-SLAB',
  grid: 'S-GRID',
  door: 'A-DOOR',
  window: 'A-GLAZ',
  stair: 'A-STAI',
  roof: 'A-ROOF',
  space: 'A-AREA',
};

function ensureLayer(db: any, name: string): void {
  try {
    const lt = db?.tables?.layerTable;
    if (!lt || lt.has?.(name)) return;
    const rec = new AcDbLayerTableRecord();
    rec.name = name;
    lt.add?.(rec);
  } catch {
    /* layer table may already contain name */
  }
}

function makeClosedPolyline(pts: Vec2[], layer: string): AcDbPolyline {
  const pl = new AcDbPolyline();
  pts.forEach((p, idx) => {
    pl.addVertexAt(idx, new AcGePoint2d(p.x, p.y));
  });
  pl.closed = true;
  pl.layer = layer;
  return pl;
}

function rectCorners(cx: number, cy: number, w: number, d: number, rotRad = 0): Vec2[] {
  const hw = w / 2;
  const hd = d / 2;
  const c = Math.cos(rotRad);
  const s = Math.sin(rotRad);
  const local: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return local.map(([lx, ly]) => ({
    x: cx + lx * c - ly * s,
    y: cy + lx * s + ly * c,
  }));
}

function stripOutline(a: Vec2, b: Vec2, width: number): Vec2[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (width / 2);
  const ny = (dx / len) * (width / 2);
  return [
    { x: a.x + nx, y: a.y + ny },
    { x: b.x + nx, y: b.y + ny },
    { x: b.x - nx, y: b.y - ny },
    { x: a.x - nx, y: a.y - ny },
  ];
}

export function elementOutline(el: BIMElement): Vec2[] | null {
  switch (el.kind) {
    case 'column': {
      const c = el as ColumnElement;
      return rectCorners(c.position.x, c.position.y, c.width || 0.3, c.depth || 0.3, ((c.rotation || 0) * Math.PI) / 180);
    }
    case 'beam': {
      const b = el as BeamElement;
      return stripOutline(b.start, b.end, b.width || 0.25);
    }
    case 'wall': {
      const w = el as WallElement;
      if (w.path.length < 2) return null;
      return stripOutline(w.path[0]!, w.path[w.path.length - 1]!, w.thickness || 0.2);
    }
    case 'slab':
    case 'roof':
    case 'space': {
      const poly = (el as SlabElement | RoofElement | SpaceElement).boundary;
      return poly && poly.length >= 3 ? poly : null;
    }
    case 'door':
    case 'window': {
      const op = el as DoorElement | WindowElement;
      return rectCorners(op.position.x, op.position.y, op.width || 0.9, op.kind === 'door' ? 0.15 : 0.12, ((op.rotation || 0) * Math.PI) / 180);
    }
    case 'stair': {
      const st = el as StairElement;
      const run = (st.risers || 14) * (st.treadDepth || 0.28);
      return rectCorners(st.origin.x + run / 2, st.origin.y + (st.width || 1.1) / 2, run, st.width || 1.1, ((st.rotation || 0) * Math.PI) / 180);
    }
    default:
      return null;
  }
}

export function readPolylineVertices(pl: AcDbPolyline): Vec2[] {
  const pts: Vec2[] = [];
  const count = (pl as any).numberOfVertices ?? 0;
  for (let i = 0; i < count; i++) {
    const pt = (pl as any).getPoint2dAt?.(i);
    if (pt) pts.push({ x: pt.x, y: pt.y });
  }
  return pts;
}

export class BimCadSync {
  private handleToElement = new Map<string, Id>();
  private elementToHandles = new Map<Id, string[]>();
  private syncing = false;

  constructor(
    private readonly manager: any,
    private readonly store: BIMStoreAPI,
    private readonly onNotice?: (msg: string) => void,
  ) {}

  getHandleMap(): Map<string, Id> {
    return this.handleToElement;
  }

  private clearLinkedEntities(db: any, view: any, onlyElementIds?: Set<Id>): void {
    const modelSpace = db?.tables?.blockTable?.modelSpace;
    if (!modelSpace) return;
    const toErase: any[] = [];
    for (const ent of modelSpace.newIterator()) {
      const handle = String(ent.handle ?? ent.objectId ?? '');
      const elId = this.handleToElement.get(handle);
      if (!elId) continue;
      if (onlyElementIds && !onlyElementIds.has(elId)) continue;
      toErase.push({ ent, handle, elId });
    }
    for (const { ent, handle, elId } of toErase) {
      try {
        ent.erase?.();
        view?.removeEntity?.(ent);
      } catch {
        /* ignore */
      }
      this.handleToElement.delete(handle);
      this.elementToHandles.delete(elId);
    }
  }

  private drawElement(db: any, view: any, el: BIMElement): void {
    const outline = elementOutline(el);
    if (!outline || outline.length < 3) return;
    const layer = LAYER_BY_KIND[el.kind] ?? el.layer ?? '0';
    ensureLayer(db, layer);
    const pl = makeClosedPolyline(outline, layer);
    db.tables.blockTable.modelSpace.appendEntity(pl);
    view?.addEntity?.(pl);
    const handle = String((pl as any).handle ?? (pl as any).objectId ?? '');
    if (handle) {
      this.handleToElement.set(handle, el.id);
      this.elementToHandles.set(el.id, [...(this.elementToHandles.get(el.id) ?? []), handle]);
    }
  }

  private drawGrids(db: any, view: any, model: BIMModel): void {
    const grids = model.site?.grids ?? [];
    if (!grids.length) return;
    ensureLayer(db, 'S-GRID');
    for (const g of grids) {
      const line = new AcDbLine(new AcGePoint3d(g.start.x, g.start.y, 0), new AcGePoint3d(g.end.x, g.end.y, 0));
      line.layer = 'S-GRID';
      db.tables.blockTable.modelSpace.appendEntity(line);
      view?.addEntity?.(line);
      const handle = String((line as any).handle ?? (line as any).objectId ?? '');
      if (handle) {
        this.handleToElement.set(handle, `grid:${g.id}`);
        this.elementToHandles.set(`grid:${g.id}`, [handle]);
      }
    }
  }

  /** Replace ONLY BIM-linked entities for the active storey; never touch imported/manual CAD lines. */
  project(storeyId: Id): void {
    const db = this.manager?.curDocument?.database;
    const view = this.manager?.curView;
    if (!db) return;
    const model = this.store.getModel();
    this.syncing = true;
    try {
      acapRunDatabaseEdit(db, 'BIM Project Storey', () => {
        this.clearLinkedEntities(db, view);
        for (const el of model.elements) {
          if (el.storeyId === storeyId) {
            this.drawElement(db, view, el);
          }
        }
        this.drawGrids(db, view, model);
      });
    } finally {
      this.syncing = false;
    }
  }

  /** Redraw only the specified elements on the current storey. */
  redrawElements(elementIds: Id[], storeyId: Id): void {
    if (this.syncing || !elementIds.length) return;
    const db = this.manager?.curDocument?.database;
    const view = this.manager?.curView;
    if (!db) return;
    const idSet = new Set(elementIds);
    const model = this.store.getModel();
    this.syncing = true;
    try {
      acapRunDatabaseEdit(db, 'BIM Redraw Elements', () => {
        this.clearLinkedEntities(db, view, idSet);
        for (const el of model.elements) {
          if (idSet.has(el.id) && el.storeyId === storeyId) {
            this.drawElement(db, view, el);
          }
        }
      });
    } finally {
      this.syncing = false;
    }
  }

  /** Listen to MLightCAD database events and sync back to BIMModel. */
  bindDatabaseEvents(getActiveStoreyId: () => Id): () => void {
    const db = this.manager?.curDocument?.database;
    const events = db?.events;
    if (!events) return () => {};

    const onModified = (args: any) => {
      if (this.syncing) return;
      const ent = args?.entity;
      if (!ent) return;
      const handle = String(ent.handle ?? ent.objectId ?? '');
      const elId = this.handleToElement.get(handle);
      if (!elId || elId.startsWith('grid:')) return;
      const el = this.store.getElement(elId);
      if (!el) return;

      if (!(ent instanceof AcDbPolyline) || !(ent as any).closed || ((ent as any).numberOfVertices ?? 0) < 3) {
        this.onNotice?.(`Edit broke outline of ${el.name}; restored from BIMModel.`);
        this.redrawElements([el.id], getActiveStoreyId());
        return;
      }

      const pts = readPolylineVertices(ent);
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;

      this.syncing = true;
      try {
        if (el.kind === 'column') {
          this.store.execute(Commands.updateElements([{ id: el.id, patch: { position: { x: cx, y: cy } } }], 'Move column in 2D'));
        } else if (el.kind === 'slab' || el.kind === 'roof' || el.kind === 'space') {
          this.store.execute(Commands.updateElements([{ id: el.id, patch: { boundary: pts } }], `Edit ${el.kind} in 2D`));
        } else if (el.kind === 'beam' && pts.length === 4) {
          const start = { x: (pts[0]!.x + pts[3]!.x) / 2, y: (pts[0]!.y + pts[3]!.y) / 2 };
          const end = { x: (pts[1]!.x + pts[2]!.x) / 2, y: (pts[1]!.y + pts[2]!.y) / 2 };
          this.store.execute(Commands.updateElements([{ id: el.id, patch: { start, end } }], 'Edit beam in 2D'));
        } else if (el.kind === 'wall' && pts.length === 4) {
          const p0 = { x: (pts[0]!.x + pts[3]!.x) / 2, y: (pts[0]!.y + pts[3]!.y) / 2 };
          const p1 = { x: (pts[1]!.x + pts[2]!.x) / 2, y: (pts[1]!.y + pts[2]!.y) / 2 };
          this.store.execute(Commands.updateElements([{ id: el.id, patch: { path: [p0, p1] } }], 'Edit wall in 2D'));
        }
      } finally {
        this.syncing = false;
      }
    };

    const onErased = (args: any) => {
      if (this.syncing) return;
      const ent = args?.entity;
      if (!ent) return;
      const handle = String(ent.handle ?? ent.objectId ?? '');
      const elId = this.handleToElement.get(handle);
      if (!elId || elId.startsWith('grid:')) return;
      this.handleToElement.delete(handle);
      this.elementToHandles.delete(elId);
      if (this.store.getElement(elId)) {
        this.syncing = true;
        try {
          this.store.execute(Commands.deleteElements([elId], 'Erase element in 2D'));
        } finally {
          this.syncing = false;
        }
      }
    };

    const onAppended = (args: any) => {
      if (this.syncing) return;
      const ent = args?.entity;
      if (!ent || !(ent instanceof AcDbPolyline) || !ent.closed) return;
      const handle = String(ent.handle ?? ent.objectId ?? '');
      if (this.handleToElement.has(handle)) return;
      const layer = String(ent.layer || '');
      const pts = readPolylineVertices(ent);
      if (pts.length < 3) return;
      const storeyId = getActiveStoreyId();
      if (layer === 'S-COLS') {
        const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        const id = newId('col');
        this.handleToElement.set(handle, id);
        this.elementToHandles.set(id, [handle]);
        this.syncing = true;
        try {
          this.store.execute(
            Commands.addElement(
              {
                id,
                kind: 'column',
                name: 'C1',
                discipline: 'structural',
                storeyId,
                layer: 'S-COLS',
                material: 'concrete',
                ifcClass: 'IfcColumn',
                props: {},
                confidence: 1,
                position: { x: cx, y: cy },
                shape: 'rect',
                width: 0.3,
                depth: 0.3,
                height: 3.0,
                rotation: 0,
              },
              'Copy column in 2D',
            ),
          );
        } finally {
          this.syncing = false;
        }
      }
    };

    events.entityModified?.addEventListener?.(onModified);
    events.entityErased?.addEventListener?.(onErased);
    events.entityAppended?.addEventListener?.(onAppended);

    return () => {
      events.entityModified?.removeEventListener?.(onModified);
      events.entityErased?.removeEventListener?.(onErased);
      events.entityAppended?.removeEventListener?.(onAppended);
    };
  }
}

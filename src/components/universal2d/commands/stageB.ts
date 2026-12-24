import {
  AcApDocManager,
  AcEdCommand,
  AcEdCommandStack,
  AcEdOpenMode,
} from '../../interop/compat/cadSimpleViewer';
import { Commands, newId } from '../../../bim/engine/bim-store';
import type { BIMStoreAPI, Id, Vec2 } from '../../../bim/engine/bim-contract';

async function promptPoint(message: string): Promise<Vec2 | null> {
  const editor = AcApDocManager.instance?.editor;
  if (!editor?.getPoint) return null;
  const res = await editor.getPoint({ message } as any);
  if (res?.status !== 0 && String(res?.status).toUpperCase() !== 'OK') return null;
  return res?.value ? { x: res.value.x, y: res.value.y } : null;
}

/** Stage B: S_WALL, S_SLAB, S_GRID */
export function registerStageBCommands(
  cmdStack: AcEdCommandStack,
  store: BIMStoreAPI,
  getStoreyId: () => Id,
  onSync: () => void,
): void {
  class SWallCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_WALL';
      this.localName = 'Structural Wall';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      while (true) {
        const p1 = await promptPoint('Specify wall start point (Esc to finish):');
        if (!p1) break;
        const p2 = await promptPoint('Specify wall end point:');
        if (!p2) break;
        store.execute(
          Commands.addElements(
            [{
              id: newId('wall'),
              kind: 'wall',
              name: `W-${store.getModel().elements.length + 1}`,
              discipline: 'architectural',
              storeyId: getStoreyId(),
              layer: 'A-WALL',
              material: 'masonry',
              ifcClass: 'IfcWall',
              props: {},
              confidence: 1,
              path: [p1, p2],
              closed: false,
              thickness: 0.2,
              height: 3.0,
              baseOffset: 0,
              justification: 'center',
              function: 'external',
              finishes: [],
            }],
            'Place wall',
          ),
        );
        onSync();
      }
    }
  }

  class SSlabCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_SLAB';
      this.localName = 'Structural Slab';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      const p1 = await promptPoint('Specify slab first corner (Esc to cancel):');
      if (!p1) return;
      const p2 = await promptPoint('Specify slab opposite corner:');
      if (!p2) return;
      const boundary: Vec2[] = [
        { x: p1.x, y: p1.y },
        { x: p2.x, y: p1.y },
        { x: p2.x, y: p2.y },
        { x: p1.x, y: p2.y },
      ];
      store.execute(
        Commands.addElements(
          [{
            id: newId('slab'),
            kind: 'slab',
            name: `S-${store.getModel().elements.length + 1}`,
            discipline: 'structural',
            storeyId: getStoreyId(),
            layer: 'S-SLAB',
            material: 'concrete',
            ifcClass: 'IfcSlab',
            props: {},
            confidence: 1,
            boundary,
            holes: [],
            thickness: 0.175,
            elevation: 0,
            slabType: 'suspended',
          }],
          'Place slab',
        ),
      );
      onSync();
    }
  }

  class SGridCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_GRID';
      this.localName = 'Structural Grid Line';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      while (true) {
        const p1 = await promptPoint('Specify grid start point (Esc to finish):');
        if (!p1) break;
        const p2 = await promptPoint('Specify grid end point:');
        if (!p2) break;
        const grids = store.getModel().site?.grids ?? [];
        const label = String(grids.length + 1);
        store.execute(
          Commands.updateSite(
            {
              grids: [...grids, { id: newId('grid'), label, start: p1, end: p2 }],
            },
            'Add structural grid line',
          ),
        );
        onSync();
      }
    }
  }

  cmdStack.addCommand('USER', 'S_WALL', 'S_WALL', new SWallCmd(), ['SWALL', 'WALL']);
  cmdStack.addCommand('USER', 'S_SLAB', 'S_SLAB', new SSlabCmd(), ['SSLAB', 'SLAB']);
  cmdStack.addCommand('USER', 'S_GRID', 'S_GRID', new SGridCmd(), ['SGRID', 'GRID']);
}

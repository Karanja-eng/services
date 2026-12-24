import {
  AcApDocManager,
  AcEdCommand,
  AcEdCommandStack,
  AcEdOpenMode,
} from '../../interop/compat/cadSimpleViewer';
import { Commands, newId } from '../../../bim/engine/bim-store';
import type { BIMStoreAPI, Id } from '../../../bim/engine/bim-contract';

async function promptPoint(message: string): Promise<{ x: number; y: number } | null> {
  const editor = AcApDocManager.instance?.editor;
  if (!editor?.getPoint) return null;
  const res = await editor.getPoint({ message } as any);
  if (res?.status !== 0 && String(res?.status).toUpperCase() !== 'OK') return null;
  return res?.value ? { x: res.value.x, y: res.value.y } : null;
}

/** Stage A: S_COLUMN & S_BEAM */
export function registerStageACommands(
  cmdStack: AcEdCommandStack,
  store: BIMStoreAPI,
  getStoreyId: () => Id,
  onSync: () => void,
): void {
  class SColumnCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_COLUMN';
      this.localName = 'Structural Column';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      while (true) {
        const pt = await promptPoint('Specify column center (Esc to finish):');
        if (!pt) break;
        store.execute(
          Commands.addElements(
            [{
              id: newId('col'),
              kind: 'column',
              name: `C-${store.getModel().elements.length + 1}`,
              discipline: 'structural',
              storeyId: getStoreyId(),
              layer: 'S-COLS',
              material: 'concrete',
              ifcClass: 'IfcColumn',
              props: {},
              confidence: 1,
              position: pt,
              shape: 'rect',
              width: 0.3,
              depth: 0.3,
              height: 3.0,
              rotation: 0,
            }],
            'Place column',
          ),
        );
        onSync();
      }
    }
  }

  class SBeamCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_BEAM';
      this.localName = 'Structural Beam';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      while (true) {
        const p1 = await promptPoint('Specify beam start point (Esc to finish):');
        if (!p1) break;
        const p2 = await promptPoint('Specify beam end point:');
        if (!p2) break;
        store.execute(
          Commands.addElements(
            [{
              id: newId('beam'),
              kind: 'beam',
              name: `B-${store.getModel().elements.length + 1}`,
              discipline: 'structural',
              storeyId: getStoreyId(),
              layer: 'S-BEAM',
              material: 'concrete',
              ifcClass: 'IfcBeam',
              props: {},
              confidence: 1,
              start: p1,
              end: p2,
              width: 0.25,
              depth: 0.5,
              elevation: 3.0,
            }],
            'Place beam',
          ),
        );
        onSync();
      }
    }
  }

  cmdStack.addCommand('USER', 'S_COLUMN', 'S_COLUMN', new SColumnCmd(), ['SCOL', 'COLUMN']);
  cmdStack.addCommand('USER', 'S_BEAM', 'S_BEAM', new SBeamCmd(), ['SBEAM', 'BEAM']);
}

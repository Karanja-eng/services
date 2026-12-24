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

/** Stage C: S_DOOR, S_WINDOW, S_STAIR, S_ROOF, S_SPACE, S_SECTION, S_ELEVATION */
export function registerStageCCommands(
  cmdStack: AcEdCommandStack,
  store: BIMStoreAPI,
  getStoreyId: () => Id,
  onSync: () => void,
): void {
  class SDoorCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_DOOR';
      this.localName = 'Place Door';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      const pt = await promptPoint('Specify door position:');
      if (!pt) return;
      store.execute(
        Commands.addElements(
          [{
            id: newId('door'),
            kind: 'door',
            name: 'D1',
            discipline: 'architectural',
            storeyId: getStoreyId(),
            layer: 'A-DOOR',
            material: 'timber',
            ifcClass: 'IfcDoor',
            props: {},
            confidence: 1,
            hostWallId: '',
            distance: 0,
            position: pt,
            rotation: 0,
            width: 0.9,
            height: 2.1,
            sillHeight: 0,
            frameWidth: 0.05,
            frameDepth: 0.15,
            swingSide: 1,
            hinge: 'left',
            familyId: 'door.single',
            operation: 'single',
          }],
          'Place door',
        ),
      );
      onSync();
    }
  }

  class SWindowCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_WINDOW';
      this.localName = 'Place Window';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      const pt = await promptPoint('Specify window position:');
      if (!pt) return;
      store.execute(
        Commands.addElements(
          [{
            id: newId('win'),
            kind: 'window',
            name: 'W1',
            discipline: 'architectural',
            storeyId: getStoreyId(),
            layer: 'A-GLAZ',
            material: 'glass',
            ifcClass: 'IfcWindow',
            props: {},
            confidence: 1,
            hostWallId: '',
            distance: 0,
            position: pt,
            rotation: 0,
            width: 1.2,
            height: 1.2,
            sillHeight: 0.9,
            frameWidth: 0.05,
            frameDepth: 0.12,
            familyId: 'window.casement',
            operation: 'casement',
          }],
          'Place window',
        ),
      );
      onSync();
    }
  }

  class SStairCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_STAIR';
      this.localName = 'Place Stair';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      const pt = await promptPoint('Specify stair origin:');
      if (!pt) return;
      store.execute(
        Commands.addElements(
          [{
            id: newId('stair'),
            kind: 'stair',
            name: 'Stair-1',
            discipline: 'architectural',
            storeyId: getStoreyId(),
            layer: 'A-STAI',
            material: 'concrete',
            ifcClass: 'IfcStair',
            props: {},
            confidence: 1,
            origin: pt,
            rotation: 0,
            width: 1.1,
            risers: 14,
            riserHeight: 0.175,
            treadDepth: 0.28,
            waist: 0.15,
            flightType: 'straight',
          }],
          'Place stair',
        ),
      );
      onSync();
    }
  }

  class SRoofCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_ROOF';
      this.localName = 'Place Roof';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      const p1 = await promptPoint('Specify roof first corner:');
      if (!p1) return;
      const p2 = await promptPoint('Specify roof opposite corner:');
      if (!p2) return;
      store.execute(
        Commands.addElements(
          [{
            id: newId('roof'),
            kind: 'roof',
            name: 'Roof-1',
            discipline: 'architectural',
            storeyId: getStoreyId(),
            layer: 'A-ROOF',
            material: 'steel',
            ifcClass: 'IfcRoof',
            props: {},
            confidence: 1,
            boundary: [p1, { x: p2.x, y: p1.y }, p2, { x: p1.x, y: p2.y }],
            holes: [],
            roofType: 'gable',
            pitchDeg: 25,
            overhang: 0.5,
            eaveElevation: 3.0,
            thickness: 0.15,
          }],
          'Place roof',
        ),
      );
      onSync();
    }
  }

  class SSpaceCmd extends AcEdCommand {
    constructor() {
      super();
      this.globalName = 'S_SPACE';
      this.localName = 'Place Space/Room';
      this.mode = AcEdOpenMode.Write;
    }
    async execute() {
      const p1 = await promptPoint('Specify room first corner:');
      if (!p1) return;
      const p2 = await promptPoint('Specify room opposite corner:');
      if (!p2) return;
      const area = Math.abs((p2.x - p1.x) * (p2.y - p1.y));
      store.execute(
        Commands.addElements(
          [{
            id: newId('space'),
            kind: 'space',
            name: 'Room',
            discipline: 'architectural',
            storeyId: getStoreyId(),
            layer: 'A-AREA',
            material: 'concrete',
            ifcClass: 'IfcSpace',
            props: {},
            confidence: 1,
            label: 'Room',
            number: '101',
            boundary: [p1, { x: p2.x, y: p1.y }, p2, { x: p1.x, y: p2.y }],
            holes: [],
            area,
            finishFloor: 'tiles',
          }],
          'Place space',
        ),
      );
      onSync();
    }
  }

  cmdStack.addCommand('USER', 'S_DOOR', 'S_DOOR', new SDoorCmd(), ['SDOOR', 'DOOR']);
  cmdStack.addCommand('USER', 'S_WINDOW', 'S_WINDOW', new SWindowCmd(), ['SWINDOW', 'WINDOW']);
  cmdStack.addCommand('USER', 'S_STAIR', 'S_STAIR', new SStairCmd(), ['SSTAIR', 'STAIR']);
  cmdStack.addCommand('USER', 'S_ROOF', 'S_ROOF', new SRoofCmd(), ['SROOF', 'ROOF']);
  cmdStack.addCommand('USER', 'S_SPACE', 'S_SPACE', new SSpaceCmd(), ['SSPACE', 'SPACE']);
}

import * as THREE from 'three';
import type { BIMModel, FurnitureElement, MepSegmentElement, MepSystem } from './engine/bim-contract';
import { createLayerGroupWrapper, type ViewportLayer } from './ViewportHost';

const SYSTEM_COLORS: Record<MepSystem, number> = {
  conduit: 0xeab308,
  cable_tray: 0xf59e0b,
  cold_water: 0x0ea5e9,
  hot_water: 0xef4444,
  drainage: 0x22c55e,
  storm: 0x10b981,
  vent: 0x84cc16,
  duct_supply: 0x6366f1,
  duct_return: 0x8b5cf6,
  duct_exhaust: 0xa855f7,
  fire_sprinkler: 0xdc2626,
  gas: 0xf97316,
};

export function createMepOverlayLayer(
  model: BIMModel,
  id = 'mode:mep',
  visible = false,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;

  const storeyElev = new Map(model.storeys.map((s) => [s.id, s.elevation]));

  for (const el of model.elements) {
    if (el.kind === 'mep_segment') {
      const seg = el as MepSegmentElement;
      if (seg.path.length < 2) continue;
      const color = SYSTEM_COLORS[seg.system] ?? 0x38bdf8;
      const pts = seg.path.map((p) => new THREE.Vector3(p.x, p.z, -p.y));
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color });
      const line = new THREE.Line(geom, mat);
      line.userData = { elementId: seg.id, system: seg.system };
      group.add(line);
    } else if (el.kind === 'mep_fixture') {
      const f = el as FurnitureElement;
      const z = (storeyElev.get(f.storeyId) ?? 0) + (f.z ?? f.baseOffset ?? 0);
      const color = f.familyId.startsWith('elec.') ? 0xeab308 : 0x0ea5e9;
      const geom = new THREE.BoxGeometry(f.width || 0.2, f.height || 0.2, f.depth || 0.2);
      const mat = new THREE.MeshBasicMaterial({ color });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(f.position.x, z, -f.position.y);
      mesh.userData = { elementId: f.id, familyId: f.familyId };
      group.add(mesh);
    }
  }

  return createLayerGroupWrapper(id, group, visible);
}

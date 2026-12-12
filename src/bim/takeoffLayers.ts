import * as THREE from 'three';
import type { BIMModel, DoorElement, SlabElement, SpaceElement, WallElement, WindowElement } from './engine/bim-contract';
import { createLayerGroupWrapper, type ViewportLayer } from './ViewportHost';
import { createMepOverlayLayer } from './mepLayer';

/**
 * Replaces orphaned takeoff2/Door_Window/DoorWindowScene.jsx:
 * Highlights door & window openings and schedule markers in the unified ViewportHost.
 */
export function createDoorWindowTradeLayer(model: BIMModel, visible = true): ViewportLayer {
  const group = new THREE.Group();
  group.name = 'trade:door_window';
  const storeyElev = new Map(model.storeys.map((s) => [s.id, s.elevation]));

  for (const el of model.elements) {
    if (el.kind !== 'door' && el.kind !== 'window') continue;
    const op = el as DoorElement | WindowElement;
    const zBase = storeyElev.get(op.storeyId) ?? 0;
    const geom = new THREE.BoxGeometry(op.width || 0.9, op.height || 2.1, op.frameDepth || 0.15);
    const mat = new THREE.MeshBasicMaterial({
      color: op.kind === 'door' ? 0x06b6d4 : 0x38bdf8,
      wireframe: true,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(op.position.x, zBase + op.sillHeight + (op.height || 2.1) / 2, -op.position.y);
    mesh.rotation.y = op.rotation || 0;
    mesh.userData = { elementId: op.id, kind: op.kind };
    group.add(mesh);
  }
  return createLayerGroupWrapper('trade:door_window', group, visible);
}

/**
 * Replaces orphaned takeoff2/Internal_Finishes/InternalFinishesScene.jsx:
 * Visualises space floor finishes & wall finish layers in TRADE mode.
 */
export function createInternalFinishesTradeLayer(model: BIMModel, visible = true): ViewportLayer {
  const group = new THREE.Group();
  group.name = 'trade:internal_finishes';
  const storeyElev = new Map(model.storeys.map((s) => [s.id, s.elevation]));

  for (const el of model.elements) {
    if (el.kind === 'space') {
      const sp = el as SpaceElement;
      if (sp.boundary.length < 3) continue;
      const z = (storeyElev.get(sp.storeyId) ?? 0) + 0.02;
      const shape = new THREE.Shape(sp.boundary.map((p) => new THREE.Vector2(p.x, p.y)));
      const geom = new THREE.ShapeGeometry(shape);
      geom.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ color: 0xec4899, side: THREE.DoubleSide, transparent: true, opacity: 0.35 });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.y = z;
      mesh.userData = { elementId: sp.id, kind: 'space' };
      group.add(mesh);
    } else if (el.kind === 'wall' && (el as WallElement).finishes.length > 0) {
      const w = el as WallElement;
      if (w.path.length < 2) continue;
      const z = (storeyElev.get(w.storeyId) ?? 0) + w.baseOffset + w.height / 2;
      const pts = w.path.map((p) => new THREE.Vector3(p.x, z, -p.y));
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: 0xf472b6 });
      group.add(new THREE.Line(geom, mat));
    }
  }
  return createLayerGroupWrapper('trade:internal_finishes', group, visible);
}

/**
 * Replaces orphaned takeoff2/SubStrucure_works/SubstructureScene.jsx:
 * Highlights below-ground elements (elevation < 0 or foundation slabs/retaining walls).
 */
export function createSubstructureTradeLayer(model: BIMModel, visible = true): ViewportLayer {
  const group = new THREE.Group();
  group.name = 'trade:substructure';
  const storeyElev = new Map(model.storeys.map((s) => [s.id, s.elevation]));

  for (const el of model.elements) {
    const zBase = storeyElev.get(el.storeyId) ?? 0;
    const isSub =
      zBase < 0 ||
      (el.kind === 'slab' && (el as SlabElement).slabType === 'foundation') ||
      (el.kind === 'wall' && (el as WallElement).function === 'retaining');
    if (!isSub) continue;

    if (el.kind === 'slab' && (el as SlabElement).boundary.length >= 3) {
      const s = el as SlabElement;
      const shape = new THREE.Shape(s.boundary.map((p) => new THREE.Vector2(p.x, p.y)));
      const geom = new THREE.ShapeGeometry(shape);
      geom.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ color: 0xa16207, side: THREE.DoubleSide, wireframe: true });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.y = zBase + (s.topZ ?? s.elevation ?? 0);
      mesh.userData = { elementId: s.id };
      group.add(mesh);
    }
  }
  return createLayerGroupWrapper('trade:substructure', group, visible);
}

/** Replaces orphaned takeoff2/Electrical_Plumbing/ElectricalPlumbingScene.jsx. */
export function createElectricalPlumbingTradeLayer(model: BIMModel, visible = true): ViewportLayer {
  return createMepOverlayLayer(model, 'trade:electrical_plumbing', visible);
}

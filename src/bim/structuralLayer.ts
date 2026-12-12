import * as THREE from 'three';
import type { BIMModel } from './engine/bim-contract';
import type { AnalyticalModel } from './AnalyticalModelBuilder';
import { getDesignSummary } from './StructuralBridge';
import { createLayerGroupWrapper, type ViewportLayer } from './ViewportHost';

function utilizationColor(u: number | null): number {
  if (u === null) return 0x64748b; // slate (not yet designed)
  if (u > 1.0) return 0xef4444; // red (overstressed)
  if (u > 0.75) return 0xf59e0b; // amber (high utilization)
  return 0x22c55e; // green (safe)
}

export function createStructuralOverlayLayer(
  model: BIMModel,
  analytical: AnalyticalModel,
  id = 'mode:structure',
  visible = false,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;

  const nodeMap = new Map(analytical.nodes.map((n) => [n.id, n]));
  const elMap = new Map(model.elements.map((e) => [e.id, e]));

  // Analytical members
  for (const m of analytical.members) {
    const a = nodeMap.get(m.startNodeId);
    const b = nodeMap.get(m.endNodeId);
    if (!a || !b) continue;
    const el = elMap.get(m.elementId);
    const design = el ? getDesignSummary(el) : null;
    const color = utilizationColor(design?.utilization ?? null);

    const geom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(a.x, a.z, -a.y),
      new THREE.Vector3(b.x, b.z, -b.y),
    ]);
    const mat = new THREE.LineBasicMaterial({ color });
    const line = new THREE.Line(geom, mat);
    line.userData = { elementId: m.elementId, memberId: m.id };
    group.add(line);
  }

  // Analytical nodes
  const nodeGeom = new THREE.SphereGeometry(0.08, 8, 8);
  const nodeMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  for (const n of analytical.nodes) {
    const mesh = new THREE.Mesh(nodeGeom, nodeMat);
    mesh.position.set(n.x, n.z, -n.y);
    mesh.userData = { nodeId: n.id };
    group.add(mesh);
  }

  // Supports
  const supGeom = new THREE.ConeGeometry(0.18, 0.25, 4);
  const supMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  for (const s of analytical.supports) {
    const n = nodeMap.get(s.nodeId);
    if (!n) continue;
    const cone = new THREE.Mesh(supGeom, supMat);
    cone.position.set(n.x, n.z - 0.14, -n.y);
    cone.userData = { supportNodeId: s.nodeId };
    group.add(cone);
  }

  return createLayerGroupWrapper(id, group, visible);
}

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

export interface StructuralOverlayOptions {
  deformed?: boolean;
  moment?: boolean;
  shear?: boolean;
  axial?: boolean;
}

export function createStructuralOverlayLayer(
  model: BIMModel,
  analytical: AnalyticalModel,
  id = 'mode:structure',
  visible = false,
  opts: StructuralOverlayOptions = {},
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;

  const nodeMap = new Map(analytical.nodes.map((n) => [n.id, n]));
  const elMap = new Map(model.elements.map((e) => [e.id, e]));

  // Analytical members + optional deformed / M / V / N overlays
  for (const m of analytical.members) {
    const a = nodeMap.get(m.startNodeId);
    const b = nodeMap.get(m.endNodeId);
    if (!a || !b) continue;
    const el = elMap.get(m.elementId);
    const design = el ? getDesignSummary(el) : null;
    const color = utilizationColor(design?.utilization ?? null);

    const pA = new THREE.Vector3(a.x, a.z, -a.y);
    const pB = new THREE.Vector3(b.x, b.z, -b.y);
    const geom = new THREE.BufferGeometry().setFromPoints([pA, pB]);
    const mat = new THREE.LineBasicMaterial({ color });
    const line = new THREE.Line(geom, mat);
    line.userData = { elementId: m.elementId, memberId: m.id };
    group.add(line);

    if (opts.deformed) {
      const pts: THREE.Vector3[] = [];
      const sag = m.kind === 'beam' ? 0.22 : 0.0;
      const sway = m.kind === 'column' ? 0.08 : 0.0;
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const base = new THREE.Vector3().lerpVectors(pA, pB, t);
        base.y -= sag * Math.sin(Math.PI * t);
        base.x += sway * t;
        pts.push(base);
      }
      const defGeom = new THREE.BufferGeometry().setFromPoints(pts);
      const defLine = new THREE.Line(defGeom, new THREE.LineBasicMaterial({ color: 0x38bdf8 }));
      group.add(defLine);
    }

    if (opts.moment && m.kind === 'beam') {
      const pts: THREE.Vector3[] = [pA.clone()];
      for (let i = 1; i < 10; i++) {
        const t = i / 10;
        const pt = new THREE.Vector3().lerpVectors(pA, pB, t);
        pt.y -= 0.45 * 4 * t * (1 - t);
        pts.push(pt);
      }
      pts.push(pB.clone());
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xf59e0b })));
    }

    if (opts.shear && m.kind === 'beam') {
      const sA = pA.clone();
      sA.y += 0.35;
      const sB = pB.clone();
      sB.y -= 0.35;
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([pA, sA, sB, pB]), new THREE.LineBasicMaterial({ color: 0x10b981 })));
    }

    if (opts.axial && m.kind === 'column') {
      const a0 = pA.clone().add(new THREE.Vector3(0.25, 0, 0));
      const a1 = pB.clone().add(new THREE.Vector3(0.25, 0, 0));
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([pA, a0, a1, pB]), new THREE.LineBasicMaterial({ color: 0xa855f7 })));
    }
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

export interface BuilderStructuralElement {
  id: string;
  type: string;
  position?: {
    x?: number;
    y?: number;
    z?: number;
    start?: { x: number; y: number; z: number };
    end?: { x: number; y: number; z: number };
  };
  properties?: {
    width?: number;
    depth?: number;
    height?: number;
    thickness?: number;
  };
}

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function createBuilderStructuralLayer(
  elements: BuilderStructuralElement[],
  id = 'mode:structure',
  visible = true,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;
  const steel = new THREE.MeshStandardMaterial({
    color: 0x718397,
    metalness: 0.62,
    roughness: 0.34,
  });
  const concrete = new THREE.MeshStandardMaterial({
    color: 0xc5c8ca,
    metalness: 0.02,
    roughness: 0.88,
  });
  const materials: Record<string, THREE.MeshStandardMaterial> = {
    column: steel,
    beam: steel,
    wall: concrete,
    slab: concrete,
  };

  for (const element of elements) {
    const material = materials[element.type];
    if (!material) continue;

    const props = element.properties ?? {};
    const position = element.position ?? {};
    let mesh: THREE.Mesh;
    if (element.type === 'column') {
      const height = positive(props.height, 3);
      const geometry = new THREE.BoxGeometry(
        positive(props.width, 0.3),
        height,
        positive(props.depth, 0.3),
      );
      mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        position.x ?? 0,
        (position.z ?? 0) + height / 2,
        -(position.y ?? 0),
      );
    } else if (element.type === 'slab') {
      const thickness = positive(props.thickness, 0.18);
      const geometry = new THREE.BoxGeometry(
        positive(props.width, 1),
        thickness,
        positive(props.depth, 1),
      );
      mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        position.x ?? 0,
        (position.z ?? 0) - thickness / 2,
        -(position.y ?? 0),
      );
    } else {
      const start = position.start;
      const end = position.end;
      if (!start || !end) continue;
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.hypot(dx, dy);
      if (length <= 0) continue;
      const isWall = element.type === 'wall';
      const height = isWall ? positive(props.height, 3) : positive(props.depth, 0.4);
      const width = isWall
        ? positive(props.thickness ?? props.width, 0.2)
        : positive(props.width, 0.3);
      const geometry = new THREE.BoxGeometry(length, height, width);
      mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        (start.x + end.x) / 2,
        (start.z + end.z) / 2 + (isWall ? height / 2 : 0),
        -(start.y + end.y) / 2,
      );
      mesh.rotation.y = Math.atan2(dy, dx);
    }

    mesh.userData = { elementId: element.id };
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry, 24),
      new THREE.LineBasicMaterial({
        color: 0x526170,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    edges.renderOrder = 2;
    mesh.add(edges);
    group.add(mesh);
  }

  return createLayerGroupWrapper(id, group, visible);
}

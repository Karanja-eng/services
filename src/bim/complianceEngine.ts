import * as THREE from 'three';
import type { BIMModel, DoorElement, Id, StairElement, WallElement } from './engine/bim-contract';
import { detectMepClashes } from './engine/mep-engine';
import { createLayerGroupWrapper, type ViewportLayer } from './ViewportHost';

export interface ComplianceFinding {
  id: string;
  category: 'clash' | 'code';
  severity: 'error' | 'warning';
  elementIds: Id[];
  message: string;
  source: string;
}

/**
 * Deterministic clash + Kenya Building Code / architectural checks.
 * Note: Code thresholds are flagged for engineer verification against site-specific NCA regs.
 */
export function runComplianceAndClashes(model: BIMModel): ComplianceFinding[] {
  const findings: ComplianceFinding[] = [];

  // 1. MEP vs Structural Clashes
  for (const c of detectMepClashes(model)) {
    findings.push({
      id: `clash_${c.mepId}_${c.structuralId}`,
      category: 'clash',
      severity: 'error',
      elementIds: [c.mepId, c.structuralId],
      message: `MEP segment ${c.mepId} clashes with structural element ${c.structuralId} (clearance ${c.clearanceM * 1000} mm)`,
      source: 'Geometry Clash Checker',
    });
  }

  // 2. Kenya Building Code / Architectural Checks (editable defaults, verify per project)
  for (const st of model.storeys) {
    if (st.height > 0 && st.height < 2.4) {
      findings.push({
        id: `code_height_${st.id}`,
        category: 'code',
        severity: 'warning',
        elementIds: [],
        message: `Storey "${st.name}" height ${st.height}m < 2.4m minimum habitable height (needs verification)`,
        source: 'Kenya Building Code',
      });
    }
  }

  for (const el of model.elements) {
    if (el.kind === 'door') {
      const d = el as DoorElement;
      if (d.width < 0.75) {
        findings.push({
          id: `code_door_${d.id}`,
          category: 'code',
          severity: 'warning',
          elementIds: [d.id],
          message: `Door ${d.id} clear width ${(d.width * 1000).toFixed(0)}mm < 750mm minimum (needs verification)`,
          source: 'Kenya Building Code',
        });
      }
    } else if (el.kind === 'stair') {
      const s = el as StairElement;
      if (s.width < 0.9) {
        findings.push({
          id: `code_stair_w_${s.id}`,
          category: 'code',
          severity: 'warning',
          elementIds: [s.id],
          message: `Stair ${s.id} width ${(s.width * 1000).toFixed(0)}mm < 900mm minimum (needs verification)`,
          source: 'Kenya Building Code',
        });
      }
      if (s.riserHeight > 0.19 || s.treadDepth < 0.22) {
        findings.push({
          id: `code_stair_rt_${s.id}`,
          category: 'code',
          severity: 'warning',
          elementIds: [s.id],
          message: `Stair ${s.id} riser ${(s.riserHeight * 1000).toFixed(0)}mm / tread ${(s.treadDepth * 1000).toFixed(0)}mm outside 190/220mm bounds`,
          source: 'Kenya Building Code',
        });
      }
    } else if (el.kind === 'wall') {
      const w = el as WallElement;
      if (w.thickness < 0.075) {
        findings.push({
          id: `code_wall_${w.id}`,
          category: 'code',
          severity: 'warning',
          elementIds: [w.id],
          message: `Wall ${w.id} thickness ${(w.thickness * 1000).toFixed(0)}mm < 75mm`,
          source: 'Kenya Building Code',
        });
      }
    }
  }

  return findings;
}

export function createClashOverlayLayer(
  findings: ComplianceFinding[],
  model: BIMModel,
  id = 'mode:clash',
  visible = false,
): ViewportLayer {
  const group = new THREE.Group();
  group.name = id;

  const flaggedIds = new Set(findings.flatMap((f) => f.elementIds));
  const storeyElev = new Map(model.storeys.map((s) => [s.id, s.elevation]));

  for (const el of model.elements) {
    if (!flaggedIds.has(el.id)) continue;
    const zBase = storeyElev.get(el.storeyId) ?? 0;
    let pos = new THREE.Vector3(0, zBase + 1, 0);
    if ('position' in el && el.position) {
      pos = new THREE.Vector3(el.position.x, zBase + 1, -el.position.y);
    } else if ('start' in el && el.start) {
      pos = new THREE.Vector3((el.start.x + el.end.x) / 2, zBase + (el.topZ ?? 3), -(el.start.y + el.end.y) / 2);
    } else if ('path' in el && el.path.length > 0) {
      const p0 = el.path[0]!;
      pos = new THREE.Vector3(p0.x, 'z' in p0 && typeof p0.z === 'number' ? p0.z : zBase + 1, -p0.y);
    }
    const geom = new THREE.SphereGeometry(0.25, 10, 10);
    const mat = new THREE.MeshBasicMaterial({ color: 0xef4444, wireframe: true });
    const marker = new THREE.Mesh(geom, mat);
    marker.position.copy(pos);
    marker.userData = { elementId: el.id };
    group.add(marker);
  }

  return createLayerGroupWrapper(id, group, visible);
}

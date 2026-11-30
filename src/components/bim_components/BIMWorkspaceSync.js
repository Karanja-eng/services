import * as THREE from 'three';
import { UNITS, makeId } from '../../state/engineeringModel/core';

/**
 * Infer structural element type from a mesh or fragment name.
 * @param {string} name
 * @returns {'column'|'beam'|'slab'|'wall'}
 */
function inferTypeFromName(name) {
  const upper = String(name || '').toUpperCase();
  if (upper.includes('COLUMN') || upper.includes('COL')) return 'column';
  if (upper.includes('BEAM')) return 'beam';
  if (upper.includes('SLAB') || upper.includes('FLOOR')) return 'slab';
  if (upper.includes('WALL')) return 'wall';
  return 'beam';
}

/**
 * Extract structural elements from a ThatOpen Fragments model or FragmentsManager
 * using `fragments.meshes` and map them to the Fundi canonical model shape.
 *
 * @param {object} fragments
 * @returns {{
 *   elements: Array<{id: string, type: string, x: number, y: number, width: number, height: number, storyId: string, properties: object}>,
 *   stories: Array<{id: string, name: string, elevation: number, height: number}>,
 *   grid: {spacingX: number, spacingY: number, originX: number, originY: number},
 *   units: object,
 * }}
 */
export function syncBIMToWorkspace(fragments) {
  const elements = [];
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();

  const meshIterable = (() => {
    if (!fragments) return [];
    if (Array.isArray(fragments.meshes)) return fragments.meshes;
    if (fragments.meshes instanceof Map) return [...fragments.meshes.values()];
    if (fragments.meshes && typeof fragments.meshes[Symbol.iterator] === 'function') {
      return [...fragments.meshes];
    }
    if (fragments.list instanceof Map) {
      const collected = [];
      for (const model of fragments.list.values()) {
        if (model?.object) {
          model.object.traverse((child) => {
            if (child.isMesh) collected.push(child);
          });
        }
      }
      return collected;
    }
    return [];
  })();

  const storyElevations = new Map();

  for (const mesh of meshIterable) {
    if (!mesh) continue;
    box.setFromObject(mesh);
    if (box.isEmpty()) continue;

    box.getSize(size);
    box.getCenter(center);

    const elevKey = Number(box.min.y.toFixed(1));
    if (!storyElevations.has(elevKey)) {
      storyElevations.set(elevKey, `story-${storyElevations.size + 1}`);
    }
    const storyId = storyElevations.get(elevKey);
    const type = inferTypeFromName(mesh.name || mesh.userData?.ifcClass);

    elements.push({
      id: makeId(type.slice(0, 3)),
      type,
      x: Number(center.x.toFixed(4)),
      y: Number(center.z.toFixed(4)),
      width: Number(Math.max(0.1, size.x).toFixed(4)),
      height: Number(Math.max(0.1, size.z).toFixed(4)),
      storyId,
      properties: {
        elevation: elevKey,
        verticalHeight: Number(size.y.toFixed(4)),
        meshUuid: mesh.uuid,
        material: 'concrete',
      },
    });
  }

  const stories = [...storyElevations.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([elev, id], idx) => ({
      id,
      name: `Floor ${idx + 1}`,
      elevation: elev,
      height: 3.5,
    }));

  if (stories.length === 0) {
    stories.push({ id: 'story-1', name: 'Floor 1', elevation: 0, height: 3.5 });
  }

  return {
    elements,
    stories,
    grid: { spacingX: 5.0, spacingY: 5.0, originX: 0, originY: 0 },
    units: UNITS,
  };
}

export default syncBIMToWorkspace;

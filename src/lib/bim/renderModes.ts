import type { RenderMode } from '../../store/bimViewSlice';

interface Original { transparent: boolean; opacity: number; depthWrite: boolean; wireframe?: boolean }
const originals = new WeakMap<object, Original>();

export function applyRenderMode(material: any, mode: RenderMode): void {
  let base = originals.get(material);
  if (!base) {
    base = {
      transparent: material.transparent,
      opacity: material.opacity,
      depthWrite: material.depthWrite,
      wireframe: material.wireframe,
    };
    originals.set(material, base);
  }
  Object.assign(material, base);
  // LOD materials are custom shaders without a wireframe flag.
  if (mode === 'wireframe' && 'wireframe' in material) material.wireframe = true;
  if (mode === 'xray') Object.assign(material, { transparent: true, opacity: 0.2, depthWrite: false });
  material.needsUpdate = true;
}

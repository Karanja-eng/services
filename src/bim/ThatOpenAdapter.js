// /src/bim/ThatOpenAdapter.js
// Listens to BIMCore events and keeps the ThatOpen (three.js) scene in sync in real time.
import * as THREE from 'three';
import * as OBC from '@thatopen/components';

const MM_TO_M = 0.001; // BIMCore stores millimetres; the 3D scene is in metres

const COLOR_MAP = {
  wall: '#94a3b8', column: '#64748b', beam: '#475569', slab: '#cbd5e1',
  door: '#b45309', window: '#0ea5e9', stair: '#7c3aed', roof: '#b91c1c',
  electrical: '#ca8a04', mep_pipe: '#0369a1', mep_duct: '#0f766e', generic: '#9ca3af'
};

export class ThatOpenAdapter {
  constructor(thatOpenComponents, bimCore) {
    this.components = thatOpenComponents;   // ThatOpen Components instance
    this.bimCore = bimCore;
    this._meshMap = new Map();              // bimElementId -> THREE.Mesh uuid
    this._scene = null;
    this._group = null;
    this._handlers = null;
  }

  async init() {
    if (this._handlers) return; // already initialised

    const worlds = this.components.get(OBC.Worlds);
    this.world = worlds.list.values().next().value;
    this._scene = this.world?.scene?.three;
    if (!this._scene) throw new Error('ThatOpen world scene not ready');

    // Dedicated group so live-authored geometry can be managed/cleared as a unit
    this._group = new THREE.Group();
    this._group.name = 'BIM_LIVE_AUTHORING';
    this._scene.add(this._group);

    this._handlers = {
      'element:added': this._onAdded.bind(this),
      'element:updated': this._onUpdated.bind(this),
      'element:removed': this._onRemoved.bind(this)
    };
    Object.entries(this._handlers).forEach(([evt, fn]) => this.bimCore.on(evt, fn));

    // Pick up anything already in BIMCore
    this.bimCore.elements?.forEach?.(el => this._onAdded(el));
  }

  dispose() {
    if (!this._handlers) return;
    Object.entries(this._handlers).forEach(([evt, fn]) => this.bimCore.off?.(evt, fn));
    this._handlers = null;

    [...this._group.children].forEach(obj => this._disposeMesh(obj));
    this._scene.remove(this._group);
    this._meshMap.clear();
    this._group = null;
  }

  _onAdded(el) {
    if (!el) return;
    if (this._meshMap.has(el.id)) { this._onUpdated(el); return; }
    const mesh = this._buildMesh(el);
    if (!mesh) return;
    this._group.add(mesh);
    this._meshMap.set(el.id, mesh.uuid);
    this._requestRender();
  }

  _onUpdated(el) {
    if (!el) return;
    const uuid = this._meshMap.get(el.id);
    if (!uuid) { this._onAdded(el); return; }

    const existing = this._group.getObjectByProperty('uuid', uuid);
    if (existing) this._disposeMesh(existing);
    this._meshMap.delete(el.id);

    const mesh = this._buildMesh(el);
    if (mesh) {
      this._group.add(mesh);
      this._meshMap.set(el.id, mesh.uuid);
    }
    this._requestRender();
  }

  _onRemoved(id) {
    const uuid = this._meshMap.get(id);
    if (!uuid) return;
    const mesh = this._group.getObjectByProperty('uuid', uuid);
    if (mesh) this._disposeMesh(mesh);
    this._meshMap.delete(id);
    this._requestRender();
  }

  _disposeMesh(mesh) {
    this._group?.remove(mesh);
    mesh.geometry?.dispose();
    if (Array.isArray(mesh.material)) mesh.material.forEach(m => m.dispose());
    else mesh.material?.dispose();
  }

  _requestRender() {
    // ThatOpen renders on its own loop; this just forces a refresh if the loop is idle.
    const renderer = this.world?.renderer;
    const camera = this.world?.camera?.three;
    if (renderer?.three && camera) renderer.three.render(this._scene, camera);
  }

  _buildMesh(el) {
    const g3 = el.geometry3D;
    if (!g3?.vertices2D || g3.vertices2D.length < 3) return null;

    const { vertices2D, extrusionHeight, z_base } = g3;

    // Shape in metres (plan X, plan Y)
    const shape = new THREE.Shape();
    shape.moveTo(vertices2D[0][0] * MM_TO_M, vertices2D[0][1] * MM_TO_M);
    for (let i = 1; i < vertices2D.length; i++) {
      shape.lineTo(vertices2D[i][0] * MM_TO_M, vertices2D[i][1] * MM_TO_M);
    }
    shape.closePath();

    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: (extrusionHeight || 0) * MM_TO_M,
      bevelEnabled: false
    });

    const material = new THREE.MeshLambertMaterial({
      color: COLOR_MAP[el.type] || COLOR_MAP.generic,
      transparent: true,
      opacity: el.selected ? 1.0 : 0.85,
      side: THREE.DoubleSide,
      emissive: el.selected ? new THREE.Color('#3b82f6') : new THREE.Color('#000000'),
      emissiveIntensity: el.selected ? 0.35 : 0
    });

    const mesh = new THREE.Mesh(geometry, material);
    // ExtrudeGeometry extrudes along +Z; rotate so plan XY lies on the ground (XZ) and extrusion goes up (+Y).
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, (z_base || 0) * MM_TO_M, 0);
    mesh.visible = el.visible !== false;
    mesh.userData.bimElementId = el.id;
    mesh.userData.bimType = el.type;
    return mesh;
  }
}

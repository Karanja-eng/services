import * as THREE from 'three';
import type { BIMElement, BIMModel, BIMStoreAPI, Box3, ChangeSet, Discipline, ElementKind, Id, MaterialId, MeshData, Vec3 } from './bim-contract';

export type Projection = 'perspective' | 'orthographic';
export interface ViewSource { readonly camera: THREE.Camera; size(): { width: number; height: number }; invalidate(): void }
export interface ViewportOptions {
  background?: THREE.ColorRepresentation | null; shadows?: boolean; shadowRadius?: number; projection?: Projection;
  rendererFactory?: (p: THREE.WebGLRendererParameters) => THREE.WebGLRenderer;
}
export interface Viewport extends ViewSource {
  readonly renderer: THREE.WebGLRenderer; readonly scene: THREE.Scene;
  readonly perspective: THREE.PerspectiveCamera; readonly orthographic: THREE.OrthographicCamera;
  setProjection(p: Projection, focusDistance?: number): void; setBackground(c: THREE.ColorRepresentation | null): void;
  setShadows(on: boolean): void; resize(): void; render(): void; dispose(): void;
}
export interface PickPoint { x: number; y: number; ndc?: boolean }
export interface PickHit { elementId: Id; point: Vec3; normal: Vec3; distance: number }
export interface PickRect { x0: number; y0: number; x1: number; y1: number; mode?: 'window' | 'crossing' }
export interface SceneManagerOptions {
  store: BIMStoreAPI; scene: THREE.Scene; view?: ViewSource;
  meshBuilder: (el: BIMElement, m: BIMModel) => MeshData[]; materialFactory: (id: MaterialId) => THREE.Material;
}
interface Part { mesh: THREE.Mesh; mid: MaterialId; line: THREE.LineSegments | null; overlay: THREE.Mesh | null }
interface Rec { el: BIMElement; group: THREE.Group; parts: Part[]; box: THREE.Box3 }

const texturesOf = (m: THREE.Material): THREE.Texture[] => {
  const values: unknown[] = Object.values(m);
  return values.filter((v): v is THREE.Texture => v instanceof THREE.Texture);
};
const freeMaterial = (m: THREE.Material): void => { texturesOf(m).forEach(t => t.dispose()); m.dispose(); };
const materialsIn = (o: THREE.Object3D): THREE.Material[] => {
  if (!(o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points || o instanceof THREE.Sprite)) return [];
  const m: THREE.Material | THREE.Material[] = o.material;
  return Array.isArray(m) ? m : [m];
};
const geometryIn = (o: THREE.Object3D): THREE.BufferGeometry | null =>
  o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points ? o.geometry : null;

export function createViewport(canvas: HTMLCanvasElement, opts: ViewportOptions = {}): Viewport {
  const params: THREE.WebGLRendererParameters = { canvas, antialias: true, alpha: true };
  const renderer = opts.rendererFactory?.(params) ?? new THREE.WebGLRenderer(params);
  renderer.localClippingEnabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const mobile = typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const scene = new THREE.Scene();
  const perspective = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);
  const orthographic = new THREE.OrthographicCamera(-10, 10, 10, -10, -5000, 5000);
  for (const c of [perspective, orthographic]) { c.up.set(0, 0, 1); c.position.set(20, -20, 15); c.lookAt(0, 0, 0); }
  const hemi = new THREE.HemisphereLight(0xffffff, 0x666677, 1.6);
  hemi.position.set(0, 0, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  const r = Math.max(1, opts.shadowRadius ?? 50);
  sun.position.set(0.6 * r, -0.4 * r, r);
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: 4 * r });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  sun.shadow.bias = -0.0005;
  scene.add(hemi, sun);

  let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = opts.projection === 'orthographic' ? orthographic : perspective;
  let background = opts.background ?? null;
  let width = 1, height = 1, orthoHeight = 30, raf = 0, lost = false, disposed = false;

  const applyBackground = (): void => {
    if (background === null) renderer.setClearColor(0x000000, 0);
    else renderer.setClearColor(background, 1);
  };
  const frustum = (): void => {
    const aspect = width / height;
    perspective.aspect = aspect;
    perspective.updateProjectionMatrix();
    const h = orthoHeight / 2;
    Object.assign(orthographic, { left: -h * aspect, right: h * aspect, top: h, bottom: -h });
    orthographic.updateProjectionMatrix();
  };
  const cancel = (): void => {
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    raf = 0;
  };
  const render = (): void => {
    cancel();
    if (!lost && !disposed) renderer.render(scene, camera);
  };
  const invalidate = (): void => {
    if (!raf && !lost && !disposed && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(() => { raf = 0; render(); });
  };
  const resize = (): void => {
    if (disposed) return;
    width = Math.max(1, canvas.clientWidth || canvas.width || 1);
    height = Math.max(1, canvas.clientHeight || canvas.height || 1);
    const dpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
    renderer.setPixelRatio(Math.min(dpr, mobile ? 1.5 : 2));
    renderer.setSize(width, height, false);
    frustum();
    invalidate();
  };
  const setShadows = (on: boolean): void => {
    renderer.shadowMap.enabled = on;
    sun.castShadow = on;
    scene.traverse(o => materialsIn(o).forEach(m => { m.needsUpdate = true; }));
    invalidate();
  };
  const onLost = (e: Event): void => {
    e.preventDefault();
    lost = true;
    cancel();
  };
  const onRestored = (): void => {
    lost = false;
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    scene.traverse(o => {
      const g = geometryIn(o);
      if (g) {
        for (const a of Object.values(g.attributes)) if (a instanceof THREE.BufferAttribute) a.needsUpdate = true;
        if (g.index) g.index.needsUpdate = true;
      }
      for (const m of materialsIn(o)) { m.needsUpdate = true; texturesOf(m).forEach(t => { t.needsUpdate = true; }); }
    });
    applyBackground();
    resize();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  observer?.observe(canvas);
  applyBackground();
  setShadows(opts.shadows ?? false);
  resize();

  return {
    renderer, scene, perspective, orthographic, invalidate, render, resize, setShadows,
    get camera() { return camera; },
    size: () => ({ width, height }),
    setBackground(c) { background = c; applyBackground(); invalidate(); },
    setProjection(p, focusDistance) {
      const next = p === 'orthographic' ? orthographic : perspective;
      if (next === camera) return;
      const d = focusDistance !== undefined && Number.isFinite(focusDistance) && focusDistance > 0 ? focusDistance : camera.position.length() || 10;
      const t = Math.tan(THREE.MathUtils.degToRad(perspective.fov / 2));
      const dir = camera.getWorldDirection(new THREE.Vector3());
      next.position.copy(camera.position);
      next.quaternion.copy(camera.quaternion);
      if (next === orthographic) { orthoHeight = 2 * d * t; orthographic.zoom = 1; }
      else next.position.addScaledVector(dir, d - orthoHeight / orthographic.zoom / (2 * t));
      camera = next;
      frustum();
      invalidate();
    },
    dispose() {
      if (disposed) return;
      cancel();
      disposed = true;
      observer?.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      scene.traverse(o => { geometryIn(o)?.dispose(); materialsIn(o).forEach(freeMaterial); });
      sun.shadow.map?.dispose();
      scene.clear();
      renderer.dispose();
    },
  };
}

function validMesh(d: MeshData): boolean {
  const n = d.positions.length / 3;
  return n >= 3 && Number.isInteger(n) && d.indices.length >= 3 && d.indices.length % 3 === 0
    && d.positions.every(Number.isFinite) && d.indices.every(i => i < n);
}

function clipPoly(poly: THREE.Vector3[], plane: THREE.Plane): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const da = plane.distanceToPoint(a), db = plane.distanceToPoint(b);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) out.push(a.clone().lerp(b, da / (da - db)));
  });
  return out;
}

function overlapsRect(p: THREE.Vector2[], r: THREE.Box2): boolean {
  if (!new THREE.Box2().setFromPoints(p).intersectsBox(r)) return false;
  const corners = [r.min, r.max, new THREE.Vector2(r.min.x, r.max.y), new THREE.Vector2(r.max.x, r.min.y)];
  return p.every((a, i) => {
    const b = p[(i + 1) % p.length]!;
    const axis = new THREE.Vector2(a.y - b.y, b.x - a.x);
    if (axis.lengthSq() < 1e-12) return true;
    const s = p.map(v => v.dot(axis)), t = corners.map(v => v.dot(axis));
    return Math.max(...s) >= Math.min(...t) && Math.max(...t) >= Math.min(...s);
  });
}

export class SceneManager {
  private readonly root = new THREE.Group();
  private readonly recs = new Map<Id, Rec>();
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly base = new Map<MaterialId, THREE.Material>();
  private readonly variants = new Map<string, THREE.Material>();
  private readonly overlayMat = new THREE.MeshBasicMaterial({ color: 0x2f80ed, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  private readonly edgeMat = new THREE.LineBasicMaterial({ color: 0x222222 });
  private readonly selectMat = new THREE.LineBasicMaterial({ color: 0x0b63ff });
  private readonly pending = new Set<Id>();
  private readonly warnings = new Map<string, string>();
  private readonly pickListeners = new Set<(h: PickHit | null) => void>();
  private readonly hoverListeners = new Set<(h: PickHit | null) => void>();
  private readonly hiddenStoreys = new Set<Id>();
  private readonly hiddenDisciplines = new Set<Discipline>();
  private readonly hiddenKinds = new Set<ElementKind>();
  private readonly hiddenIds = new Set<Id>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly unsubscribe: () => void;
  private isolated: Set<Id> | null = null;
  private selected = new Set<Id>();
  private hovered: Id | null = null;
  private activeStorey: Id | null = null;
  private storeys = new Map<Id, string>();
  private materials: BIMModel['materials'];
  private planes: THREE.Plane[] = [];
  private edges = false;
  private queued = false;
  private disposed = false;

  constructor(private readonly opts: SceneManagerOptions) {
    this.root.name = 'bim-root';
    opts.scene.add(this.root);
    this.materials = opts.store.getModel().materials;
    this.selected = new Set(opts.store.getSelection());
    this.unsubscribe = opts.store.subscribe((c, source) => {
      if (source === 'selection') this.applySelection(opts.store.getSelection());
      else this.onChange(c, source === 'load');
    });
    this.rebuildAll();
  }

  stats(): { elements: number; geometries: number; materials: number } {
    return { elements: this.recs.size, geometries: this.geometries.size, materials: this.base.size + this.variants.size };
  }
  getWarnings(): string[] { return [...this.warnings.values()]; }
  getObject(id: Id): THREE.Group | undefined { return this.recs.get(id)?.group; }

  rebuildAll(): void {
    if (this.disposed) return;
    const model = this.opts.store.getModel();
    this.storeys = this.storeyKeys(model);
    for (const id of this.recs.keys()) this.pending.add(id);
    for (const el of model.elements) this.pending.add(el.id);
    this.flush();
  }

  flush(): void {
    this.queued = false;
    if (this.disposed || !this.pending.size) return;
    const model = this.opts.store.getModel();
    const byId = new Map(model.elements.map(e => [e.id, e]));
    const dirty = new Set(this.pending), walls = new Set<Id>();
    for (const id of this.pending) {
      const before = this.recs.get(id)?.el, after = byId.get(id);
      for (const e of [before, after]) {
        if (e?.kind === 'wall') walls.add(id);
        if ((e?.kind === 'door' || e?.kind === 'window') && e.hostWallId) dirty.add(e.hostWallId);
      }
    }
    if (walls.size) for (const e of model.elements) if ((e.kind === 'door' || e.kind === 'window') && e.hostWallId && walls.has(e.hostWallId)) dirty.add(e.id);
    this.pending.clear();
    for (const id of dirty) {
      this.remove(id);
      const el = byId.get(id);
      if (el) this.build(el, model);
    }
    this.opts.view?.invalidate();
  }

  setSelection(ids: Id[]): void {
    this.opts.store.setSelection([...new Set(ids)]);
    this.applySelection(this.opts.store.getSelection());
  }
  setHover(id: Id | null): void {
    if (id === this.hovered) return;
    const old = this.hovered;
    this.hovered = id;
    this.refresh([old, id]);
  }
  setStoreyVisible(id: Id, on: boolean): void { this.toggle(this.hiddenStoreys, id, on); }
  setDisciplineVisible(d: Discipline, on: boolean): void { this.toggle(this.hiddenDisciplines, d, on); }
  setKindVisible(k: ElementKind, on: boolean): void { this.toggle(this.hiddenKinds, k, on); }
  hide(ids: Id[]): void { ids.forEach(i => this.hiddenIds.add(i)); this.refresh(); }
  unhide(ids?: Id[]): void {
    if (ids) ids.forEach(i => this.hiddenIds.delete(i));
    else { this.hiddenIds.clear(); this.isolated = null; }
    this.refresh();
  }
  isolate(ids: Id[] | null): void { this.isolated = ids ? new Set(ids) : null; this.refresh(); }
  setGhostMode(activeStoreyId: Id | null): void { this.activeStorey = activeStoreyId; this.refresh(); }
  setEdges(on: boolean): void { this.edges = on; this.refresh(); }

  setClippingPlanes(planes: THREE.Plane[]): void {
    this.planes = planes.filter(p => [p.normal.x, p.normal.y, p.normal.z, p.constant].every(Number.isFinite) && p.normal.lengthSq() > 0).map(p => p.clone().normalize());
    for (const m of [...this.base.values(), ...this.variants.values(), this.overlayMat, this.edgeMat, this.selectMat]) this.clip(m);
    this.opts.view?.invalidate();
  }

  getBounds(ids?: Id[]): Box3 | null {
    const b = this.union(ids);
    return b.isEmpty() ? null : { min: { x: b.min.x, y: b.min.y, z: b.min.z }, max: { x: b.max.x, y: b.max.y, z: b.max.z } };
  }
  frameInfo(ids?: Id[]): { center: Vec3; radius: number } | null {
    const b = this.union(ids);
    if (b.isEmpty()) return null;
    const s = b.getBoundingSphere(new THREE.Sphere());
    return { center: { x: s.center.x, y: s.center.y, z: s.center.z }, radius: Math.max(s.radius, 0.01) };
  }

  pick(p: PickPoint): PickHit | null {
    this.flush();
    const view = this.opts.view;
    if (!view || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    const { width, height } = view.size();
    if (!p.ndc && !(width > 0 && height > 0)) return null;
    const ndc = p.ndc ? new THREE.Vector2(p.x, p.y) : new THREE.Vector2((p.x / width) * 2 - 1, 1 - (p.y / height) * 2);
    view.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, view.camera);
    const ray = this.raycaster.ray, at = new THREE.Vector3();
    const candidates: { rec: Rec; near: number }[] = [];
    for (const rec of this.recs.values()) {
      if (!this.pickable(rec) || !ray.intersectBox(rec.box, at)) continue;
      candidates.push({ rec, near: rec.box.containsPoint(ray.origin) ? 0 : ray.origin.distanceTo(at) });
    }
    candidates.sort((a, b) => a.near - b.near || a.rec.el.id.localeCompare(b.rec.el.id));
    let best: PickHit | null = null;
    for (const { rec, near } of candidates) {
      if (best && near > best.distance) break;
      for (const { mesh } of rec.parts) {
        const hit = this.raycaster.intersectObject(mesh, false).find(h => this.planes.every(pl => pl.distanceToPoint(h.point) >= -1e-6));
        if (!hit?.face || (best && hit.distance >= best.distance)) continue;
        const n = hit.face.normal.clone().transformDirection(mesh.matrixWorld);
        best = { elementId: rec.el.id, point: { x: hit.point.x, y: hit.point.y, z: hit.point.z }, normal: { x: n.x, y: n.y, z: n.z }, distance: hit.distance };
      }
    }
    return best;
  }

  pickBox(rect: PickRect): Id[] {
    this.flush();
    const view = this.opts.view;
    if (!view || ![rect.x0, rect.y0, rect.x1, rect.y1].every(Number.isFinite)) return [];
    const { width, height } = view.size();
    const camera = view.camera;
    camera.updateMatrixWorld();
    const crossing = (rect.mode ?? (rect.x1 < rect.x0 ? 'crossing' : 'window')) === 'crossing';
    const area = new THREE.Box2().setFromPoints([new THREE.Vector2(rect.x0, rect.y0), new THREE.Vector2(rect.x1, rect.y1)]);
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const nearDist = camera instanceof THREE.PerspectiveCamera || camera instanceof THREE.OrthographicCamera ? camera.near : 0.1;
    const eye = camera.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, nearDist);
    const clips = [new THREE.Plane().setFromNormalAndCoplanarPoint(dir, eye), ...this.planes];
    const screen = (v: THREE.Vector3): THREE.Vector2 => {
      const q = v.clone().project(camera);
      return new THREE.Vector2(((q.x + 1) / 2) * width, ((1 - q.y) / 2) * height);
    };
    const exact = (rec: Rec): boolean => {
      let seen = false;
      for (const { mesh } of rec.parts) {
        const pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex();
        if (!index) continue;
        for (let i = 0; i < index.count; i += 3) {
          let poly = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(pos, index.getX(i + k)));
          for (const pl of clips) poly = clipPoly(poly, pl);
          if (poly.length < 3) continue;
          seen = true;
          const pts = poly.map(screen);
          if (crossing) { if (overlapsRect(pts, area)) return true; }
          else if (!pts.every(q => area.containsPoint(q))) return false;
        }
      }
      return !crossing && seen;
    };
    const out: Id[] = [];
    for (const rec of this.recs.values()) {
      if (!this.pickable(rec)) continue;
      const { min, max } = rec.box;
      const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));
      if (corners.every(c => clips.every(pl => pl.distanceToPoint(c) >= 0))) {
        const bb = new THREE.Box2().setFromPoints(corners.map(screen));
        if (!area.intersectsBox(bb)) continue;
        if (area.containsBox(bb)) { out.push(rec.el.id); continue; }
      }
      if (exact(rec)) out.push(rec.el.id);
    }
    return out.sort();
  }

  onPick(l: (h: PickHit | null) => void): () => void { this.pickListeners.add(l); return () => { this.pickListeners.delete(l); }; }
  onHover(l: (h: PickHit | null) => void): () => void { this.hoverListeners.add(l); return () => { this.hoverListeners.delete(l); }; }

  click(p: PickPoint, additive = false): PickHit | null {
    const hit = this.pick(p);
    const next = new Set(additive ? this.opts.store.getSelection() : []);
    if (hit) { if (additive && next.has(hit.elementId)) next.delete(hit.elementId); else next.add(hit.elementId); }
    this.setSelection([...next]);
    this.pickListeners.forEach(l => l(hit));
    return hit;
  }
  hover(p: PickPoint | null): PickHit | null {
    const hit = p ? this.pick(p) : null;
    if ((hit?.elementId ?? null) !== this.hovered) {
      this.setHover(hit?.elementId ?? null);
      this.hoverListeners.forEach(l => l(hit));
    }
    return hit;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    for (const id of [...this.recs.keys()]) this.remove(id);
    this.dropMaterials();
    [this.overlayMat, this.edgeMat, this.selectMat].forEach(m => m.dispose());
    this.root.removeFromParent();
    this.pending.clear();
    this.pickListeners.clear();
    this.hoverListeners.clear();
    this.opts.view?.invalidate();
  }

  private storeyKeys(m: BIMModel): Map<Id, string> { return new Map(m.storeys.map(s => [s.id, `${s.elevation}|${s.height}`])); }

  private onChange(c: ChangeSet, load: boolean): void {
    const model = this.opts.store.getModel();
    if (load || model.materials !== this.materials) {
      this.materials = model.materials;
      this.dropMaterials();
      this.warnings.clear();
      for (const id of this.recs.keys()) this.pending.add(id);
      if (load) model.elements.forEach(e => this.pending.add(e.id));
    }
    if (c.storeysChanged) {
      const next = this.storeyKeys(model);
      for (const e of model.elements) if (next.get(e.storeyId) !== this.storeys.get(e.storeyId)) this.pending.add(e.id);
      this.storeys = next;
    }
    for (const list of [c.removed, c.added, c.modified, (c as unknown as { updated?: Id[] }).updated]) {
      list?.forEach(id => this.pending.add(id));
    }
    if (this.pending.size && !this.queued) {
      this.queued = true;
      queueMicrotask(() => this.flush());
    }
  }

  private build(el: BIMElement, model: BIMModel): void {
    const rec: Rec = { el, group: new THREE.Group(), parts: [], box: new THREE.Box3() };
    rec.group.userData['elementId'] = el.id;
    let data: MeshData[] = [];
    this.warnings.delete(el.id);
    try { data = this.opts.meshBuilder(el, model); }
    catch (e) { this.warnings.set(el.id, `${el.id}: mesh builder failed: ${String(e)}`); }
    data.forEach((d, i) => {
      if (!validMesh(d)) { this.warnings.set(`${el.id}#${i}`, `${el.id}: invalid mesh part ${i} skipped`); return; }
      const g = this.track(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
      g.setIndex(new THREE.BufferAttribute(d.indices, 1));
      if (d.normals.length === d.positions.length && d.normals.every(Number.isFinite)) g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
      else g.computeVertexNormals();
      if (d.uvs && d.uvs.length * 3 === d.positions.length * 2 && d.uvs.every(Number.isFinite)) g.setAttribute('uv', new THREE.BufferAttribute(d.uvs, 2));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, this.material(d.materialId, false, false));
      mesh.userData['elementId'] = el.id;
      mesh.userData['part'] = d.part;
      mesh.castShadow = mesh.receiveShadow = true;
      rec.group.add(mesh);
      rec.parts.push({ mesh, mid: d.materialId, line: null, overlay: null });
      if (g.boundingBox) rec.box.union(g.boundingBox);
    });
    this.root.add(rec.group);
    this.recs.set(el.id, rec);
    this.apply(rec);
  }

  private remove(id: Id): void {
    const rec = this.recs.get(id);
    if (!rec) return;
    for (const p of rec.parts) {
      this.free(p.mesh.geometry);
      if (p.line) this.free(p.line.geometry);
    }
    rec.group.removeFromParent();
    this.recs.delete(id);
  }

  private track<T extends THREE.BufferGeometry>(g: T): T { this.geometries.add(g); return g; }
  private free(g: THREE.BufferGeometry): void { g.dispose(); this.geometries.delete(g); }
  private clip(m: THREE.Material): void { m.clippingPlanes = this.planes.length ? this.planes : null; m.needsUpdate = true; }

  private material(id: MaterialId, ghost: boolean, hover: boolean): THREE.Material {
    let base = this.base.get(id);
    if (!base) {
      try { base = this.opts.materialFactory(id); }
      catch (e) {
        this.warnings.set(`material:${id}`, `material ${id} failed: ${String(e)}`);
        base = new THREE.MeshStandardMaterial({ color: 0xbbbbbb });
      }
      this.clip(base);
      this.base.set(id, base);
    }
    if (!ghost && !hover) return base;
    const key = `${id}|${ghost}|${hover}`;
    let v = this.variants.get(key);
    if (!v) {
      v = base.clone();
      if (ghost) { v.transparent = true; v.opacity = 0.15; v.depthWrite = false; }
      if (hover) {
        if (v instanceof THREE.MeshStandardMaterial || v instanceof THREE.MeshLambertMaterial || v instanceof THREE.MeshPhongMaterial) {
          v.emissive.set(0x2266cc); v.emissiveIntensity = 0.45;
        } else if (v instanceof THREE.MeshBasicMaterial) v.color.lerp(new THREE.Color(0x4488ff), 0.4);
      }
      this.clip(v);
      this.variants.set(key, v);
    }
    return v;
  }

  private dropMaterials(): void {
    this.variants.forEach(m => m.dispose());
    this.base.forEach(freeMaterial);
    this.variants.clear();
    this.base.clear();
  }

  private visible({ el }: Rec): boolean {
    return !el.hidden && !this.hiddenStoreys.has(el.storeyId) && !this.hiddenDisciplines.has(el.discipline)
      && !this.hiddenKinds.has(el.kind) && !this.hiddenIds.has(el.id) && (!this.isolated || this.isolated.has(el.id));
  }
  private ghosted({ el }: Rec): boolean { return this.activeStorey !== null && el.storeyId !== this.activeStorey; }
  private pickable(r: Rec): boolean { return !r.box.isEmpty() && this.visible(r) && !this.ghosted(r); }

  private apply(rec: Rec): void {
    rec.group.visible = this.visible(rec);
    const ghost = this.ghosted(rec), sel = this.selected.has(rec.el.id);
    for (const p of rec.parts) {
      p.mesh.material = this.material(p.mid, ghost, this.hovered === rec.el.id);
      if (sel && !p.overlay) {
        p.overlay = new THREE.Mesh(p.mesh.geometry, this.overlayMat);
        p.overlay.renderOrder = 1;
        rec.group.add(p.overlay);
      } else if (!sel && p.overlay) { p.overlay.removeFromParent(); p.overlay = null; }
      if (sel || (this.edges && !ghost)) {
        if (!p.line) {
          p.line = new THREE.LineSegments(this.track(new THREE.EdgesGeometry(p.mesh.geometry, 30)), this.edgeMat);
          rec.group.add(p.line);
        }
        p.line.material = sel ? this.selectMat : this.edgeMat;
      } else if (p.line) { this.free(p.line.geometry); p.line.removeFromParent(); p.line = null; }
    }
  }

  private refresh(ids?: (Id | null)[]): void {
    if (ids) for (const id of ids) { const r = id === null ? undefined : this.recs.get(id); if (r) this.apply(r); }
    else this.recs.forEach(r => this.apply(r));
    this.opts.view?.invalidate();
  }
  private applySelection(ids: Id[]): void {
    const old = this.selected, next = new Set(ids);
    this.selected = next;
    this.refresh([...[...old].filter(i => !next.has(i)), ...ids.filter(i => !old.has(i))]);
  }
  private toggle<T>(set: Set<T>, key: T, on: boolean): void {
    if (on) set.delete(key); else set.add(key);
    this.refresh();
  }
  private union(ids?: Id[]): THREE.Box3 {
    this.flush();
    const out = new THREE.Box3();
    if (ids) for (const id of ids) { const r = this.recs.get(id); if (r) out.union(r.box); }
    else for (const r of this.recs.values()) if (this.visible(r)) out.union(r.box);
    return out;
  }
}
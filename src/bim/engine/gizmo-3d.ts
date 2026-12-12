import * as THREE from 'three';
import type { Id } from './bim-contract';
import { affTranslate, affRotate, affScale } from './geom-core';
import { wrapAngle, type TransformHost, type TransformOp, type TransformOpSpec } from './transform-2d';

export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type Handle = 'x' | 'y' | 'z' | 'xy' | 'ring' | 'scale';
export interface Drag { move: THREE.Vector3; angle: number; factor: number }
export type Axes = [THREE.Vector3, THREE.Vector3, THREE.Vector3];
export interface DragFrame { pivot: THREE.Vector3; axes: Axes; viewDir: THREE.Vector3 }

const V = THREE.Vector3;
const SHOW: Record<GizmoMode, Handle[]> = { translate: ['x', 'y', 'z', 'xy'], rotate: ['ring'], scale: ['scale'] };
type Mesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

export function axisParam(r: THREE.Ray, p: THREE.Vector3, u: THREE.Vector3): number | null {
  const v = r.direction, w = p.clone().sub(r.origin), b = u.dot(v), den = 1 - b * b;
  if (den < 1e-6) return null;
  const a = (b * v.dot(w) - u.dot(w)) / den;
  return Number.isFinite(a) ? a : null;
}
function planeHit(r: THREE.Ray, p: THREE.Vector3, n: THREE.Vector3): THREE.Vector3 | null {
  if (Math.abs(r.direction.dot(n)) < 0.02) return null;
  return r.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, p), new V());
}
export function solveDrag(h: Handle, from: THREE.Ray, to: THREE.Ray, f: DragFrame): Drag | null {
  const out: Drag = { move: new V(), angle: 0, factor: 1 };
  if (h === 'x' || h === 'y' || h === 'z') {
    const u = f.axes[h === 'x' ? 0 : h === 'y' ? 1 : 2];
    const a = axisParam(from, f.pivot, u), b = axisParam(to, f.pivot, u);
    if (a === null || b === null) return null;
    out.move.copy(u).multiplyScalar(b - a);
    return out;
  }
  const n = h === 'scale' ? f.viewDir : f.axes[2];
  const a = planeHit(from, f.pivot, n), b = planeHit(to, f.pivot, n);
  if (!a || !b) return null;
  if (h === 'xy') out.move.subVectors(b, a);
  else if (h === 'ring') out.angle = wrapAngle(Math.atan2(b.y - f.pivot.y, b.x - f.pivot.x) - Math.atan2(a.y - f.pivot.y, a.x - f.pivot.x));
  else {
    const d = a.distanceTo(f.pivot);
    if (d < 1e-6) return null;
    out.factor = Math.max(0.01, b.distanceTo(f.pivot) / d);
  }
  return out;
}
export function snapDrag(d: Drag, axes: Axes, step: number, rotStep: number): Drag {
  const q = (v: number, s: number): number => (s > 0 ? Math.round(v / s) * s : v);
  const move = axes.reduce((m, u) => m.addScaledVector(u, q(d.move.dot(u), step)), new V());
  return { move, angle: q(d.angle, rotStep), factor: d.factor };
}

interface ActiveDrag { h: Handle; pointer: number; from: THREE.Ray; frame: DragFrame; acc: number; out: Drag | null }

export class TransformGizmo3D extends THREE.Object3D {
  private ids: Id[] = [];
  private readonly origin = new V();
  private elevation = 0;
  private localAngle = 0;
  private mode: GizmoMode = 'translate';
  private space: 'world' | 'local' = 'world';
  private snapMove = 0.05;
  private snapRot = Math.PI / 12;
  private drag: ActiveDrag | null = null;
  private hot: Handle | null = null;
  private readonly handles = new Map<Handle, THREE.Group>();
  private readonly caster = new THREE.Raycaster();
  private readonly off: (() => void)[] = [];
  private readonly touch: string;

  constructor(private readonly camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, private readonly dom: HTMLElement, private readonly host: TransformHost, private readonly sizePx = 90) {
    super();
    this.build();
    this.visible = false;
    this.touch = dom.style.touchAction;
    dom.style.touchAction = 'none';
    const keys: EventTarget = dom.ownerDocument ?? dom;
    const on = (t: EventTarget, name: string, fn: (e: Event) => void): void => {
      t.addEventListener(name, fn, true);
      this.off.push(() => t.removeEventListener(name, fn, true));
    };
    on(dom, 'pointerdown', e => this.down(e as PointerEvent));
    on(dom, 'pointermove', e => this.move(e as PointerEvent));
    on(dom, 'pointerup', e => this.up(e as PointerEvent));
    on(dom, 'pointercancel', () => this.cancel());
    on(keys, 'keydown', e => { if ((e as KeyboardEvent).key === 'Escape') this.cancel(); });
  }

  private part(h: Handle, geo: THREE.BufferGeometry, color: number, visible: boolean): void {
    let g = this.handles.get(h);
    if (!g) { g = new THREE.Group(); this.handles.set(h, g); this.add(g); }
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, visible, depthTest: false, transparent: true, side: THREE.DoubleSide }));
    mesh.renderOrder = 999;
    mesh.userData = { h, color };
    g.add(mesh);
  }
  private build(): void {
    const arrows: [Handle, number, (g: THREE.BufferGeometry) => THREE.BufferGeometry][] = [
      ['x', 0xe53935, g => g.rotateZ(-Math.PI / 2)], ['y', 0x43a047, g => g], ['z', 0x1e88e5, g => g.rotateX(Math.PI / 2)]];
    for (const [h, color, turn] of arrows) {
      this.part(h, turn(new THREE.CylinderGeometry(0.018, 0.018, 0.8, 8).translate(0, 0.4, 0)), color, true);
      this.part(h, turn(new THREE.ConeGeometry(0.07, 0.2, 12).translate(0, 0.9, 0)), color, true);
      this.part(h, turn(new THREE.CylinderGeometry(0.09, 0.09, 0.9, 8).translate(0, 0.55, 0)), color, false);
    }
    this.part('xy', new THREE.PlaneGeometry(0.2, 0.2).translate(0.25, 0.25, 0), 0x00acc1, true);
    this.part('ring', new THREE.TorusGeometry(1, 0.018, 8, 96), 0x1e88e5, true);
    this.part('ring', new THREE.TorusGeometry(1, 0.1, 8, 96), 0x1e88e5, false);
    this.part('scale', new THREE.BoxGeometry(0.18, 0.18, 0.18).translate(0.7, 0.7, 0), 0x8e24aa, true);
    this.setMode('translate');
  }

  override attach(object: THREE.Object3D): this;
  override attach(ids: readonly Id[], elevation?: number, rotation?: number): this;
  override attach(target: THREE.Object3D | readonly Id[], elevation = 0, rotation = 0): this {
    if (target instanceof THREE.Object3D) return super.attach(target);
    this.cancel();
    this.ids = [...target];
    this.elevation = Number.isFinite(elevation) ? elevation : 0;
    this.localAngle = Number.isFinite(rotation) ? rotation : 0;
    if (!this.ids.length) { this.detach(); return this; }
    this.visible = true;
    this.setSpace(this.space);
    this.place();
    return this;
  }
  detach(): void { this.cancel(); this.ids = []; this.visible = false; }
  setMode(mode: GizmoMode): void {
    this.cancel();
    this.mode = mode;
    this.handles.forEach((g, h) => { g.visible = SHOW[this.mode].includes(h); });
  }
  setSpace(space: 'world' | 'local'): void { this.cancel(); this.space = space; this.rotation.z = space === 'local' ? this.localAngle : 0; }
  setSnap(translate: number, rotate = Math.PI / 12): void {
    if (Number.isFinite(translate)) this.snapMove = Math.max(0, translate);
    if (Number.isFinite(rotate)) this.snapRot = Math.max(0, rotate);
  }
  private place(): void {
    if (!this.ids.length) return;
    const { min, max } = this.host.boundsOf(this.ids);
    const x = (min.x + max.x) / 2, y = (min.y + max.y) / 2;
    if (!Number.isFinite(x) || !Number.isFinite(y)) { this.detach(); return; }
    this.origin.set(x, y, this.elevation);
    this.position.copy(this.origin);
  }
  private fit(): void {
    const c = this.camera;
    c.updateMatrixWorld();
    let span: number;
    if (c instanceof THREE.PerspectiveCamera) {
      const depth = this.position.clone().sub(c.getWorldPosition(new V())).dot(c.getWorldDirection(new V()));
      span = 2 * Math.max(depth, c.near) * Math.tan(THREE.MathUtils.degToRad(c.fov) / 2) / c.zoom;
    } else span = (c.top - c.bottom) / c.zoom;
    const k = span * this.sizePx / (this.dom.getBoundingClientRect().height || 1);
    if (Number.isFinite(k) && k > 0) this.scale.setScalar(k);
  }
  override updateMatrixWorld(force?: boolean): void { this.fit(); super.updateMatrixWorld(force); }

  private rayAt(x: number, y: number): THREE.Ray | null {
    const r = this.dom.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    this.camera.updateMatrixWorld();
    this.caster.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), this.camera);
    return this.caster.ray.clone();
  }
  pick(x: number, y: number): Handle | null {
    if (!this.ids.length) return null;
    this.updateMatrixWorld(true);
    if (!this.rayAt(x, y)) return null;
    const hit = this.caster.intersectObjects([...this.handles.values()].filter(g => g.visible), true)[0];
    return hit ? (hit.object.userData['h'] as Handle) : null;
  }
  private highlight(h: Handle | null): void {
    if (h === this.hot) return;
    this.hot = h;
    this.handles.forEach((g, key) => {
      for (const m of g.children as Mesh[]) m.material.color.setHex(key === h ? 0xffd600 : (m.userData['color'] as number));
    });
  }
  private swallow(e: Event): void { e.preventDefault(); e.stopImmediatePropagation(); }
  private down(e: PointerEvent): void {
    if (this.drag || e.button !== 0) return;
    const h = this.pick(e.clientX, e.clientY), from = h ? this.rayAt(e.clientX, e.clientY) : null;
    if (!h || !from) return;
    this.swallow(e);
    const z = this.rotation.z;
    const axes: Axes = [new V(Math.cos(z), Math.sin(z), 0), new V(-Math.sin(z), Math.cos(z), 0), new V(0, 0, 1)];
    this.drag = { h, pointer: e.pointerId, from, acc: 0, out: null, frame: { pivot: this.origin.clone(), axes, viewDir: this.camera.getWorldDirection(new V()) } };
    this.highlight(h);
    try { this.dom.setPointerCapture(e.pointerId); } catch { this.drag.pointer = e.pointerId; }
  }
  private move(e: PointerEvent): void {
    const d = this.drag;
    if (!d) { this.highlight(this.pick(e.clientX, e.clientY)); return; }
    if (e.pointerId !== d.pointer) return;
    this.swallow(e);
    const to = this.rayAt(e.clientX, e.clientY), raw = to ? solveDrag(d.h, d.from, to, d.frame) : null;
    if (!raw) return;
    if (d.h === 'ring') { d.acc += wrapAngle(raw.angle - d.acc); raw.angle = d.acc; }
    d.out = snapDrag(raw, d.frame.axes, this.snapMove, this.snapRot);
    this.position.copy(this.origin).add(d.out.move);
    this.host.preview(this.ops(d.h, d.out));
  }
  private ops(h: Handle, d: Drag): TransformOp[] {
    const p = { x: this.origin.x, y: this.origin.y };
    const matrix = h === 'ring' ? affRotate(d.angle, p) : h === 'scale' ? affScale(d.factor, d.factor, p) : affTranslate(d.move.x, d.move.y);
    return [{ ids: this.ids, matrix, dz: d.move.z, copy: false }];
  }
  private spec(h: Handle, d: Drag): TransformOpSpec | null {
    const p = { x: this.origin.x, y: this.origin.y }, ids = this.ids;
    if (h === 'ring') return Math.abs(d.angle) > 1e-9 ? { kind: 'rotate', ids, pivot: p, angle: d.angle, copy: false } : null;
    if (h === 'scale') return Math.abs(d.factor - 1) > 1e-9 ? { kind: 'scale', ids, base: p, factor: d.factor, copy: false } : null;
    return d.move.length() > 1e-9 ? { kind: 'move', ids, delta: { x: d.move.x, y: d.move.y }, dz: d.move.z } : null;
  }
  private up(e: PointerEvent): void {
    if (!this.drag || e.pointerId !== this.drag.pointer) return;
    this.move(e);
    const { h, out } = this.drag, spec = out ? this.spec(h, out) : null;
    this.cancel();
    if (spec) { this.host.commit(spec); this.place(); }
  }
  cancel(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    try { this.dom.releasePointerCapture(d.pointer); } catch { this.hot = null; }
    this.highlight(null);
    this.position.copy(this.origin);
    this.host.preview(null);
  }
  dispose(): void {
    this.detach();
    this.off.splice(0).forEach(f => f());
    this.dom.style.touchAction = this.touch;
    this.handles.forEach(g => (g.children as Mesh[]).forEach(m => { m.geometry.dispose(); m.material.dispose(); }));
    this.handles.clear();
    this.clear();
    this.removeFromParent();
  }
}
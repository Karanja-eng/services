import type { Box2, DrawEntity, Id, SnapFn, Tool, ToolContext, Vec2 } from './bim-contract';
import type { Affine2 } from './bim-contract';
import { EPS, add2, sub2, mul2, len2, dist2, angleOf, rot2, affTranslate, affRotate, affScale, affMirror } from './geom-core';

export interface TransformOp { ids: Id[]; matrix: Affine2; dz?: number; copy: boolean }
export type TransformOpSpec = { ids: Id[] } & (
  | { kind: 'move'; delta: Vec2; dz?: number }
  | { kind: 'rotate'; pivot: Vec2; angle: number; copy: boolean }
  | { kind: 'copy'; deltas: Vec2[] }
  | { kind: 'mirror'; a: Vec2; b: Vec2; deleteSource: boolean }
  | { kind: 'arrayLinear'; count: number; step: Vec2 }
  | { kind: 'arrayRadial'; center: Vec2; count: number; angle: number; rotateItems: boolean }
  | { kind: 'scale'; base: Vec2; factor: number; copy: boolean });
export interface TransformHost { selection(): Id[]; boundsOf(ids: Id[]): Box2; preview(ops: TransformOp[] | null): void; commit(op: TransformOpSpec): void }
export interface TransformToolApi extends Tool { done: boolean; previewOps(): TransformOp[] | null; undo(): void }

const D2R = Math.PI / 180, TAU = Math.PI * 2;
export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const finite = (p: Vec2): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);
const num = (t: string): number | null => { const n = t.trim() ? Number(t) : NaN; return Number.isFinite(n) ? n : null; };
const snapped = (snap: SnapFn, p: Vec2, from?: Vec2): Vec2 | null => { const q = snap(p, from).point; return finite(q) ? q : null; };

export function parsePoint(input: string, base: Vec2 | undefined, cur: Vec2 | null): Vec2 | null {
  let t = input.trim();
  const rel = t.startsWith('@');
  if (rel) t = t.slice(1);
  const o = rel && base ? base : { x: 0, y: 0 };
  const xy = t.split(',');
  if (xy.length === 2) {
    const x = num(xy[0] ?? ''), y = num(xy[1] ?? '');
    return x === null || y === null ? null : { x: o.x + x, y: o.y + y };
  }
  const polar = t.split('<');
  if (polar.length === 2) {
    const d = num(polar[0] ?? ''), a = num(polar[1] ?? '');
    return d === null || a === null ? null : { x: o.x + d * Math.cos(a * D2R), y: o.y + d * Math.sin(a * D2R) };
  }
  const d = num(t);
  if (d === null || !base || !cur) return null;
  const v = sub2(cur, base), l = len2(v);
  return l > EPS ? add2(base, mul2(v, d / l)) : null;
}

interface ToolState { ids: Id[]; pts: Vec2[] }

export abstract class TransformTool<S extends ToolState = ToolState> implements TransformToolApi {
  abstract readonly name: string;
  done = false;
  protected s: S;
  protected cur: Vec2 | null = null;
  private log: S[] = [];
  constructor(protected readonly host: TransformHost, private readonly make: () => S) { this.s = make(); }
  abstract previewOps(): TransformOp[] | null;
  abstract prompt(): string;
  protected abstract point(q: Vec2): void;
  protected option(_t: string): boolean { return false; }
  protected anchor(): Vec2 | undefined { return this.s.pts[0]; }
  protected step(p: Partial<S>): void { this.log.push(this.s); this.s = { ...this.s, ...p }; }
  protected op(matrix: Affine2, copy = false): TransformOp { return { ids: this.s.ids, matrix, copy }; }
  protected reset(): void { this.s = this.make(); this.log = []; this.cur = null; }
  protected commit(spec: TransformOpSpec): void { this.host.preview(null); this.host.commit(spec); this.reset(); this.done = true; }
  private begin(): boolean {
    if (!this.s.ids.length) {
      const ids = [...this.host.selection()];
      if (!ids.length) return false;
      this.s = { ...this.s, ids };
    }
    this.done = false;
    return true;
  }
  private show(): void { if (!this.done) this.host.preview(this.previewOps()); }
  pointerMove(c: ToolContext, p: Vec2): void { const q = snapped(c.snap, p, this.anchor()); if (q) { this.cur = q; this.show(); } }
  pointerDown(c: ToolContext, p: Vec2, button: 0 | 1 | 2): void {
    if (button === 2) { this.finish(); return; }
    if (button !== 0) return;
    const q = snapped(c.snap, p, this.anchor());
    if (!q || !this.begin()) return;
    this.cur = q; this.point(q); this.show();
  }
  key(_c: ToolContext, k: string): void {
    if (k === 'Escape') this.cancel();
    else if (k === 'Enter') this.finish();
    else if (k === 'Backspace') this.undo();
    else if (/^[a-z]$/i.test(k) && this.begin()) { this.option(k.toUpperCase()); this.show(); }
  }
  text(_c: ToolContext, input: string): void {
    const t = input.trim().toUpperCase();
    if (!t) { this.finish(); return; }
    if (!this.begin()) return;
    if (t === 'U') { this.undo(); return; }
    if (!this.option(t)) {
      const q = parsePoint(t, this.anchor(), this.cur);
      if (q && finite(q)) this.point(q);
    }
    this.show();
  }
  undo(): void { const prev = this.log.pop(); if (prev) { this.s = prev; this.show(); } }
  cancel(): void { this.host.preview(null); this.reset(); this.done = true; }
  finish(): void { this.cancel(); }
  preview(): DrawEntity[] {
    const a = this.anchor(), b = this.s.pts[1] ?? this.cur;
    return a && b ? [{ id: `guide:${this.name}`, type: 'line', a, b, style: { layer: '_guide', linetype: 'dashed' } }] : [];
  }
  fields(): { name: string; value: string }[] {
    const a = this.anchor();
    if (!a || !this.cur) return [];
    const d = sub2(this.cur, a);
    return [{ name: 'distance', value: len2(d).toFixed(3) }, { name: 'angle', value: (angleOf(d) / D2R).toFixed(2) }];
  }
}

export class MoveTool extends TransformTool {
  readonly name = 'move';
  constructor(h: TransformHost) { super(h, () => ({ ids: [], pts: [] })); }
  prompt(): string { return this.s.pts.length ? 'Specify second point or [@dx,dy / distance]:' : 'Select objects, then specify base point:'; }
  previewOps(): TransformOp[] | null {
    const a = this.anchor();
    return a && this.cur ? [this.op(affTranslate(this.cur.x - a.x, this.cur.y - a.y))] : null;
  }
  protected point(q: Vec2): void {
    const a = this.anchor();
    if (!a) { this.step({ pts: [q] }); return; }
    const delta = sub2(q, a);
    if (len2(delta) > EPS) this.commit({ kind: 'move', ids: this.s.ids, delta });
  }
}

interface RotState extends ToolState { copy: boolean; refMode: boolean; ref: number | null }
export class RotateTool extends TransformTool<RotState> {
  readonly name = 'rotate';
  constructor(h: TransformHost) { super(h, () => ({ ids: [], pts: [], copy: false, refMode: false, ref: null })); }
  private needRef(): boolean { return this.s.refMode && this.s.ref === null; }
  prompt(): string {
    if (!this.s.pts.length) return 'Specify pivot point:';
    if (this.needRef()) return 'Specify reference angle:';
    return `Specify rotation angle or [Copy${this.s.copy ? ' (on)' : ''}/Reference]:`;
  }
  private apply(angle: number): void {
    const pivot = this.anchor();
    if (pivot) this.commit({ kind: 'rotate', ids: this.s.ids, pivot, angle, copy: this.s.copy });
  }
  private angleTo(q: Vec2): number | null {
    const a = this.anchor();
    return a && dist2(a, q) > EPS ? angleOf(sub2(q, a)) : null;
  }
  protected override option(t: string): boolean {
    if (t === 'R') { this.step({ refMode: true, ref: null }); return true; }
    if (t === 'C') { this.step({ copy: !this.s.copy }); return true; }
    const n = num(t);
    if (n === null || !this.s.pts.length) return false;
    if (this.needRef()) this.step({ ref: n * D2R });
    else this.apply(n * D2R - (this.s.ref ?? 0));
    return true;
  }
  protected point(q: Vec2): void {
    if (!this.s.pts.length) { this.step({ pts: [q] }); return; }
    const a = this.angleTo(q);
    if (a === null) return;
    if (this.needRef()) this.step({ ref: a });
    else this.apply(wrapAngle(a - (this.s.ref ?? 0)));
  }
  previewOps(): TransformOp[] | null {
    const p = this.anchor(), a = this.cur ? this.angleTo(this.cur) : null;
    return p && a !== null && !this.needRef() ? [this.op(affRotate(a - (this.s.ref ?? 0), p), this.s.copy)] : null;
  }
}

interface CopyState extends ToolState { deltas: Vec2[]; n: number; fit: boolean }
export class CopyTool extends TransformTool<CopyState> {
  readonly name = 'copy';
  constructor(h: TransformHost) { super(h, () => ({ ids: [], pts: [], deltas: [], n: 1, fit: false })); }
  prompt(): string { return this.s.pts.length ? 'Specify second point or [A<n> array / F<n> fit / Undo], Enter to finish:' : 'Specify base point:'; }
  private expand(d: Vec2): Vec2[] {
    const { n, fit } = this.s;
    return n > 1 ? Array.from({ length: n - 1 }, (_, i) => mul2(d, (i + 1) / (fit ? n - 1 : 1))) : [d];
  }
  protected override option(t: string): boolean {
    const m = /^([AF])\s*(\d+)$/.exec(t);
    if (!m) return false;
    this.step({ n: Math.min(1000, Math.max(2, Number(m[2]))), fit: m[1] === 'F' });
    return true;
  }
  protected point(q: Vec2): void {
    const a = this.anchor();
    if (!a) { this.step({ pts: [q] }); return; }
    const d = sub2(q, a);
    if (len2(d) > EPS) this.step({ deltas: [...this.s.deltas, ...this.expand(d)] });
  }
  previewOps(): TransformOp[] | null {
    const a = this.anchor();
    const live = a && this.cur && dist2(a, this.cur) > EPS ? this.expand(sub2(this.cur, a)) : [];
    const all = [...this.s.deltas, ...live];
    return all.length ? all.map(d => this.op(affTranslate(d.x, d.y), true)) : null;
  }
  override finish(): void {
    if (this.s.deltas.length) this.commit({ kind: 'copy', ids: this.s.ids, deltas: this.s.deltas });
    else this.cancel();
  }
}

export class MirrorTool extends TransformTool {
  readonly name = 'mirror';
  constructor(h: TransformHost) { super(h, () => ({ ids: [], pts: [] })); }
  prompt(): string {
    return ['Specify first point of mirror line:', 'Specify second point of mirror line:', 'Delete original objects? [Y/N] <N>:'][this.s.pts.length] ?? '';
  }
  private apply(deleteSource: boolean): void {
    const [a, b] = this.s.pts;
    if (a && b) this.commit({ kind: 'mirror', ids: this.s.ids, a, b, deleteSource });
  }
  protected override option(t: string): boolean {
    if (this.s.pts.length !== 2 || (t !== 'Y' && t !== 'N')) return false;
    this.apply(t === 'Y');
    return true;
  }
  protected point(q: Vec2): void {
    const a = this.anchor();
    if (this.s.pts.length >= 2 || (a && dist2(a, q) <= EPS)) return;
    this.step({ pts: [...this.s.pts, q] });
  }
  previewOps(): TransformOp[] | null {
    const a = this.anchor(), b = this.s.pts[1] ?? this.cur;
    return a && b && dist2(a, b) > EPS ? [this.op(affMirror(a, b), true)] : null;
  }
  override finish(): void { if (this.s.pts.length === 2) this.apply(false); else this.cancel(); }
}

interface ArrState extends ToolState { radial: boolean; count: number; total: boolean; fill: number; rotate: boolean }
export class ArrayTool extends TransformTool<ArrState> {
  readonly name = 'array';
  constructor(h: TransformHost) { super(h, () => ({ ids: [], pts: [], radial: false, count: 3, total: false, fill: TAU, rotate: true })); }
  prompt(): string {
    const { radial, count, total, pts, fill, rotate } = this.s;
    if (radial) return pts.length ? `Enter to accept [N<count>=${count} / F<deg>=${Math.round(fill / D2R)} / Items rotate=${rotate ? 'Y' : 'N'}]:` : 'Specify centre point or [Linear]:';
    return pts.length ? `Specify ${total ? 'total span' : 'spacing'} [N<count>=${count} / Total toggle]:` : 'Specify base point or [Polar / N<count>]:';
  }
  protected override option(t: string): boolean {
    const m = /^([NF])\s*(-?\d+(?:\.\d+)?)$/.exec(t), v = Number(m?.[2]);
    if (m?.[1] === 'N') this.step({ count: Math.min(1000, Math.max(2, Math.round(v))) });
    else if (m?.[1] === 'F') { if (v !== 0) this.step({ fill: Math.max(-360, Math.min(360, v)) * D2R }); }
    else if (t === 'T') this.step({ total: !this.s.total });
    else if (t === 'P' || t === 'L') this.step({ radial: t === 'P', pts: [] });
    else if (t === 'I') this.step({ rotate: !this.s.rotate });
    else return false;
    return true;
  }
  private stepVec(v: Vec2): Vec2 { return this.s.total ? mul2(v, 1 / (this.s.count - 1)) : v; }
  private apply(to: Vec2 | null): void {
    const a = this.anchor();
    if (!a) return;
    const { ids, count, fill, rotate, radial } = this.s;
    if (radial) this.commit({ kind: 'arrayRadial', ids, center: a, count, angle: fill, rotateItems: rotate });
    else if (to && dist2(a, to) > EPS) this.commit({ kind: 'arrayLinear', ids, count, step: this.stepVec(sub2(to, a)) });
  }
  protected point(q: Vec2): void { if (this.anchor()) this.apply(q); else this.step({ pts: [q] }); }
  previewOps(): TransformOp[] | null {
    const a = this.anchor();
    if (!a) return null;
    const { count, fill, rotate, radial, ids } = this.s;
    const ks = Array.from({ length: count - 1 }, (_, i) => i + 1);
    if (!radial) {
      if (!this.cur || dist2(a, this.cur) <= EPS) return null;
      const v = this.stepVec(sub2(this.cur, a));
      return ks.map(k => this.op(affTranslate(v.x * k, v.y * k), true));
    }
    const inc = Math.abs(fill) >= TAU - 1e-9 ? fill / count : fill / (count - 1);
    if (rotate) return ks.map(k => this.op(affRotate(inc * k, a), true));
    const b = this.host.boundsOf(ids), c = mul2(add2(b.min, b.max), 0.5);
    if (!finite(c)) return null;
    return ks.map(k => { const d = sub2(rot2(c, inc * k, a), c); return this.op(affTranslate(d.x, d.y), true); });
  }
  override finish(): void {
    if (this.anchor() && (this.s.radial || this.cur)) this.apply(this.cur);
    if (!this.done) this.cancel();
  }
}

interface ScaleState extends ToolState { refMode: boolean; ref: number | null; copy: boolean }
export class ScaleTool extends TransformTool<ScaleState> {
  readonly name = 'scale';
  constructor(h: TransformHost) { super(h, () => ({ ids: [], pts: [], refMode: false, ref: null, copy: false })); }
  private needRef(): boolean { return this.s.refMode && this.s.ref === null; }
  prompt(): string {
    if (!this.s.pts.length) return 'Specify base point:';
    if (this.needRef()) return 'Specify reference length:';
    return this.s.refMode ? 'Specify new length:' : `Specify scale factor or [Copy${this.s.copy ? ' (on)' : ''}/Reference]:`;
  }
  private refLen(a: Vec2): number {
    if (this.s.refMode) return this.s.ref ?? 1;
    const { min, max } = this.host.boundsOf(this.s.ids);
    const r = Math.max(...[min, max, { x: min.x, y: max.y }, { x: max.x, y: min.y }].map(p => dist2(a, p)));
    return Number.isFinite(r) && r > EPS ? r : 1;
  }
  private apply(factor: number): void {
    const base = this.anchor();
    if (base && Number.isFinite(factor) && factor > EPS) this.commit({ kind: 'scale', ids: this.s.ids, base, factor, copy: this.s.copy });
  }
  protected override option(t: string): boolean {
    if (t === 'R') { this.step({ refMode: true, ref: null }); return true; }
    if (t === 'C') { this.step({ copy: !this.s.copy }); return true; }
    const n = num(t);
    if (n === null || !this.s.pts.length) return false;
    if (n <= 0) return true;
    if (this.needRef()) this.step({ ref: n });
    else this.apply(n / (this.s.refMode ? this.s.ref ?? 1 : 1));
    return true;
  }
  protected point(q: Vec2): void {
    const a = this.anchor();
    if (!a) { this.step({ pts: [q] }); return; }
    const d = dist2(a, q);
    if (d <= EPS) return;
    if (this.needRef()) this.step({ ref: d });
    else this.apply(d / this.refLen(a));
  }
  previewOps(): TransformOp[] | null {
    const a = this.anchor();
    if (!a || !this.cur || this.needRef()) return null;
    const f = dist2(a, this.cur) / this.refLen(a);
    return f > EPS ? [this.op(affScale(f, f, a), this.s.copy)] : null;
  }
}
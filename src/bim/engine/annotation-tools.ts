import type { Vec2, DrawEntity, DrawStyle, Tool, ToolContext, DetailDef } from './bim-contract';
import { add2, sub2, cross2, dist2, eq2, mul2 } from './geom-core';
import { leader, textNote, materialCallout, sectionMark, revisionCloud, finP, sc, type MatLine, type NoteOpts, type Arrow, type AnnCtx } from './annotations';
import { createDetailCallout } from './detail-engine';

type E = DrawEntity;
type F = { name: string; value: string }[];
const NUM = '-?\\d+(?:\\.\\d+)?(?:e[-+]?\\d+)?';
export function parseCoord(s: string, last?: Vec2): Vec2 | null {
  const m = new RegExp(`^\\s*(@)?\\s*(${NUM})\\s*,\\s*(${NUM})\\s*$`, 'i').exec(s); if (!m) return null;
  const p = { x: Number(m[2]), y: Number(m[3]) }; if (!finP(p)) return null;
  return m[1] && last ? add2(last, p) : p;
}

abstract class AnnTool implements Tool {
  abstract readonly name: string;
  protected pts: Vec2[] = []; protected cur: Vec2 | null = null; protected txt = ''; protected seq = 0; protected st: DrawStyle = { layer: 'A-ANNO' };
  constructor(protected readonly k: number) {}
  protected abstract need(): number;
  protected abstract minPts(): number;
  protected abstract build(pts: Vec2[], final: boolean): E[];
  protected abstract stage(): string;
  protected ready(): boolean { return this.pts.length >= this.minPts(); }
  protected o(tag: string): AnnCtx { return { scale: this.k, style: this.st, idPrefix: `${this.name}-${this.seq}-${tag}` }; }
  protected onText(_c: ToolContext, s: string): void { this.txt = s; }
  protected extra(): F { return []; }
  protected reset(): void {}
  protected last(): Vec2 | undefined { return this.pts[this.pts.length - 1]; }
  protected snapP(c: ToolContext, p: Vec2): Vec2 { const s = c.snap(p, this.last())?.point; return s && finP(s) ? s : p; }
  protected add(c: ToolContext, p: Vec2): void { this.pts.push(p); this.cur = null; if (this.pts.length >= this.need() && this.ready()) this.commit(c); }
  protected commit(c: ToolContext): void { const es = this.build(this.pts, true); if (es.length) { c.commit(es); this.seq++; } this.cancel(); }
  pointerMove(c: ToolContext, p: Vec2): void { this.st = c.style ?? this.st; if (finP(p)) this.cur = this.snapP(c, p); }
  pointerDown(c: ToolContext, p: Vec2, button: 0 | 1 | 2): void { this.st = c.style ?? this.st; if (button === 2) this.finish(c); else if (button === 0 && finP(p)) this.add(c, this.snapP(c, p)); }
  key(c: ToolContext, key: string): void {
    if (key === 'Escape') this.cancel(); else if (key === 'Enter') this.finish(c);
    else if (key === 'Backspace') { if (this.txt) this.txt = this.txt.slice(0, -1); else this.pts.pop(); }
  }
  text(c: ToolContext, input: string): void { this.st = c.style ?? this.st; const p = parseCoord(input, this.last()); if (p) this.add(c, p); else this.onText(c, input.trim()); }
  cancel(): void { this.pts = []; this.cur = null; this.txt = ''; this.reset(); }
  finish(c: ToolContext): void { if (this.ready()) this.commit(c); else this.cancel(); }
  preview(): E[] { const l = this.last(), p = this.cur && !(l && eq2(l, this.cur, 1e-12)) ? [...this.pts, this.cur] : this.pts; return p.length ? this.build(p, false) : []; }
  prompt(): string { return `${this.name}: ${this.stage()}`; }
  fields(): F { const c = this.cur ?? this.last(); return [{ name: 'X', value: c ? c.x.toFixed(3) : '' }, { name: 'Y', value: c ? c.y.toFixed(3) : '' }, ...this.extra()]; }
}

export class LeaderTool extends AnnTool {
  readonly name = 'LEADER';
  constructor(scale?: number, private readonly arrow: Arrow = 'closed') { super(sc(scale)); }
  protected need(): number { return Infinity; }
  protected minPts(): number { return 2; }
  protected build(p: Vec2[]): E[] { return leader(p, this.txt, this.arrow, this.o('l')); }
  protected stage(): string { return this.pts.length === 0 ? 'Pick arrow point' : 'Next point, type note text, Enter to finish'; }
  protected extra(): F { return [{ name: 'Text', value: this.txt }, { name: 'Arrow', value: this.arrow }]; }
}

export class TextNoteTool extends AnnTool {
  readonly name = 'TEXT';
  constructor(scale?: number, private readonly opts: NoteOpts = {}) { super(sc(scale)); }
  protected need(): number { return 1; }
  protected minPts(): number { return 1; }
  protected ready(): boolean { return this.pts.length >= 1 && this.txt.length > 0; }
  protected add(c: ToolContext, p: Vec2): void { this.pts = [p]; this.cur = null; if (this.ready()) this.commit(c); }
  protected onText(c: ToolContext, s: string): void { this.txt = s; if (this.ready()) this.commit(c); }
  protected build(p: Vec2[]): E[] { const q = p[p.length - 1]; return q ? textNote(q, this.txt || 'TEXT', this.opts, this.o('t')) : []; }
  protected stage(): string { return this.pts.length ? 'Type note text, Enter to place' : this.txt ? 'Pick insertion point' : 'Type text or pick insertion point'; }
  protected extra(): F { return [{ name: 'Text', value: this.txt }, { name: 'Height mm', value: String(this.opts.heightMm ?? 2.5) }]; }
}

export class MaterialCalloutTool extends AnnTool {
  readonly name = 'MATCALLOUT';
  private mats: MatLine[];
  constructor(scale?: number, private readonly preset: MatLine[] = []) { super(sc(scale)); this.mats = [...preset]; }
  protected need(): number { return 2; }
  protected minPts(): number { return 2; }
  protected ready(): boolean { return this.pts.length >= 2 && this.mats.length > 0; }
  protected add(c: ToolContext, p: Vec2): void { if (this.pts.length < 2) super.add(c, p); }
  protected reset(): void { this.mats = [...this.preset]; }
  protected onText(_c: ToolContext, s: string): void {
    if (!s) return; const m = /^(\d+(?:\.\d+)?)\s*(?:mm)?\s+(.+)$/i.exec(s);
    this.mats.push(m ? { name: m[2], thicknessMm: Number(m[1]) } : { name: s });
  }
  protected build(p: Vec2[]): E[] { return p.length >= 2 ? materialCallout(p[0], p[1], this.mats.length ? this.mats : [{ name: 'MATERIAL' }], this.o('m')) : []; }
  protected stage(): string { return this.pts.length === 0 ? 'Pick point on material' : this.pts.length === 1 ? 'Pick label point' : 'Type "20 cement plaster" per layer, Enter to finish'; }
  protected extra(): F { return [{ name: 'Layers', value: String(this.mats.length) }]; }
}

export class SectionMarkTool extends AnnTool {
  readonly name = 'SECTIONMARK';
  constructor(scale?: number, private label = 'A') { super(sc(scale)); }
  protected need(): number { return 3; }
  protected minPts(): number { return 3; }
  protected onText(_c: ToolContext, s: string): void { if (s) this.label = s; }
  protected build(p: Vec2[]): E[] {
    if (p.length < 2 || dist2(p[0], p[1]) < 1e-9) return [];
    const side: 1 | -1 = p.length > 2 && cross2(sub2(p[1], p[0]), sub2(p[2], p[0])) < 0 ? -1 : 1;
    return sectionMark({ id: `${this.name}-${this.seq}`, name: this.label, a: p[0], b: p[1], lookSide: side, depth: 0, bottom: 0, top: 0, scale: this.k }, this.o('s'));
  }
  protected stage(): string { return ['Pick section start', 'Pick section end', 'Pick look side'][Math.min(2, this.pts.length)]; }
  protected extra(): F { return [{ name: 'Label', value: this.label }]; }
}

export class DetailBubbleTool extends AnnTool {
  readonly name = 'DETAILBUBBLE';
  lastDef: DetailDef | null = null;
  constructor(scale?: number, private shape: 'circle' | 'rect' = 'circle', private num = '1', private sheetRef?: string, private readonly detailScale = 20) { super(sc(scale)); }
  protected need(): number { return 2; }
  protected minPts(): number { return 2; }
  protected onText(_c: ToolContext, s: string): void {
    if (/^(rect|circle)$/i.test(s)) { this.shape = s.toLowerCase() === 'rect' ? 'rect' : 'circle'; return; }
    const [n, r] = s.split('/'); if (n) this.num = n.trim(); if (r !== undefined) this.sheetRef = r.trim() || undefined;
  }
  private def(p: Vec2[]): DetailDef | null {
    const [a, b] = p, id = `${this.name}-${this.seq}`;
    const base = { id, name: `Detail ${this.num}`, sourceViewId: '', scale: this.detailScale, number: this.num, ...(this.sheetRef ? { sheetRef: this.sheetRef } : {}) };
    if (this.shape === 'circle') { const r = dist2(a, b); return r > 1e-9 ? { ...base, shape: 'circle', center: a, radius: r } : null; }
    const size = { x: Math.abs(b.x - a.x), y: Math.abs(b.y - a.y) };
    return size.x > 1e-9 && size.y > 1e-9 ? { ...base, shape: 'rect', center: mul2(add2(a, b), 0.5), radius: Math.max(size.x, size.y) / 2, size } : null;
  }
  protected build(p: Vec2[], final: boolean): E[] {
    const d = p.length >= 2 ? this.def(p) : null; if (final && d) this.lastDef = d;
    return d ? createDetailCallout(d, this.k, this.st) : [];
  }
  protected stage(): string { return this.pts.length === 0 ? (this.shape === 'circle' ? 'Pick detail centre' : 'Pick first corner') : this.shape === 'circle' ? 'Pick radius' : 'Pick opposite corner'; }
  protected extra(): F { return [{ name: 'Shape', value: this.shape }, { name: 'Number', value: this.num }, { name: 'Sheet', value: this.sheetRef ?? '' }]; }
}

export class RevisionCloudTool extends AnnTool {
  readonly name = 'REVCLOUD';
  constructor(scale?: number, private readonly arcLenMm = 10) { super(sc(scale)); }
  protected need(): number { return Infinity; }
  protected minPts(): number { return 3; }
  protected build(p: Vec2[]): E[] {
    if (p.length >= 3) return revisionCloud(p, this.arcLenMm, this.o('r'));
    return p.length === 2 ? [{ id: `${this.name}-${this.seq}-pv`, style: this.st, type: 'polyline', points: p, closed: false }] : [];
  }
  protected stage(): string { return this.pts.length < 3 ? 'Pick cloud vertex' : 'Next vertex or Enter to close'; }
  protected extra(): F { return [{ name: 'Arc mm', value: String(this.arcLenMm) }, { name: 'Vertices', value: String(this.pts.length) }]; }
}

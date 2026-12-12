import { describe, it, expect } from 'vitest';
import type { BIMElement, BIMModel, WallElement, BeamElement, ColumnElement, SlabElement, Vec2 } from './bim-contract';
import { createBIMStore, emptyModel } from './bim-store';
import {
  applyWallPreset, wallTotalThickness, moveFinish, addFinish, analyzeWall, analyzeBeam, analyzeColumn, analyzeSlab, slabSpans, setSlabSpanDirection,
  addSlabOpening, removeSlabOpening, saveMemberType, applyMemberType, getMemberTypes, setWallHeight, editBeam, type Result,
} from './member-model';

const base = { name: 'x', discipline: 'structural' as const, storeyId: 's1', layer: '0', material: 'concrete', ifcClass: '', props: {}, confidence: 1 };
const wall = (id: string, o: Partial<WallElement> = {}): WallElement => ({ ...base, id, kind: 'wall', path: [{ x: 0, y: 0 }, { x: 5, y: 0 }], closed: false, thickness: 0.2, height: 3, baseOffset: 0, justification: 'center', function: 'partition', finishes: [], ...o });
const beam = (o: Partial<BeamElement> = {}): BeamElement => ({ ...base, id: 'b1', kind: 'beam', start: { x: 0, y: 0 }, end: { x: 0, y: 6 }, profile: 'rect', width: 0.25, depth: 0.45, flangeWidth: 0.6, flangeThickness: 0.1, webThickness: 0.25, topZ: 3, ...o });
const col = (o: Partial<ColumnElement> = {}): ColumnElement => ({ ...base, id: 'c1', kind: 'column', position: { x: 0, y: 0 }, shape: 'rect', width: 0.3, depth: 0.3, webThickness: 0.1, flangeThickness: 0.1, height: 3, baseOffset: 0, rotation: 0, ...o });
const rect = (w: number, h: number): Vec2[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const slab = (o: Partial<SlabElement> = {}): SlabElement => ({ ...base, id: 'sl1', kind: 'slab', boundary: rect(6, 4), holes: [], thickness: 0.2, topZ: 0, spanDirection: 0, slabType: 'floor', ...o });
const mk = (els: BIMElement[]): BIMModel => ({ ...emptyModel(), elements: els });
const cmd = (r: Result) => { if (!r.ok) throw new Error(r.error); return r.command; };
const codes = (a: { warnings: { code: string }[] }) => a.warnings.map(w => w.code);
const signed = (p: Vec2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;

describe('member-model', () => {
  it('preset applies layers and totals', () => {
    const s = createBIMStore(mk([wall('w1')]));
    s.execute(cmd(applyWallPreset(s.getElement('w1') as WallElement, '150 blockwork + 15 plaster both sides')));
    const w = s.getElement('w1') as WallElement;
    expect(w.thickness).toBe(0.15); expect(w.material).toBe('blockwork'); expect(w.finishes).toHaveLength(2);
    expect(wallTotalThickness(w)).toBeCloseTo(0.18, 9);
    expect(applyWallPreset(w, 'nope').ok).toBe(false);
  });
  it('reorders finish layers', () => {
    const s = createBIMStore(mk([wall('w1')]));
    s.execute(cmd(addFinish(s.getElement('w1') as WallElement, { side: 'left', material: 'plaster', thickness: 0.01 })));
    s.execute(cmd(addFinish(s.getElement('w1') as WallElement, { side: 'left', material: 'tile', thickness: 0.02 })));
    s.execute(cmd(moveFinish(s.getElement('w1') as WallElement, 1, 0)));
    expect((s.getElement('w1') as WallElement).finishes.map(f => f.material)).toEqual(['tile', 'plaster']);
    expect(moveFinish(s.getElement('w1') as WallElement, 0, 5).ok).toBe(false);
  });
  it('fires warnings at thresholds', () => {
    const m = mk([]);
    expect(codes(analyzeWall(wall('a', { thickness: 0.1 }), m))).toContain('wall.slenderness');
    expect(codes(analyzeWall(wall('a', { thickness: 0.12 }), m))).not.toContain('wall.slenderness');
    expect(codes(analyzeWall(wall('a', { thickness: 0.14, function: 'load_bearing' }), m))).toEqual(expect.arrayContaining(['wall.slenderness', 'wall.minThickness']));
    expect(codes(analyzeBeam(beam({ depth: 0.25, width: 0.1 }), m))).toEqual(expect.arrayContaining(['beam.spanDepth', 'beam.minWidth']));
    expect(codes(analyzeBeam(beam({ width: 0.15, depth: 0.7 }), m))).toContain('beam.depthWidth');
    expect(codes(analyzeBeam(beam(), m))).toEqual([]);
    expect(codes(analyzeColumn(col({ width: 0.15, height: 3 }), m))).toEqual(['column.minDim', 'column.slenderness']);
    expect(codes(analyzeColumn(col(), m))).toEqual([]);
    const a = analyzeSlab(slab({ boundary: rect(8, 3), thickness: 0.09 }), m);
    expect(codes(a)).toEqual(expect.arrayContaining(['slab.minThickness', 'slab.spanThickness']));
    expect(a.derived.oneWay).toBe(1); expect(analyzeSlab(slab(), m).derived.oneWay).toBe(0);
    expect(codes(analyzeWall(wall('a', { thickness: 0.1 }), m, { wallSlenderness: 40 }))).toEqual([]);
  });
  it('derives slab span automatically and allows override', () => {
    expect(slabSpans(slab())?.auto).toBeCloseTo(Math.PI / 2, 6);
    const s = createBIMStore(mk([slab({ boundary: rect(3, 7) })]));
    s.execute(cmd(setSlabSpanDirection(s.getElement('sl1') as SlabElement, null)));
    expect((s.getElement('sl1') as SlabElement).spanDirection).toBeCloseTo(0, 6);
    s.execute(cmd(setSlabSpanDirection(s.getElement('sl1') as SlabElement, 1)));
    const e = s.getElement('sl1') as SlabElement; expect(e.spanDirection).toBe(1); expect(e.props.spanAuto).toBe(false);
  });
  it('validates slab openings', () => {
    const s = createBIMStore(mk([slab()])), g = () => s.getElement('sl1') as SlabElement;
    s.execute(cmd(addSlabOpening(g(), { shape: 'rect', center: { x: 2, y: 2 }, width: 1, height: 1 })));
    expect(signed(g().holes[0])).toBeLessThan(0);
    expect(addSlabOpening(g(), { shape: 'circle', center: { x: 2.4, y: 2 }, width: 0.6, height: 0 }).ok).toBe(false);
    expect([addSlabOpening(g(), { shape: 'rect', center: { x: 5.9, y: 2 }, width: 1, height: 1 }).ok, addSlabOpening(g(), { shape: 'rect', center: { x: 2, y: 2 }, width: -1, height: 1 }).ok]).toEqual([false, false]);
    s.execute(cmd(addSlabOpening(g(), { shape: 'circle', center: { x: 4.5, y: 2 }, width: 0.8, height: 0 })));
    expect(g().holes).toHaveLength(2); expect(g().holes[1]).toHaveLength(32);
    s.execute(cmd(removeSlabOpening(g(), 0))); expect(g().holes).toHaveLength(1);
  });
  it('saves and applies member types as one undo step', () => {
    const s = createBIMStore(mk([wall('w1', { thickness: 0.3, finishes: [{ side: 'right', material: 'tile', thickness: 0.01 }] }), wall('w2'), wall('w3'), beam()]));
    s.execute(cmd(saveMemberType(s.getModel(), s.getElement('w1') as WallElement, 'RC300')));
    const t = getMemberTypes(s.getModel()); expect(t.map(x => x.kind)).toEqual(['wall']);
    s.execute(cmd(applyMemberType(s.getModel(), t[0].id, ['w2', 'w3', 'b1'])));
    expect((s.getElement('w2') as WallElement).thickness).toBe(0.3); expect((s.getElement('w3') as WallElement).finishes).toHaveLength(1);
    expect(s.undo()).toBe(true); expect((s.getElement('w2') as WallElement).thickness).toBe(0.2); expect((s.getElement('w3') as WallElement).thickness).toBe(0.2);
    expect(getMemberTypes(s.getModel())).toHaveLength(1);
  });
  it('each editor command is one undo step and bad input never throws', () => {
    const s = createBIMStore(mk([wall('w1'), beam()]));
    s.execute(cmd(setWallHeight(s.getElement('w1') as WallElement, 3.5)));
    s.execute(cmd(editBeam(s.getElement('b1') as BeamElement, { profile: 'I', flangeWidth: 0.3, webThickness: 0.012, flangeThickness: 0.02 })));
    expect(s.historyLabels().undo).toHaveLength(2);
    s.undo(); expect((s.getElement('b1') as BeamElement).profile).toBe('rect'); expect((s.getElement('w1') as WallElement).height).toBe(3.5);
    s.undo(); expect((s.getElement('w1') as WallElement).height).toBe(3);
    expect(setWallHeight(wall('w9'), NaN).ok).toBe(false);
    expect(editBeam(beam(), { profile: 'T', flangeThickness: 0.5 }).ok).toBe(false);
    expect(setWallHeight(wall('w9', { locked: true }), 3).ok).toBe(false);
  });
});

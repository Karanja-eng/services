import { describe, it, expect } from 'vitest';
import type { DrawEntity, DrawingDoc, DetailDef, BIMModel, ToolContext, Vec2 } from './bim-contract';
import { generateDetail, createDetailCallout, makeDetailTab } from './detail-engine';
import { autoMaterialCallouts, wrapText, textNote, signedArea } from './annotations';
import { LeaderTool, TextNoteTool, SectionMarkTool, DetailBubbleTool, RevisionCloudTool, MaterialCalloutTool } from './annotation-tools';

const st = { layer: 'S' };
const doc = (entities: DrawEntity[], scale = 100): DrawingDoc => ({ id: 'src', name: 'P', kind: 'plan', scale, entities, blocks: {}, layers: [], bounds: { min: { x: -10, y: -10 }, max: { x: 10, y: 10 } } });
const det = (o: Partial<DetailDef> = {}): DetailDef => ({ id: 'D1', name: 'Eaves', sourceViewId: 'src', shape: 'circle', center: { x: 0, y: 0 }, radius: 2, scale: 20, number: '3', ...o });
const len = (e: DrawEntity): number => (e.type === 'line' ? Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) : 0);
const sq = (x: number, y = 0, s = 1): Vec2[] => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
const texts = (es: DrawEntity[]): string[] => es.flatMap((e) => (e.type === 'text' ? [e.content] : []));

describe('detail engine', () => {
  it('clips lines to circle, keeps inside, drops outside, adds title', () => {
    const r = generateDetail(doc([{ id: 'l1', style: st, type: 'line', a: { x: -10, y: 0 }, b: { x: 10, y: 0 } }, { id: 'l2', style: st, type: 'line', a: { x: 0, y: 5 }, b: { x: 1, y: 5 } }, { id: 'l3', style: st, type: 'line', a: { x: -1, y: -1 }, b: { x: 1, y: 1 } }]), det());
    const ls = r.entities.filter((e) => e.style.layer === 'S');
    expect(ls).toHaveLength(2);
    expect(len(ls[0])).toBeCloseTo(4, 3);
    expect(len(ls[1])).toBeCloseTo(2 * Math.SQRT2, 6);
    expect(r.kind).toBe('detail');
    expect(texts(r.entities)).toContain('DETAIL 3  1:20');
    expect(makeDetailTab(det()).kind).toBe('detail');
  });
  it('intersects hatches with region and rescales pattern', () => {
    const r = generateDetail(doc([{ id: 'h', style: st, type: 'hatch', polygons: [{ outer: sq(0, 0, 4), holes: [] }], pattern: 'ANSI31', scale: 1, angle: 0 }]), det({ shape: 'rect', size: { x: 2, y: 2 } }));
    const h = r.entities.find((e) => e.type === 'hatch' && e.style.layer === 'S');
    expect(h?.type === 'hatch' && h.polygons.reduce((a, p) => a + Math.abs(signedArea(p.outer)), 0)).toBeCloseTo(1, 6);
    expect(h?.type === 'hatch' && h.scale).toBeCloseTo(0.2, 9);
  });
  it('keeps text anchored inside with rescaled height, drops outside', () => {
    const t = (id: string, x: number): DrawEntity => ({ id, style: st, type: 'text', position: { x, y: x }, height: 0.25, rotation: 0, content: id, anchor: 'left' });
    const r = generateDetail(doc([t('in', 0.5), t('out', 5)]), det());
    const ts = r.entities.filter((e) => e.type === 'text' && e.style.layer === 'S');
    expect(ts).toHaveLength(1);
    expect(ts[0].type === 'text' && ts[0].height).toBeCloseTo((2.5 * 20) / 1000, 9);
  });
  it('draws zig-zag break boundary and callout', () => {
    const r = generateDetail(doc([]), det({ shape: 'rect', size: { x: 4, y: 4 } }));
    const b = r.entities.find((e) => e.style.layer === 'A-DETL-BRK');
    expect(b?.type === 'polyline' && b.closed && b.points.length).toBeGreaterThan(8);
    const c = createDetailCallout(det({ sheetRef: 'A-501' }));
    expect(texts(c)).toEqual(['3', 'A-501']);
  });
});

describe('annotations', () => {
  it('autoMaterialCallouts dedupes by material', () => {
    const model = { elements: [{ id: 'w1', kind: 'wall', material: 'brick', thickness: 0.2 }, { id: 'w2', kind: 'wall', material: 'brick', thickness: 0.2 }], materials: { brick: { id: 'brick', name: 'Brick', hatch: 'ANSI31' }, concrete: { id: 'concrete', name: 'Concrete', hatch: 'AR-CONC' } } } as unknown as BIMModel;
    const h = (id: string, x: number, src?: string, pattern = 'ANSI31'): DrawEntity => ({ id, style: st, type: 'hatch', polygons: [{ outer: sq(x), holes: [] }], pattern, scale: 1, angle: 0, ...(src ? { sourceId: src } : {}) });
    const cs = autoMaterialCallouts({ ...doc([h('a', 0, 'w1'), h('b', 3, 'w2'), h('c', 6, undefined, 'AR-CONC')]), kind: 'section', scale: 50 }, model);
    expect(texts(cs).sort()).toEqual(['200mm BRICK', 'CONCRETE']);
    expect(cs.filter((e) => e.type === 'leader')).toHaveLength(2);
  });
  it('word wraps deterministically', () => {
    expect(wrapText('ab cd ef', 1, 3)).toEqual(['ab cd', 'ef']);
    const a = textNote({ x: 0, y: 0 }, 'the quick brown fox jumps', { width: 30 }, { scale: 100 }), b = textNote({ x: 0, y: 0 }, 'the quick brown fox jumps', { width: 30 }, { scale: 100 });
    expect(a).toEqual(b);
    expect(texts(a).length).toBeGreaterThan(1);
  });
});

describe('tools', () => {
  const mk = () => { const got: DrawEntity[] = []; const c: ToolContext = { snap: (p) => ({ point: p, kind: 'none', guides: [] }), commit: (e) => { got.push(...e); }, style: { layer: 'T' }, pxToWorld: 0.01 }; return { c, got }; };
  it('produce entities from scripted input', () => {
    const { c, got } = mk();
    const l = new LeaderTool(50); l.pointerDown(c, { x: 0, y: 0 }, 0); l.pointerDown(c, { x: 1, y: 1 }, 0); l.text(c, 'SEE NOTE'); l.key(c, 'Enter');
    expect(got.map((e) => e.type)).toEqual(['leader', 'text']);
    const t = new TextNoteTool(50); t.text(c, 'HELLO'); t.pointerDown(c, { x: 2, y: 2 }, 0);
    expect(texts(got)).toContain('HELLO');
    const s = new SectionMarkTool(50, 'B'); s.pointerDown(c, { x: 0, y: 0 }, 0); s.pointerDown(c, { x: 5, y: 0 }, 0); s.pointerDown(c, { x: 2, y: -1 }, 0);
    expect(texts(got).filter((x) => x === 'B')).toHaveLength(2);
    const m = new MaterialCalloutTool(50); m.pointerDown(c, { x: 0, y: 0 }, 0); m.pointerDown(c, { x: 1, y: 1 }, 0); m.text(c, '20 cement plaster'); m.key(c, 'Enter');
    expect(texts(got)).toContain('20mm CEMENT PLASTER');
    const d = new DetailBubbleTool(50); d.text(c, '4/A-502'); d.pointerDown(c, { x: 0, y: 0 }, 0); d.pointerDown(c, { x: 1, y: 0 }, 0);
    expect(d.lastDef?.radius).toBe(1);
    const r = new RevisionCloudTool(50); [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }].forEach((p) => r.pointerDown(c, p, 0)); r.key(c, 'Enter');
    const cl = got[got.length - 1];
    expect(cl.type === 'polyline' && cl.closed && (cl.bulges ?? []).every((v) => v === 0.5)).toBe(true);
  });
});

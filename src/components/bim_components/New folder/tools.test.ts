import { describe, expect, it } from 'vitest';
import type { DrawEntity, ToolContext, Vec2 } from './bim-contract';
import { closestOnSeg, tessellateSpline } from './geom-core';
import { ArcTool, CircleTool, LineTool, PolylineTool, RectangleTool, SplineTool, type DrawTool } from './tools';
import { ToolController } from './tool-controller';

const P = (x: number, y: number): Vec2 => ({ x, y });
const guide: DrawEntity = { id: 'g', style: { layer: 'snap' }, type: 'line', a: P(0, 0), b: P(1, 1) };
function host(): { c: ToolContext; groups: DrawEntity[][] } {
  const groups: DrawEntity[][] = [];
  const c: ToolContext = { snap: raw => ({ point: raw, kind: 'none', guides: [guide] }), commit: e => { groups.push(e); }, style: { layer: 'A' }, pxToWorld: 0.01 };
  return { c, groups };
}
const click = (t: DrawTool, c: ToolContext, ...ps: Vec2[]): void => ps.forEach(p => t.pointerDown(c, p, 0));
function only<T extends DrawEntity['type']>(g: DrawEntity[][], type: T, i = 0): Extract<DrawEntity, { type: T }> {
  const e = g[i]?.[0];
  expect(e?.type).toBe(type);
  return e as Extract<DrawEntity, { type: T }>;
}

describe('drawing tools', () => {
  it('line: close commits one group; right-click finishes', () => {
    const { c, groups } = host(), t = new LineTool();
    click(t, c, P(0, 0), P(1, 0), P(1, 1)); t.key(c, 'c');
    click(t, c, P(0, 0), P(2, 0)); t.pointerDown(c, P(9, 9), 2);
    expect(groups.map(g => g.length)).toEqual([3, 1]);
  });
  it('line: typed input, distance then direction, undo, bad input', () => {
    const { c, groups } = host(), t = new LineTool();
    click(t, c, P(0, 0)); t.pointerMove(c, P(1, 0)); t.text(c, '5000'); t.text(c, '@2000<90');
    t.text(c, '3.5m'); click(t, c, P(6, 2));
    t.text(c, 'abc,'); expect(t.prompt()).toContain('Invalid');
    click(t, c, P(NaN, 0)); t.key(c, 'Backspace'); t.key(c, 'Enter');
    expect(groups[0]).toHaveLength(2);
    const b = (groups[0]![1] as Extract<DrawEntity, { type: 'line' }>).b;
    expect(b.x).toBeCloseTo(5); expect(b.y).toBeCloseTo(2);
  });
  it('polyline: tangent arc bulge, close, undo', () => {
    const { c, groups } = host(), t = new PolylineTool();
    click(t, c, P(0, 0), P(1, 0)); t.key(c, 'A'); click(t, c, P(1, 1)); t.key(c, 'L');
    click(t, c, P(0, 1), P(5, 5)); t.key(c, 'U'); t.key(c, 'C');
    const e = only(groups, 'polyline');
    expect(e.closed).toBe(true); expect(e.points).toHaveLength(4); expect(e.bulges?.[1]).toBeCloseTo(1);
  });
  it('arc: 3-point (CW swapped) and start-end-radius', () => {
    const { c, groups } = host(), t = new ArcTool();
    click(t, c, P(-1, 0), P(0, 1), P(1, 0));
    t.setMode('start-end-radius'); click(t, c, P(1, 0), P(0, 1)); t.text(c, '1000');
    const a = only(groups, 'arc'), b = only(groups, 'arc', 1);
    expect(a.radius).toBeCloseTo(1); expect(a.start).toBeCloseTo(0); expect(a.end).toBeCloseTo(Math.PI);
    expect(b.center.x).toBeCloseTo(0); expect(b.center.y).toBeCloseTo(0); expect(b.end).toBeCloseTo(Math.PI / 2);
  });
  it('rectangle: typed w,h with fillet bulges', () => {
    const { c, groups } = host(), t = new RectangleTool();
    t.setCorner('fillet', 0.2); click(t, c, P(0, 0)); t.text(c, '2000,1000');
    const e = only(groups, 'polyline');
    expect(e.points).toHaveLength(8);
    expect(e.bulges?.filter(k => Math.abs(k - Math.tan(Math.PI / 8)) < 1e-9)).toHaveLength(4);
  });
  it('circle: diameter and tan-tan-radius', () => {
    const { c, groups } = host();
    const lines: DrawEntity[] = [{ ...guide, a: P(0, 0), b: P(5, 0) }, { ...guide, a: P(0, 0), b: P(0, 5) }];
    const t = new CircleTool(p => lines[p.x > p.y ? 0 : 1]);
    t.setMode('centre-diameter'); click(t, c, P(0, 0)); t.text(c, '2000');
    t.setMode('tan-tan-radius'); click(t, c, P(1, 0), P(0, 1)); t.text(c, '1000');
    expect(only(groups, 'circle').radius).toBeCloseTo(1);
    const k = only(groups, 'circle', 1);
    expect(k.center.x).toBeCloseTo(1); expect(k.center.y).toBeCloseTo(1);
  });
  it('spline: passes through fit points', () => {
    const { c, groups } = host(), t = new SplineTool(), pts = [P(0, 0), P(1, 1), P(2, 0), P(3, 1), P(4, 0)];
    click(t, c, ...pts); expect(t.preview().length).toBeGreaterThan(1); t.key(c, 'Enter');
    const s = only(groups, 'spline'), f = tessellateSpline(s.degree, s.controlPoints, s.knots, undefined, false, 1e-5);
    for (const p of pts) expect(Math.min(...f.slice(1).map((b, i) => closestOnSeg(p, f[i]!, b).dist))).toBeLessThan(0.01);
  });
  it('controller: aliases, guides, Esc, Space, dispose', () => {
    const { c, groups } = host(), k = new ToolController(c);
    let n = 0; k.onChange(() => n++);
    expect(k.setTool('zz')).toBe(false); expect(k.setTool('REC')).toBe(true);
    k.pointerDown(P(0, 0)); k.pointerMove(P(1, 1));
    expect(k.previewEntities()).toContain(guide);
    k.key('Escape'); expect(k.activeTool?.name).toBe('rectangle');
    k.key('Escape'); expect(k.activeTool).toBeNull();
    k.key(' '); expect(k.getPrompt()).toContain('RECTANG');
    expect(groups).toHaveLength(0); expect(n).toBeGreaterThan(0);
    k.dispose(); expect(k.setTool('l')).toBe(false);
  });
});

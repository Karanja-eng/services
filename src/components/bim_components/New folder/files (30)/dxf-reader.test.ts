import { describe, expect, it } from 'vitest';
import { aciToHex, entityToPolylines, flattenInserts, parseCad, parseDxf } from './dxf-reader';

const g = (...a: (string | number)[]) => a.map(String).join('\n') + '\n';
const sec = (n: string, b: string) => g(0, 'SECTION', 2, n) + b + g(0, 'ENDSEC');
const mk = (ents: string, o: { u?: number; blocks?: string } = {}) => sec('HEADER', g(9, '$ACADVER', 1, 'AC1027') + (o.u === undefined ? '' : g(9, '$INSUNITS', 70, o.u))) + sec('BLOCKS', o.blocks ?? '') + sec('ENTITIES', ents) + g(0, 'EOF');
const blk = (name: string, ents: string) => g(0, 'BLOCK', 8, '0', 2, name, 70, 0, 10, 0, 20, 0, 30, 0) + ents + g(0, 'ENDBLK');
const line = (l: string, x1: number, y1: number, x2: number, y2: number) => g(0, 'LINE', 8, l, 10, x1, 20, y1, 30, 0, 11, x2, 21, y2, 31, 0);
const ins = (l: string, name: string, x: number, y: number, ...x2: (string | number)[]) => g(0, 'INSERT', 8, l, 2, name, 10, x, 20, y, 30, 0, ...x2);
const bin = (gs: [number, string | number][]) => {
  const o: number[] = [...'AutoCAD Binary DXF'].map(c => c.charCodeAt(0)).concat([13, 10, 26, 0]);
  for (const [c, v] of gs) {
    o.push(c & 255, c >> 8);
    if (typeof v === 'string') { for (const ch of v) o.push(ch.charCodeAt(0)); o.push(0) }
    else if (c >= 10 && c <= 59) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); o.push(...b) }
    else o.push(v & 255, (v >> 8) & 255);
  }
  return Uint8Array.from(o);
};

describe('dxf-reader', () => {
  it('reads every entity type and counts skipped ones', () => {
    const e = line('A', 0, 0, 1, 1) + g(0, 'CIRCLE', 8, 'A', 10, 1, 20, 1, 30, 0, 40, 2) + g(0, 'ARC', 10, 0, 20, 0, 40, 1, 50, 0, 51, 90)
      + g(0, 'ELLIPSE', 10, 0, 20, 0, 30, 0, 11, 2, 21, 0, 31, 0, 40, 0.5, 41, 0, 42, 6.283185307)
      + g(0, 'SPLINE', 70, 8, 71, 2, 72, 6, 73, 3, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 10, 0, 20, 0, 30, 0, 10, 1, 20, 1, 30, 0, 10, 2, 20, 0, 30, 0)
      + g(0, 'TEXT', 10, 1, 20, 1, 30, 0, 40, 0.2, 1, 'Hi %%c10', 50, 0) + g(0, 'MTEXT', 10, 0, 20, 0, 30, 0, 40, 0.2, 1, '{\\fArial;A\\Pb}')
      + g(0, 'DIMENSION', 2, '*D1', 70, 0, 10, 0, 20, 0, 13, 0, 23, 0, 14, 5, 24, 0, 42, 5, 1, '<>') + g(0, 'SOLID', 10, 0, 20, 0, 11, 1, 21, 0, 12, 0, 22, 1, 13, 1, 23, 1)
      + g(0, '3DFACE', 10, 0, 20, 0, 30, 0, 11, 1, 21, 0, 31, 0, 12, 1, 22, 1, 32, 0, 13, 1, 23, 1, 33, 0) + g(0, 'POINT', 10, 3, 20, 3, 30, 0)
      + g(0, 'LEADER', 10, 0, 20, 0, 10, 1, 20, 1) + g(0, 'IMAGE', 8, 'A') + g(0, 'IMAGE', 8, 'A')
      + g(0, 'POLYLINE', 70, 1) + g(0, 'VERTEX', 10, 0, 20, 0) + g(0, 'VERTEX', 10, 2, 20, 0, 42, 1) + g(0, 'VERTEX', 10, 2, 20, 2) + g(0, 'SEQEND');
    const r = parseDxf(mk(e)), es = r.doc.entities;
    expect(new Set(es.map(x => x.type))).toEqual(new Set(['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE', 'TEXT', 'DIMENSION', 'SOLID', 'FACE3D', 'POINT', 'LEADER', 'POLYLINE']));
    expect(r.warnings.join()).toContain('IMAGE×2');
    expect(es.filter(x => x.type === 'TEXT').map(x => (x.type === 'TEXT' ? x.content : ''))).toEqual(['Hi Ø10', 'A\nb']);
    const pl = es.find(x => x.type === 'POLYLINE');
    expect(pl && pl.type === 'POLYLINE' && pl.bulges).toEqual([0, 1, 0]);
  });
  it('LWPOLYLINE bulge and HATCH edge path', () => {
    const lw = g(0, 'LWPOLYLINE', 8, '0', 90, 3, 70, 1, 10, 0, 20, 0, 42, 1, 10, 4, 20, 0, 10, 4, 20, 3);
    const hc = g(0, 'HATCH', 8, '0', 10, 0, 20, 0, 30, 0, 210, 0, 220, 0, 230, 1, 2, 'SOLID', 70, 1, 71, 0, 91, 1, 92, 1, 93, 4, 72, 1, 10, 0, 20, 0, 11, 4, 21, 0, 72, 1, 10, 4, 20, 0, 11, 4, 21, 3, 72, 1, 10, 4, 20, 3, 11, 0, 21, 3, 72, 1, 10, 0, 20, 3, 11, 0, 21, 0, 97, 0, 75, 0, 76, 1, 98, 0)
      + g(0, 'HATCH', 8, '0', 2, 'ANSI31', 70, 0, 91, 1, 92, 1, 93, 2, 72, 2, 10, 0, 20, 0, 40, 1, 50, 0, 51, 180, 73, 1, 72, 1, 10, -1, 20, 0, 11, 1, 21, 0, 97, 0, 75, 0, 76, 1, 98, 0);
    const es = parseDxf(mk(lw + hc)).doc.entities;
    const [p, h1, h2] = es;
    expect(p.type === 'POLYLINE' && p.bulges[0] === 1 && p.closed).toBe(true);
    expect(entityToPolylines(p, 0.01)[0].points.length).toBeGreaterThan(3);
    expect(h1.type === 'HATCH' && h1.loops[0].points.length === 4 && h1.loops[0].external && h1.solid).toBe(true);
    expect(h2.type === 'HATCH' && h2.loops[0].points.length > 3 && !h2.solid).toBe(true);
  });
  it('flattens nested INSERT with rotation, scale, mirror and layer inheritance', () => {
    const d = parseDxf(mk(ins('WALL', 'B', 10, 0, 41, 2, 42, -1, 50, 90), { blocks: blk('A', line('0', 0, 0, 1, 1)) + blk('B', ins('0', 'A', 2, 0)) })).doc;
    const out = flattenInserts(d), l = out.find(x => x.type === 'LINE');
    expect(out.filter(x => x.type === 'INSERT').length).toBe(1);
    if (!l || l.type !== 'LINE') throw new Error('no line');
    expect(l.layer).toBe('WALL');
    expect(l.a.x).toBeCloseTo(10); expect(l.a.y).toBeCloseTo(4); expect(l.b.x).toBeCloseTo(11); expect(l.b.y).toBeCloseTo(6);
  });
  it('explodes MINSERT 2x3 and survives block cycles', () => {
    const d = parseDxf(mk(ins('0', 'C', 0, 0, 70, 3, 71, 2, 44, 5, 45, 4), { blocks: blk('C', line('0', 0, 0, 1, 0)) })).doc;
    const ls = flattenInserts(d).filter(x => x.type === 'LINE');
    expect(ls.length).toBe(6);
    expect(new Set(ls.map(x => (x.type === 'LINE' ? `${x.a.x},${x.a.y}` : '')))).toEqual(new Set(['0,0', '5,0', '10,0', '0,4', '5,4', '10,4'])); const cy = parseDxf(mk(ins('0', 'X', 0, 0), { blocks: blk('X', ins('0', 'X', 1, 0) + line('0', 0, 0, 1, 0)) })).doc;
    expect(flattenInserts(cy).filter(x => x.type === 'LINE').length).toBe(1);
  });
  it('handles negative extrusion arcs', () => {
    const a = parseDxf(mk(g(0, 'ARC', 8, '0', 10, 1, 20, 2, 30, 0, 40, 3, 50, 0, 51, 90, 210, 0, 220, 0, 230, -1))).doc.entities[0];
    if (a.type !== 'ARC') throw new Error('not arc');
    expect(a.center.x).toBeCloseTo(-1); expect(a.center.y).toBeCloseTo(2); expect(a.start).toBeCloseTo(Math.PI / 2); expect(a.end).toBeCloseTo(Math.PI);
  });
  it('resolves units', () => {
    const l = line('0', 0, 0, 5000, 10), a = parseDxf(mk(l, { u: 4 })).doc, b = parseDxf(mk(l)).doc;
    expect(a.units).toBe('mm'); expect(a.unitScaleToMetres).toBe(0.001); expect(a.unitsGuessed).toBe(false); expect(b.units).toBe('mm'); expect(b.unitsGuessed).toBe(true);
  });
  it('round-trips binary DXF', () => {
    const asc = parseDxf(g(0, 'SECTION', 2, 'ENTITIES') + line('L1', 1, 2, 3, 4) + g(0, 'CIRCLE', 8, 'L1', 10, 5, 20, 6, 30, 0, 40, 2.5) + g(0, 'ENDSEC') + g(0, 'EOF'));
    const b = parseDxf(bin([[0, 'SECTION'], [2, 'ENTITIES'], [0, 'LINE'], [8, 'L1'], [10, 1], [20, 2], [30, 0], [11, 3], [21, 4], [31, 0], [0, 'CIRCLE'], [8, 'L1'], [10, 5], [20, 6], [30, 0], [40, 2.5], [62, 3], [0, 'ENDSEC'], [0, 'EOF']]));
    expect(b.doc.entities.length).toBe(2);
    expect(b.doc.entities.map(e => ({ ...e, color: null }))).toEqual(asc.doc.entities);
  });
  it('never throws on truncated or unsupported input', async () => {
    const s = mk(line('0', 0, 0, 1, 1).repeat(20) + g(0, 'CIRCLE', 10, 1));
    const r = parseDxf(s.slice(0, Math.floor(s.length * 0.7)));
    expect(r.warnings.length).toBeGreaterThan(0); expect(r.doc.entities.length).toBeGreaterThan(0);
    expect(() => parseDxf('garbage\x00\xff')).not.toThrow();
    const c = await parseCad(new ArrayBuffer(8), 'a.dwg');
    expect(c.warnings.length).toBe(1);
  });
  it('maps ACI colours', () => {
    expect([1, 7, 10, 11, 20, 40, 250, 255].map(aciToHex)).toEqual(['#FF0000', '#FFFFFF', '#FF0000', '#FF7F7F', '#FF3F00', '#FFBF00', '#333333', '#FFFFFF']);
  });
});

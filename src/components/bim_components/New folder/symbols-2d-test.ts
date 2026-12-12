import { describe, expect, it } from 'vitest';
import { FAMILY_IDS } from './bim-contract';
import type { DrawEntity, Symbol2DParams, Vec2 } from './bim-contract';
import { buildSymbol2D, symbolBlocks } from './symbols-2d';
import { getFamilyCatalog, matchBlockToFamily } from './symbol-match';

type Arc = Extract<DrawEntity, { type: 'arc' }>;
const P: Symbol2DParams = { position: { x: 0, y: 0 }, rotation: 0, width: 0, depth: 0 };
const TAU = Math.PI * 2;
const fin = (x: unknown): boolean => (typeof x === 'number' ? Number.isFinite(x) : Array.isArray(x) ? x.every(fin) : x !== null && typeof x === 'object' ? Object.values(x).every(fin) : true);
const swings = (es: DrawEntity[]): Arc[] => es.filter((e): e is Arc => e.type === 'arc' && e.id.endsWith('-swing'));
const span = (a: Arc): number => (((a.end - a.start) % TAU) + TAU) % TAU;
const pts = (es: DrawEntity[]): Vec2[] => es.flatMap((e) => (e.type === 'line' ? [e.a, e.b] : e.type === 'polyline' ? e.points : []));

describe('symbols-2d', () => {
  it('builds every family with finite, uniquely-identified entities', () => {
    for (const f of FAMILY_IDS) {
      const es = buildSymbol2D(f, P);
      expect(es.length, f).toBeGreaterThan(0);
      expect(es.every(fin), f).toBe(true);
      expect(es.some((e) => e.style.layer === 'X-WARN'), f).toBe(false);
      expect(new Set(es.map((e) => e.id)).size, f).toBe(es.length);
    }
  });
  it('door swing arc radius = width and spans 90°', () => {
    for (const [rot, s] of [[0, 1], [0.7, -1]] as const) {
      const [a] = swings(buildSymbol2D('door.single', { ...P, width: 0.9, rotation: rot, swingSide: s }));
      if (!a) throw new Error('no swing arc');
      expect(a.radius).toBeCloseTo(0.9, 9);
      expect(span(a)).toBeCloseTo(Math.PI / 2, 9);
    }
    const d = swings(buildSymbol2D('door.double', { ...P, width: 1.6 }));
    expect(d.length).toBe(2);
    for (const a of d) expect(a.radius).toBeCloseTo(0.8, 9);
  });
  it('mirrored door flips hinge', () => {
    const [m] = swings(buildSymbol2D('door.single', { ...P, width: 0.9, hinge: 'left', mirrored: true }));
    const [r] = swings(buildSymbol2D('door.single', { ...P, width: 0.9, hinge: 'right' }));
    const [l] = swings(buildSymbol2D('door.single', { ...P, width: 0.9, hinge: 'left' }));
    if (!m || !r || !l) throw new Error('missing arc');
    expect(m.center.x).toBeCloseTo(r.center.x, 9);
    expect(m.center.y).toBeCloseTo(r.center.y, 9);
    expect(m.start).toBeCloseTo(r.start, 9);
    expect(Math.abs(m.center.x - l.center.x)).toBeGreaterThan(0.5);
  });
  it('rotated symbol bounds match expected', () => {
    const p = pts(buildSymbol2D('furn.bed_double', { ...P, position: { x: 10, y: 5 }, rotation: Math.PI / 2, width: 1.5, depth: 2 }));
    const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
    expect(Math.min(...xs)).toBeCloseTo(9, 9); expect(Math.max(...xs)).toBeCloseTo(11, 9);
    expect(Math.min(...ys)).toBeCloseTo(4.25, 9); expect(Math.max(...ys)).toBeCloseTo(5.75, 9);
  });
  it('stair risers = tread lines + 1', () => {
    for (const [f, n] of [['stair.straight', 12], ['stair.L', 16], ['stair.U', 17], ['stair.U', 3]] as const) {
      const es = buildSymbol2D(f, { ...P, risers: n, treadDepth: 0.25 });
      expect(es.filter((e) => e.type === 'line' && e.id.endsWith('-tread')).length, `${f}/${n}`).toBe(n - 1);
      expect(es.some((e) => e.type === 'text' && e.content === 'UP')).toBe(true);
    }
  });
  it('unknown family → generic box + warning, blocks and catalog complete', () => {
    const es = buildSymbol2D('foo.bar', P);
    expect(es.some((e) => e.style.layer === 'X-WARN')).toBe(true);
    expect(es.some((e) => e.type === 'text' && e.content === '?')).toBe(true);
    const b = symbolBlocks();
    expect(Object.keys(b).length).toBe(FAMILY_IDS.length);
    expect(b['door_single']?.length).toBeGreaterThan(0);
    expect(getFamilyCatalog().length).toBe(FAMILY_IDS.length);
  });
});
describe('matchBlockToFamily', () => {
  const T: [string, string][] = [
    ['DOOR', 'door.single'], ['D1', 'door.single'], ['FLUSH DOOR', 'door.single'], ['DR-900', 'door.single'], ['DOUBLE_DOOR', 'door.double'],
    ['SLIDING DOOR', 'door.sliding'], ['BIFOLD', 'door.folding'], ['WDW', 'window.casement'], ['W1', 'window.casement'], ['SLIDING WINDOW', 'window.sliding'],
    ['FIXED GLAZING', 'window.fixed'], ['STAIRCASE', 'stair.straight'], ['DOGLEG STAIR', 'stair.U'], ['WC', 'san.wc'], ['WHB', 'san.basin'],
    ['SHW', 'san.shower'], ['BATH', 'san.bath'], ['KITCHEN SINK', 'san.sink'], ['13A', 'elec.socket'], ['TWIN SOCKET', 'elec.socket_double'],
    ['SW', 'elec.switch'], ['LP', 'elec.light_ceiling'], ['DB', 'elec.db_board'], ['EXTRACT FAN', 'hvac.extract_fan'], ['DUCT', 'hvac.diffuser'],
    ['SPLIT AC', 'hvac.split_ac'], ['SPRINKLER', 'fire.sprinkler'], ['SMOKE DETECTOR', 'fire.smoke_detector'], ['XREF$0$Single Bed', 'furn.bed_single'], ['SofaThreeSeater', 'furn.sofa'],
  ];
  it('matches a 30-name table', () => {
    for (const [n, f] of T) { const r = matchBlockToFamily(n); expect(r?.familyId, n).toBe(f); expect(r?.confidence ?? 0, n).toBeGreaterThan(0.3); }
  });
  it('uses attributes, bbox and returns null on noise', () => {
    expect(matchBlockToFamily('BLK_01', { TYPE: 'WASH BASIN' })?.familyId).toBe('san.basin');
    expect(matchBlockToFamily('SD', {}, { w: 0.15, h: 0.15 })?.familyId).toBe('fire.smoke_detector');
    expect(matchBlockToFamily('BED', {}, { w: 0.9, h: 2 })?.familyId).toBe('furn.bed_single');
    expect(matchBlockToFamily('UNKNOWN_THING')).toBeNull();
  });
});
import { describe, it, expect } from 'vitest';
import { recognizeWallsAndOpenings } from './recog-walls';
import type { RawEntity, RecogInput, Vec2, WallElement, DoorElement, WindowElement } from './bim-contract';

let hn = 0;
const B = { color: null, linetype: 'CONTINUOUS', space: 'model' as const };
const L = (ax: number, ay: number, bx: number, by: number, layer = 'A-WALL', linetype = 'CONTINUOUS'): RawEntity =>
  ({ ...B, linetype, handle: `h${hn++}`, layer, type: 'LINE', a: { x: ax, y: ay, z: 0 }, b: { x: bx, y: by, z: 0 } });
const A = (c: Vec2, r: number, s: number, e: number, layer = 'A-DOOR'): RawEntity => ({ ...B, handle: `h${hn++}`, layer, type: 'ARC', center: c, radius: r, start: s, end: e, z: 0 });
const T = (x: number, y: number, content: string): RawEntity => ({ ...B, handle: `h${hn++}`, layer: 'A-ANNO', type: 'TEXT', position: { x, y }, height: 0.2, rotation: 0, content, width: 0 });
const run = (entities: RawEntity[], extra: Partial<RecogInput> = {}) => recognizeWallsAndOpenings({ entities, unitScale: 1, storeyId: 's1', sourceFileId: 'f1', layerDiscipline: () => 'architectural', layers: {}, ...extra });
const walls = (r: ReturnType<typeof run>) => r.elements.filter((e): e is WallElement => e.kind === 'wall');

function room(): RawEntity[] {
  return [
    L(-0.2, -0.2, 1, -0.2), L(1.9, -0.2, 4.2, -0.2), L(0, 0, 1, 0), L(1.9, 0, 4, 0), L(1, -0.2, 1, 0), L(1.9, -0.2, 1.9, 0),
    L(-0.2, 3.2, 1.5, 3.2), L(2.7, 3.2, 4.2, 3.2), L(0, 3, 1.5, 3), L(2.7, 3, 4, 3),
    L(1.5, 3, 2.7, 3, 'A-GLAZ'), L(1.5, 3.1, 2.7, 3.1, 'A-GLAZ'), L(1.5, 3.2, 2.7, 3.2, 'A-GLAZ'),
    L(-0.2, -0.2, -0.2, 3.2), L(0, 0, 0, 3), L(4, 0, 4, 3), L(4.2, -0.2, 4.2, 3.2),
    A({ x: 1, y: 0 }, 0.9, 0, Math.PI / 2), L(1, 0, 1, 0.9, 'A-DOOR'), T(2.1, 3.6, 'W2 1200x1200 SILL 900'),
  ];
}

describe('recognizeWallsAndOpenings', () => {
  it('rectangle room: 4 external walls, door with hinge/swing, hosted window from tag', () => {
    const r = run(room()), w = walls(r);
    expect(w).toHaveLength(4);
    w.forEach(x => { expect(x.thickness).toBeCloseTo(0.2, 6); expect(x.function).toBe('external'); expect(x.props.loopId).not.toBeNull(); });
    const bottom = w.find(x => Math.abs(x.path[0].y + 0.1) < 1e-6)!;
    expect(bottom.path[0].x).toBeCloseTo(-0.1, 6); expect(bottom.path[1].x).toBeCloseTo(4.1, 6);
    const doors = r.elements.filter((e): e is DoorElement => e.kind === 'door');
    expect(doors).toHaveLength(1);
    const d = doors[0];
    expect(d.hostWallId).toBe(bottom.id); expect(d.width).toBeCloseTo(0.9, 6); expect(d.distance).toBeCloseTo(1.55, 6);
    expect(d.hinge).toBe('left'); expect(d.swingSide).toBe(1); expect(d.familyId).toBe('door.single'); expect(d.height).toBeCloseTo(2.1);
    const win = r.elements.filter((e): e is WindowElement => e.kind === 'window');
    expect(win).toHaveLength(1);
    expect(win[0].hostWallId).not.toBeNull(); expect(win[0].width).toBeCloseTo(1.2, 6); expect(win[0].sillHeight).toBeCloseTo(0.9, 6);
    expect(win[0].name).toBe('W2'); expect(win[0].familyId).toBe('window.casement');
    expect(r.unresolved).toHaveLength(0);
  });

  it('T junction: stem extends to through-wall centreline, no opening at junction', () => {
    const r = run([L(0, 0, 6, 0), L(0, 0.2, 2.9, 0.2), L(3.1, 0.2, 6, 0.2), L(2.9, 0.2, 2.9, 3), L(3.1, 0.2, 3.1, 3)]);
    const w = walls(r);
    expect(w).toHaveLength(2);
    const stem = w.find(x => Math.abs(x.path[0].x - 3) < 1e-6)!;
    expect(Math.min(stem.path[0].y, stem.path[1].y)).toBeCloseTo(0.1, 6);
    expect(r.elements.some(e => e.kind === 'door' || e.kind === 'window')).toBe(false);
  });

  it('curved wall from concentric arcs emits bulge', () => {
    const r = run([A({ x: 0, y: 0 }, 2, 0, Math.PI / 2, 'A-WALL'), A({ x: 0, y: 0 }, 2.2, 0, Math.PI / 2, 'A-WALL')]);
    const w = walls(r);
    expect(w).toHaveLength(1);
    expect(w[0].thickness).toBeCloseTo(0.2, 6);
    expect(w[0].bulges?.[0]).toBeCloseTo(Math.tan(Math.PI / 8), 6);
  });

  it('single-line centreline wall gets default thickness', () => {
    const w = walls(run([L(0, 0, 5, 0, 'A-WALL-CL', 'CENTER')]));
    expect(w).toHaveLength(1); expect(w[0].thickness).toBeCloseTo(0.15); expect(w[0].confidence).toBeLessThan(0.7);
  });

  it('snaps thickness to common values and keeps source thickness', () => {
    const w = walls(run([L(0, 0, 4, 0), L(0, 0.148, 4, 0.148)]));
    expect(w).toHaveLength(1); expect(w[0].thickness).toBe(0.15); expect(w[0].props.sourceThickness).toBeCloseTo(0.148, 6);
  });

  it('reports stray wall-layer lines as unresolved and tolerates bad input', () => {
    const r = run([...room(), L(20, 20, 20.7, 20.4), L(NaN, 0, 1, 1)]);
    expect(walls(r)).toHaveLength(4);
    expect(r.unresolved).toHaveLength(1);
    expect(r.unresolved[0].bounds.min.x).toBeCloseTo(20); expect(r.unresolved[0].reason).toMatch(/not explained/);
  });

  it('processes 10 000 entities in under 1 s', () => {
    const es: RawEntity[] = [];
    for (let i = 0; i < 100; i++) for (let j = 0; j < 50; j++) es.push(L(i * 5, j * 3, i * 5 + 2, j * 3), L(i * 5, j * 3 + 0.2, i * 5 + 2, j * 3 + 0.2));
    const t0 = performance.now(), r = run(es);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(walls(r)).toHaveLength(5000);
  });
});

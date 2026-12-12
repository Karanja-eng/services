import { describe, expect, it } from 'vitest';
import type { BIMElement, BIMModel, Polygon, Vec2 } from './bim-contract';
import { createMaterial, defaultMaterials, exportMaterials, getMaterialDef, importMaterials, materialForElement } from './materials';
import { hatchPattern, hatchSegments, parsePat, patternToPat } from './hatch-patterns';
import { generateTexture, type TextureKind } from './textures';
import { applyWorldUV } from './three-materials';

const model = (materials: BIMModel['materials'] = {}): BIMModel => ({ materials, elements: [] } as unknown as BIMModel);
const ring = (a: number, b: number): Vec2[] => [{ x: a, y: a }, { x: b, y: a }, { x: b, y: b }, { x: a, y: b }];
const square: Polygon = { outer: ring(0, 1), holes: [] };
const length = (s: [Vec2, Vec2][]): number => s.reduce((t, [a, b]) => t + Math.hypot(b.x - a.x, b.y - a.y), 0);

describe('materials', () => {
  it('covers contract ids', () => {
    const ids = ['concrete', 'brick', 'blockwork', 'stone', 'timber', 'glass', 'steel', 'plaster', 'tile', 'paint', 'roofing_sheet', 'insulation', 'soil', 'generic'];
    expect(Object.keys(defaultMaterials()).sort()).toEqual(ids.sort());
  });
  it('applies override precedence', () => {
    const red = { ...defaultMaterials()['brick']!, color: '#ff0000' };
    const m = model({ brick: red });
    expect(getMaterialDef(m, 'brick').color).toBe('#ff0000');
    expect(getMaterialDef(m, 'nope').id).toBe('generic');
    expect(getMaterialDef(m, 'constructor').id).toBe('generic');
    const el = { kind: 'door', material: 'brick', props: { materialOverride: 'steel' } } as unknown as BIMElement;
    expect(materialForElement(el, m).id).toBe('steel');
  });
  it('creates, round-trips and rejects bad input', () => {
    const r = createMaterial(model(), { name: 'Oak Panel', color: '#aa7744' });
    expect(r.ok && r.id).toBe('oak_panel');
    if (r.ok) expect(importMaterials(exportMaterials(r.materials)).materials).toEqual(r.materials);
    expect(createMaterial(model(), { name: 'x', density: NaN }).ok).toBe(false);
    expect(importMaterials('{oops').warnings).toHaveLength(1);
  });
});

describe('textures', () => {
  const kinds: TextureKind[] = ['brick', 'blockwork', 'wood', 'concrete', 'plaster', 'tile', 'steel', 'roof_sheet', 'stone'];
  it('is deterministic per seed and differs across seeds', () => {
    for (const k of kinds) {
      const a = generateTexture(k, { seed: 3, size: 64 });
      expect(generateTexture(k, { seed: 3, size: 64 }).data).toEqual(a.data);
      expect(generateTexture(k, { seed: 4, size: 64 }).data).not.toEqual(a.data);
    }
  });
  it('puts grout on the tile grid rows', () => {
    const t = generateTexture('tile', { seed: 1, size: 128 });
    const red = (y: number): number => t.data[(y * 128 + 16) * 4]!;
    for (const y of [0, 1, 32, 33, 64, 96]) expect(red(y)).toBe(0x8a);
    expect(red(16)).toBeGreaterThan(0x8a);
  });
});

describe('hatching', () => {
  const p = hatchPattern('generic');
  it('clips 45 degree lines to a 1x1 square', () => {
    const s = hatchSegments(p, [square], 1, 0);
    expect(s.length).toBeGreaterThanOrEqual(13);
    expect(s.length).toBeLessThanOrEqual(15);
    expect(Math.abs(length(s) - 10)).toBeLessThan(0.6);
    for (const q of s.flat()) for (const v of [q.x, q.y]) { expect(v).toBeGreaterThan(-1e-9); expect(v).toBeLessThan(1 + 1e-9); }
  });
  it('respects holes', () => {
    const s = hatchSegments(p, [{ outer: ring(0, 1), holes: [ring(0.25, 0.75).reverse()] }], 1, 0);
    for (const [a, b] of s) {
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      expect(x > 0.251 && x < 0.749 && y > 0.251 && y < 0.749).toBe(false);
    }
    expect(length(s)).toBeLessThan(length(hatchSegments(p, [square], 1, 0)));
  });
  it('exports .pat that parses back', () => {
    const r = parsePat(patternToPat('glass'));
    expect(r.warnings).toEqual([]);
    expect(r.patterns[0]!.lines[0]!.dashes).toEqual([0.1, -0.04, 0.02, -0.04]);
  });
});

describe('uv', () => {
  it('maps one tile per metre', () => {
    const mesh = {
      positions: new Float32Array([0, 0, 0, 2, 0, 0, 2, 3, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    };
    expect(Array.from(applyWorldUV(mesh, 1).uvs!)).toEqual([0, 0, 2, 0, 2, 3]);
  });
});

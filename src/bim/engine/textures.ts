import type { MaterialDef } from './bim-contract';

export interface Tex { width: number; height: number; data: Uint8ClampedArray }
export interface HeightMap { width: number; height: number; data: Float32Array }
export type TextureKind = Exclude<MaterialDef['texture'], 'none'>;
export interface TexOptions { seed?: number; size?: number; color?: string }

export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const wrap = (i: number, n: number): number => ((i % n) + n) % n;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Tileable value noise: repeats every px cells in x and py cells in y. */
export function valueNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const x0 = wrap(xi, px), x1 = wrap(xi + 1, px), y0 = wrap(yi, py), y1 = wrap(yi + 1, py);
  return lerp(lerp(hash2(x0, y0, seed), hash2(x1, y0, seed), sx), lerp(hash2(x0, y1, seed), hash2(x1, y1, seed), sx), sy);
}

/** u, v in [0,1). Returns [0,1). */
export function fbm(u: number, v: number, fu: number, fv: number, octaves: number, seed: number): number {
  let sum = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const m = 1 << o;
    sum += amp * valueNoise(u * fu * m, v * fv * m, fu * m, fv * m, seed + o * 101);
    norm += amp; amp *= 0.5;
  }
  return norm ? sum / norm : 0;
}

interface Px { shade: number; h: number; mortar?: boolean }
type Fn = (u: number, v: number, x: number, y: number, size: number, seed: number) => Px;

const masonry = (cols: number, rows: number): Fn => (u, v, _x, _y, size, seed) => {
  const row = Math.floor(v * rows), off = (row % 2) * 0.5, cu = u * cols + off;
  const col = wrap(Math.floor(cu), cols), jx = (cu - Math.floor(cu)) * (size / cols), jy = (v * rows - row) * (size / rows);
  const joint = Math.max(1, size / 110), grain = fbm(u, v, 32, 32, 3, seed + 7) - 0.5;
  if (jx < joint || jy < joint) return { shade: 1 + grain * 0.2, h: 0.2, mortar: true };
  return { shade: 0.85 + hash2(col, row, seed) * 0.3 + grain * 0.25, h: 0.8 + grain * 0.2 };
};

const FNS: Record<TextureKind, Fn> = {
  brick: masonry(4, 12),
  blockwork: masonry(3, 6),
  wood: (u, v, _x, _y, _s, seed) => {
    const warp = fbm(u, v, 3, 3, 3, seed);
    const ring = 0.5 + 0.5 * Math.sin(2 * Math.PI * (v * 9 + warp * 3));
    const fibre = fbm(u, v, 4, 96, 2, seed + 3);
    return { shade: 0.75 + ring * 0.25 + (fibre - 0.5) * 0.35, h: fibre };
  },
  concrete: (u, v, x, y, _s, seed) => {
    const n = fbm(u, v, 6, 6, 5, seed), pore = hash2(x, y, seed + 9) > 0.985;
    return { shade: 0.8 + n * 0.4 - (pore ? 0.25 : 0), h: pore ? 0.1 : 0.5 + n * 0.3 };
  },
  plaster: (u, v, x, y, _s, seed) => {
    const n = fbm(u, v, 48, 48, 2, seed), g = hash2(x, y, seed + 1);
    return { shade: 0.95 + n * 0.08 + (g - 0.5) * 0.04, h: n };
  },
  tile: (u, v, x, y, size, seed) => {
    const cell = size / 4, g = Math.max(2, Math.round(size / 128));
    if (x % cell < g || y % cell < g) return { shade: 1, h: 0.1, mortar: true };
    const t = hash2(Math.floor(x / cell), Math.floor(y / cell), seed);
    return { shade: 0.93 + t * 0.12 + (fbm(u, v, 16, 16, 3, seed + 5) - 0.5) * 0.08, h: 0.9 };
  },
  steel: (u, v, _x, _y, _s, seed) => {
    const streak = fbm(u, v, 2, 128, 3, seed);
    return { shade: 0.85 + streak * 0.3, h: streak };
  },
  roof_sheet: (u, v, _x, _y, _s, seed) => {
    const wave = 0.5 + 0.5 * Math.sin(2 * Math.PI * u * 10);
    return { shade: 0.75 + wave * 0.35 + (fbm(u, v, 8, 8, 3, seed) - 0.5) * 0.1, h: wave };
  },
  stone: (u, v, _x, _y, _s, seed) => {
    const n = 5, px = u * n, py = v * n, ix = Math.floor(px), iy = Math.floor(py);
    let d1 = 9, d2 = 9, id = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = wrap(ix + i, n), cy = wrap(iy + j, n);
      const d = Math.hypot(ix + i + hash2(cx, cy, seed) - px, iy + j + hash2(cx, cy, seed + 1) - py);
      if (d < d1) { d2 = d1; d1 = d; id = hash2(cx, cy, seed + 2); } else if (d < d2) d2 = d;
    }
    const grain = fbm(u, v, 24, 24, 3, seed + 4) - 0.5;
    if (d2 - d1 < 0.07) return { shade: 1 + grain * 0.2, h: 0.1, mortar: true };
    return { shade: 0.75 + id * 0.45 + grain * 0.3, h: 0.7 + grain * 0.4 };
  },
};

const BASE: Record<TextureKind, string> = {
  brick: '#a8432f', blockwork: '#b4b1a8', wood: '#9b6b3d', concrete: '#9a9a96', plaster: '#f1efe9',
  tile: '#d9d4c7', steel: '#8c9298', roof_sheet: '#7d8b93', stone: '#8d8577',
};
const JOINT: Partial<Record<TextureKind, string>> = { brick: '#c9c2b4', blockwork: '#8f8b82', tile: '#8a857c', stone: '#b9b2a3' };

const rgb = (hex: string, fallback: string): [number, number, number] => {
  const n = parseInt((/^#[0-9a-fA-F]{6}$/.test(hex) ? hex : fallback).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function render(kind: TextureKind, o: TexOptions): { tex: Tex; height: HeightMap } {
  const size = Number.isFinite(o.size) ? Math.min(512, Math.max(16, Math.round(o.size!))) : 256;
  const seed = Number.isFinite(o.seed) ? o.seed! : 1;
  const base = rgb(o.color ?? BASE[kind], BASE[kind]), joint = rgb(JOINT[kind] ?? BASE[kind], BASE[kind]);
  const data = new Uint8ClampedArray(size * size * 4), h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const p = FNS[kind](x / size, y / size, x, y, size, seed), i = y * size + x, c = p.mortar ? joint : base;
    data.set([c[0] * p.shade, c[1] * p.shade, c[2] * p.shade, 255], i * 4);
    h[i] = p.h;
  }
  return { tex: { width: size, height: size, data }, height: { width: size, height: size, data: h } };
}

export const generateTexture = (kind: TextureKind, o: TexOptions = {}): Tex => render(kind, o).tex;
export const generateHeight = (kind: TextureKind, o: TexOptions = {}): HeightMap => render(kind, o).height;
export const brickTexture = (o?: TexOptions): Tex => generateTexture('brick', o);
export const blockworkTexture = (o?: TexOptions): Tex => generateTexture('blockwork', o);
export const woodTexture = (o?: TexOptions): Tex => generateTexture('wood', o);
export const concreteTexture = (o?: TexOptions): Tex => generateTexture('concrete', o);
export const plasterTexture = (o?: TexOptions): Tex => generateTexture('plaster', o);
export const tileTexture = (o?: TexOptions): Tex => generateTexture('tile', o);
export const steelTexture = (o?: TexOptions): Tex => generateTexture('steel', o);
export const roofSheetTexture = (o?: TexOptions): Tex => generateTexture('roof_sheet', o);
export const stoneTexture = (o?: TexOptions): Tex => generateTexture('stone', o);

export function generateNormalMap(height: HeightMap, strength = 2): Tex {
  const { width: w, height: ht, data: h } = height, data = new Uint8ClampedArray(w * ht * 4);
  const k = Number.isFinite(strength) ? strength : 2;
  const at = (x: number, y: number): number => { const v = h[wrap(y, ht) * w + wrap(x, w)]!; return Number.isFinite(v) ? v : 0; };
  for (let y = 0; y < ht; y++) for (let x = 0; x < w; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k, l = Math.hypot(dx, dy, 1);
    data.set([(0.5 - dx / l / 2) * 255, (0.5 - dy / l / 2) * 255, (0.5 + 0.5 / l) * 255, 255], (y * w + x) * 4);
  }
  return { width: w, height: ht, data };
}

export function generateRoughness(height: HeightMap, base = 0.8, variation = 0.2): Tex {
  const { width, height: ht } = height, data = new Uint8ClampedArray(width * ht * 4);
  height.data.forEach((h, i) => {
    const r = (base + (0.5 - (Number.isFinite(h) ? h : 0.5)) * variation) * 255;
    data.set([r, r, r, 255], i * 4);
  });
  return { width, height: ht, data };
}

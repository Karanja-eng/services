import type * as Three from 'three';
import type { MaterialDef, MeshGeo } from './bim-contract';
import { generateHeight, generateNormalMap, generateTexture, type Tex } from './textures';

export type ThreeModule = typeof Three;
export type TextureCache = Map<string, Three.Texture>;

// Default cache so that disposeMaterialCache() works without arguments. Pass your own to isolate viewers.
const sharedCache: TextureCache = new Map();

const seedOf = (s: string): number => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

function toTexture(T: ThreeModule, tex: Tex, metres: number, srgb: boolean): Three.DataTexture {
  const t = new T.DataTexture(new Uint8Array(tex.data.buffer), tex.width, tex.height, T.RGBAFormat);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(1 / metres, 1 / metres);
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = T.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Expects mesh UVs in metres, i.e. applyWorldUV(mesh, 1). The caller owns (and disposes) the returned material. */
export function createThreeMaterial(
  def: MaterialDef, T: ThreeModule, textureCache: TextureCache = sharedCache,
): Three.MeshLambertMaterial | Three.MeshStandardMaterial {
  const metres = Number.isFinite(def.textureScale) && def.textureScale > 0 ? def.textureScale : 1;
  const opacity = Number.isFinite(def.opacity) ? Math.min(1, Math.max(0, def.opacity)) : 1;
  const params: Three.MeshLambertMaterialParameters = { color: def.color };
  const kind = def.texture;
  if (kind !== 'none') {
    const key = [def.id, kind, def.color, metres].join('|'), seed = seedOf(def.id);
    let map = textureCache.get(key);
    if (!map) {
      map = toTexture(T, generateTexture(kind, { seed, size: 256, color: def.color }), metres, true);
      textureCache.set(key, map);
    }
    params.map = map;
    params.color = '#ffffff';
    if (kind === 'roof_sheet') {
      let normal = textureCache.get(`${key}|n`);
      if (!normal) {
        normal = toTexture(T, generateNormalMap(generateHeight(kind, { seed, size: 256 }), 4), metres, false);
        textureCache.set(`${key}|n`, normal);
      }
      params.normalMap = normal;
    }
  }
  if (def.id === 'glass' || opacity < 1) {
    params.transparent = true;
    params.opacity = opacity;
    params.depthWrite = false;
    params.side = T.DoubleSide;
  }
  return def.metalness > 0.3
    ? new T.MeshStandardMaterial({ ...params, metalness: def.metalness, roughness: def.roughness })
    : new T.MeshLambertMaterial(params);
}

export function disposeMaterialCache(textureCache: TextureCache = sharedCache): void {
  textureCache.forEach(t => t.dispose());
  textureCache.clear();
}

/** Box projection by each triangle's dominant face axis. Vertices shared across axes are split. */
export function applyWorldUV(mesh: MeshGeo, metresPerTile: number): MeshGeo {
  const s = Number.isFinite(metresPerTile) && metresPerTile > 0 ? metresPerTile : 1;
  const P = mesh.positions, N = mesh.normals, count = Math.floor(P.length / 3);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const seen = new Map<number, number>();
  const c = (i: number): number => { const v = P[i]; return v !== undefined && Number.isFinite(v) ? v : 0; };
  for (let f = 0; f + 2 < mesh.indices.length; f += 3) {
    const tri = [mesh.indices[f]!, mesh.indices[f + 1]!, mesh.indices[f + 2]!] as const;
    if (tri.some(i => i >= count)) continue;
    const [a, b, d] = tri;
    const e = [0, 1, 2].map(k => c(b * 3 + k) - c(a * 3 + k)), g = [0, 1, 2].map(k => c(d * 3 + k) - c(a * 3 + k));
    const x = Math.abs(e[1]! * g[2]! - e[2]! * g[1]!), y = Math.abs(e[2]! * g[0]! - e[0]! * g[2]!), z = Math.abs(e[0]! * g[1]! - e[1]! * g[0]!);
    const axis = z >= x && z >= y ? 2 : x >= y ? 0 : 1;
    for (const i of tri) {
      const key = i * 3 + axis;
      let j = seen.get(key);
      if (j === undefined) {
        j = pos.length / 3;
        seen.set(key, j);
        for (let k = 0; k < 3; k++) { pos.push(c(i * 3 + k)); nor.push(Number.isFinite(N[i * 3 + k]) ? N[i * 3 + k]! : 0); }
        uv.push(c(i * 3 + (axis === 0 ? 1 : 0)) / s, c(i * 3 + (axis === 2 ? 1 : 2)) / s);
      }
      idx.push(j);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), indices: new Uint32Array(idx), uvs: new Float32Array(uv) };
}

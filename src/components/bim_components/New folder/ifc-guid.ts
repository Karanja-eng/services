const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

const lane = (s: string, seed: number): number => {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 0x5bd1e995) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
  }
  h = Math.imul(h ^ s.length, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
};

export function ifcGuid(seed: string): string {
  let n = 0n;
  let p = 0;
  for (const k of [0x811c9dc5, 0x9e3779b9, 0x85ebca77, 0xc2b2ae3d]) {
    const v = lane(seed, (k ^ p) >>> 0);
    p = v;
    n = (n << 32n) | BigInt(v);
  }
  let o = '';
  for (let i = 0; i < 22; i++) {
    o = A[Number(n & 63n)] + o;
    n >>= 6n;
  }
  return o;
}

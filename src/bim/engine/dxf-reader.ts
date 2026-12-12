import type { Affine2, Box2, DwgToDxf, DxfDocument, DxfLayer, DxfParseResult, RawEntity, Vec2, Vec3 } from './bim-contract';
import { bulgePolyline, fitSplineThrough, tessellateArc, tessellateEllipse, tessellateSpline } from './geom-core';

interface Tok { C: number[]; V: string[]; trunc: boolean }
interface Rc { t: string; s: number; e: number }
interface T { m: Affine2; zs: number; zo: number }
interface RB { handle: string; layer: string; color: number | null; linetype: string; space: 'model' | 'paper'; layout?: string }
type Ins = Extract<RawEntity, { type: 'INSERT' }>;
const TAU = Math.PI * 2, D = Math.PI / 180, TH = 0.005;
const fin = (s: string | undefined, d = 0): number => { if (s === undefined) return d; const x = +s; return Number.isFinite(x) ? x : d };
const mul = (p: Affine2, q: Affine2): Affine2 => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const ap = (m: Affine2, x: number, y: number): Vec2 => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const det = (m: Affine2) => m[0] * m[3] - m[1] * m[2];
const xy = (p: Vec2): Vec2 => ({ x: p.x, y: p.y });

function ocsT(nx: number, ny: number, nz: number): T | null {
  const l = Math.hypot(nx, ny, nz);
  if (!(l > 1e-12)) return null;
  nx /= l; ny /= l; nz /= l;
  if (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0) return null;
  let ax = Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64 ? { x: nz, y: 0, z: -nx } : { x: -ny, y: nx, z: 0 };
  const al = Math.hypot(ax.x, ax.y, ax.z) || 1;
  ax = { x: ax.x / al, y: ax.y / al, z: ax.z / al };
  const ay = { x: ny * ax.z - nz * ax.y, y: nz * ax.x - nx * ax.z };
  return { m: [ax.x, ax.y, ay.x, ay.y, 0, 0], zs: nz, zo: 0 };
}

function ellX(p: Vec2, q: Vec2, s: number, e: number): { major: Vec2; ratio: number; start: number; end: number } {
  const t0 = 0.5 * Math.atan2(2 * (p.x * q.x + p.y * q.y), p.x * p.x + p.y * p.y - q.x * q.x - q.y * q.y), co = Math.cos(t0), si = Math.sin(t0);
  const A = { x: p.x * co + q.x * si, y: p.y * co + q.y * si }, B = { x: -p.x * si + q.x * co, y: -p.y * si + q.y * co };
  const a = Math.hypot(A.x, A.y), ccw = A.x * B.y - A.y * B.x >= 0, sw = e - s, st = ccw ? s - t0 : -(e - t0);
  return { major: A, ratio: Math.hypot(B.x, B.y) / (a || 1), start: st, end: st + sw };
}

function xf(e: RawEntity, t: T): RawEntity {
  const m = t.m, q = (p: Vec2): Vec2 => ap(m, p.x, p.y), z = (v: number) => v * t.zs + t.zo;
  const q3 = (p: Vec3): Vec3 => { const r = ap(m, p.x, p.y); return { x: r.x, y: r.y, z: z(p.z) } };
  const d = det(m), fl = d < 0, sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]), sq = Math.sqrt(Math.abs(d)), ph = Math.atan2(m[1], m[0]);
  const ang = (a: number) => Math.atan2(m[1] * Math.cos(a) + m[3] * Math.sin(a), m[0] * Math.cos(a) + m[2] * Math.sin(a));
  const fb = (b: number[]) => (fl ? b.map(v => -v) : b);
  switch (e.type) {
    case 'LINE': return { ...e, a: q3(e.a), b: q3(e.b) };
    case 'POLYLINE': return { ...e, points: e.points.map(q), bulges: fb(e.bulges), elevation: z(e.elevation), width: e.width * sq };
    case 'POLYLINE3D': return { ...e, points: e.points.map(q3) };
    case 'SOLID': return { ...e, points: e.points.map(q3) };
    case 'FACE3D': return { ...e, points: e.points.map(q3) };
    case 'POINT': return { ...e, position: q3(e.position) };
    case 'ARC': case 'CIRCLE': {
      const c = q(e.center), z2 = z(e.z), r = e.radius, iso = Math.abs(sx - sy) < 1e-9 * Math.max(sx, sy, 1e-30) && Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-9 * sx * sy;
      if (iso) {
        if (e.type === 'CIRCLE') return { ...e, center: c, radius: r * sx, z: z2 };
        return fl ? { ...e, center: c, radius: r * sx, z: z2, start: ph - e.end, end: ph - e.start } : { ...e, center: c, radius: r * sx, z: z2, start: e.start + ph, end: e.end + ph };
      }
      const o = ellX({ x: m[0] * r, y: m[1] * r }, { x: m[2] * r, y: m[3] * r }, e.type === 'ARC' ? e.start : 0, e.type === 'ARC' ? e.end : TAU);
      const { handle, layer, color, linetype, space, layout } = e;
      return { handle, layer, color, linetype, space, ...(layout !== undefined ? { layout } : {}), type: 'ELLIPSE', center: c, major: o.major, ratio: o.ratio, start: o.start, end: o.end, z: z2 };
    }
    case 'ELLIPSE': {
      const p = e.major, o = ellX({ x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y }, { x: m[0] * -p.y * e.ratio + m[2] * p.x * e.ratio, y: m[1] * -p.y * e.ratio + m[3] * p.x * e.ratio }, e.start, e.end);
      return { ...e, center: q(e.center), major: o.major, ratio: o.ratio, start: o.start, end: o.end, z: z(e.z) };
    }
    case 'SPLINE': return { ...e, controlPoints: e.controlPoints.map(q3), fitPoints: e.fitPoints.map(q3) };
    case 'HATCH': return { ...e, loops: e.loops.map(l => ({ points: l.points.map(q), bulges: fb(l.bulges), external: l.external })), angle: e.angle + ph, scale: e.scale * sx };
    case 'TEXT': return { ...e, position: q(e.position), rotation: ang(e.rotation), height: e.height * sy, width: e.width * sx };
    case 'DIMENSION': return { ...e, defPoints: e.defPoints.map(q) };
    case 'INSERT': return { ...e, position: q3(e.position), rotation: ang(e.rotation), scale: { x: e.scale.x, y: fl ? -e.scale.y : e.scale.y, z: e.scale.z } };
    case 'LEADER': return { ...e, points: e.points.map(q) };
  }
}

function dec(s: string): string {
  if (s.indexOf('%') < 0 && s.indexOf('\\') < 0) return s;
  return s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\M\+[1-5]([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%([cCdDpP])/g, (_, k: string) => ({ c: 'Ø', d: '°', p: '±' } as Record<string, string>)[k.toLowerCase()])
    .replace(/%%(\d{3})/g, (_, k: string) => String.fromCharCode(+k)).replace(/%%[uUoO]/g, '');
}

function mt(s: string): string {
  let o = '';
  const n = s.length;
  for (let i = 0; i < n; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < n) {
      const k = s[++i];
      if (k === 'P' || k === 'X') o += '\n';
      else if (k === '~') o += ' ';
      else if (k === '\\' || k === '{' || k === '}') o += k;
      else if ('LlOoKk'.indexOf(k) >= 0) { /* toggles */ }
      else if (k === 'U' && s[i + 1] === '+') { o += String.fromCharCode(parseInt(s.substr(i + 2, 4), 16) || 63); i += 5 }
      else if (k === 'M' && s[i + 1] === '+') { o += String.fromCharCode(parseInt(s.substr(i + 3, 4), 16) || 63); i += 6 }
      else { const j = s.indexOf(';', i); if (j < 0) o += k; else if (k === 'S') { o += s.slice(i + 1, j).replace(/[#^]/g, '/'); i = j } else i = j }
    } else if (ch !== '{' && ch !== '}') o += ch;
  }
  return dec(o);
}

const inR = (c: number, ...r: number[]) => { for (let i = 0; i < r.length; i += 2) if (c >= r[i] && c <= r[i + 1]) return true; return false };
const kind = (c: number) => inR(c, 10, 59, 110, 149, 210, 239, 460, 469, 1010, 1059) ? 'd' : inR(c, 60, 79, 170, 179, 270, 289, 370, 389, 400, 409, 1060, 1070) ? 'h' : inR(c, 90, 99, 420, 429, 440, 459, 1071, 1071) ? 'i' : inR(c, 160, 169) ? 'l' : inR(c, 290, 299) ? 'b' : inR(c, 310, 319) ? 'x' : 's';

function tokAscii(s: string): Tok {
  const C: number[] = [], V: string[] = [], n = s.length;
  let p = s.charCodeAt(0) === 0xfeff ? 1 : 0, trunc = false;
  while (p < n) {
    let c = 0, dg = false, bad = false, ng = false;
    for (; p < n; p++) { const h = s.charCodeAt(p); if (h === 10) break; if (h >= 48 && h <= 57) { c = c * 10 + h - 48; dg = true } else if (h === 45) ng = true; else if (h !== 32 && h !== 13 && h !== 9) bad = true }
    if (bad) { trunc = true; break }
    if (!dg) { p++; continue }
    if (p >= n) { trunc = true; break }
    p++;
    let e = s.indexOf('\n', p); if (e < 0) e = n;
    let q = e; if (q > p && s.charCodeAt(q - 1) === 13) q--;
    let v = s.substring(p, q); p = e + 1;
    if (ng) c = -c;
    if (c !== 1 && c !== 3 && c !== 304) v = v.trim();
    if (c === 0 && v === 'EOF') break;
    C.push(c); V.push(v);
  }
  return { C, V, trunc };
}

function tokBin(b: Uint8Array, dc: (u: Uint8Array) => string): Tok {
  const C: number[] = [], V: string[] = [], n = b.length, dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 22, trunc = false;
  const w2 = b[p + 1] === 0;
  while (p < n) {
    let c = b[p++];
    if (w2) { if (p >= n) { trunc = true; break } c |= b[p++] << 8 }
    else if (c === 255) { if (p + 1 >= n) { trunc = true; break } c = b[p] | (b[p + 1] << 8); p += 2 }
    const k = kind(c);
    let v = '';
    if (k === 's') { let q = p; while (q < n && b[q] !== 0) q++; if (q >= n) { trunc = true; break } v = dc(b.subarray(p, q)); p = q + 1 }
    else {
      const sz = k === 'd' || k === 'l' ? 8 : k === 'i' ? 4 : k === 'h' ? 2 : 1;
      if (k === 'x') { const l = b[p] ?? 0; if (p + 1 + l > n) { trunc = true; break } p += 1 + l; continue }
      if (p + sz > n) { trunc = true; break }
      v = String(k === 'd' ? dv.getFloat64(p, true) : k === 'l' ? Number(dv.getBigInt64(p, true)) : k === 'i' ? dv.getInt32(p, true) : k === 'h' ? dv.getInt16(p, true) : b[p]);
      p += sz;
    }
    if (c === 0 && v === 'EOF') break;
    C.push(c); V.push(v);
  }
  return { C, V, trunc };
}

function decBytes(b: Uint8Array): string {
  const h = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.length, 65536)));
  const v = /\$ACADVER\s+1\s+(AC\d+)/.exec(h)?.[1] ?? '', cp = (/\$DWGCODEPAGE\s+3\s+(\S+)/.exec(h)?.[1] ?? '').toUpperCase();
  let lab = 'utf-8';
  if (!(v >= 'AC1021')) lab = /^UTF-?8$/.test(cp) ? 'utf-8' : /^ANSI_\d+$/.test(cp) ? 'windows-' + cp.slice(5) : 'windows-1252';
  try { return new TextDecoder(lab).decode(b) } catch { return new TextDecoder('latin1').decode(b) }
}

const emptyDoc = (): DxfDocument => ({ version: '', units: 'unitless', unitScaleToMetres: 1, unitsGuessed: true, layers: { '0': { name: '0', color: 7, frozen: false, off: false, locked: false, linetype: 'Continuous' } }, blocks: {}, entities: [], layouts: [], extents: null });
const msg = (x: unknown) => (x instanceof Error ? x.message : String(x));

function epts(e: RawEntity): Vec2[] {
  switch (e.type) {
    case 'LINE': return [e.a, e.b];
    case 'POLYLINE': case 'POLYLINE3D': case 'SOLID': case 'FACE3D': case 'LEADER': return e.points;
    case 'ARC': case 'CIRCLE': return [{ x: e.center.x - e.radius, y: e.center.y - e.radius }, { x: e.center.x + e.radius, y: e.center.y + e.radius }];
    case 'ELLIPSE': { const r = Math.hypot(e.major.x, e.major.y); return [{ x: e.center.x - r, y: e.center.y - r }, { x: e.center.x + r, y: e.center.y + r }] }
    case 'SPLINE': return e.controlPoints.length ? e.controlPoints : e.fitPoints;
    case 'HATCH': return e.loops.flatMap(l => l.points);
    case 'TEXT': return [e.position];
    case 'DIMENSION': return e.defPoints;
    case 'INSERT': case 'POINT': return [e.position];
  }
}

const UN: Record<number, [DxfDocument['units'], number]> = { 1: ['in', 0.0254], 2: ['ft', 0.3048], 3: ['other', 1609.344], 4: ['mm', 0.001], 5: ['cm', 0.01], 6: ['m', 1], 7: ['other', 1000], 8: ['other', 2.54e-8], 9: ['other', 2.54e-5], 10: ['other', 0.9144], 11: ['other', 1e-10], 12: ['other', 1e-9], 13: ['other', 1e-6], 14: ['other', 0.1], 15: ['other', 10], 16: ['other', 100], 17: ['other', 1e9], 18: ['other', 1.495978707e11], 19: ['other', 9.4607304725808e15], 20: ['other', 3.0856775814913673e16] };

function build(tk: Tok, W: string[]): DxfParseResult {
  const { C, V } = tk, N = C.length;
  if (tk.trunc) W.push('Input truncated or malformed; kept everything parsed before the failure');
  const g = (r: Rc, c: number): string | undefined => { for (let i = r.s + 1; i < r.e; i++) if (C[i] === c) return V[i]; return undefined };
  const n = (r: Rc, c: number, d = 0) => fin(g(r, c), d);
  const al = (r: Rc, c: number) => { const o: string[] = []; for (let i = r.s + 1; i < r.e; i++) if (C[i] === c) o.push(V[i]); return o };
  const p3 = (r: Rc, c: number): Vec3 => ({ x: n(r, c), y: n(r, c + 10), z: n(r, c + 20) });
  const pts = (r: Rc, c: number): Vec3[] => { const o: Vec3[] = []; for (let i = r.s + 1; i < r.e; i++) { const k = C[i]; if (k === c) o.push({ x: fin(V[i]), y: 0, z: 0 }); else if (k === c + 10 && o.length) o[o.length - 1].y = fin(V[i]); else if (k === c + 20 && o.length) o[o.length - 1].z = fin(V[i]) } return o };
  const recs = (s: number, e: number): Rc[] => { const o: Rc[] = []; for (let i = s; i < e; i++) if (C[i] === 0) { if (o.length) o[o.length - 1].e = i; o.push({ t: V[i], s: i, e }) } return o };
  const sec: Record<string, [number, number]> = {};
  for (let i = 0; i < N;) {
    if (C[i] === 0 && V[i] === 'SECTION' && i + 1 < N && C[i + 1] === 2) {
      const nm = V[i + 1]; let j = i + 2;
      while (j < N && !(C[j] === 0 && V[j] === 'ENDSEC')) j++;
      if (j >= N) W.push(`Section ${nm} not terminated`);
      sec[nm] = [i + 2, j]; i = j + 1;
    } else i++;
  }
  const H: Record<string, { c: number[]; v: string[] }> = {};
  if (sec.HEADER) { let cur: { c: number[]; v: string[] } | undefined; for (let i = sec.HEADER[0]; i < sec.HEADER[1]; i++) { if (C[i] === 9) { cur = { c: [], v: [] }; H[V[i]] = cur } else if (cur) { cur.c.push(C[i]); cur.v.push(V[i]) } } }
  const hn = (k: string, c: number) => { const h = H[k], i = h ? h.c.indexOf(c) : -1; return i < 0 ? NaN : +h.v[i] };
  const version = (() => { const h = H.$ACADVER, i = h ? h.c.indexOf(1) : -1; return i < 0 ? '' : h.v[i] })();

  const layers: Record<string, DxfLayer> = {};
  if (sec.TABLES) for (const r of recs(sec.TABLES[0], sec.TABLES[1])) if (r.t === 'LAYER') { const nm = g(r, 2) ?? '', c = n(r, 62, 7), f = n(r, 70); layers[nm] = { name: nm, color: Math.abs(Math.trunc(c)), frozen: (f & 1) !== 0, off: c < 0, locked: (f & 4) !== 0, linetype: g(r, 6) ?? 'Continuous' } }
  if (!layers['0']) layers['0'] = { name: '0', color: 7, frozen: false, off: false, locked: false, linetype: 'Continuous' };

  const skipped: Record<string, number> = {};
  let mesh = 0, errs = 0;
  const bs = (r: Rc, top: boolean): RB => {
    const c = g(r, 62); let col: number | null = null;
    if (c !== undefined) { const x = Math.abs(Math.trunc(fin(c))); col = x === 256 ? null : x }
    const paper = top && n(r, 67) === 1, lay = paper ? g(r, 410) : undefined;
    const b: RB = { handle: g(r, 5) ?? '', layer: g(r, 8) ?? '0', color: col, linetype: g(r, 6) ?? 'BYLAYER', space: paper ? 'paper' : 'model' };
    if (lay) b.layout = lay;
    return b;
  };

  const hatchLoops = (r: Rc) => {
    let k = r.s + 1; const E = r.e, nx = () => fin(V[k++]);
    const loops: { points: Vec2[]; bulges: number[]; external: boolean }[] = [];
    while (k < E && C[k] !== 91) k++;
    const np = k < E ? Math.trunc(fin(V[k++])) : 0;
    for (let a = 0; a < np && k < E; a++) {
      while (k < E && C[k] !== 92) k++;
      if (k >= E) break;
      const pf = Math.trunc(fin(V[k++])), L = { points: [] as Vec2[], bulges: [] as number[], external: (pf & 17) !== 0 };
      if (pf & 2) {
        let hb = 0;
        while (k < E && C[k] !== 93) { if (C[k] === 72) hb = fin(V[k]); k++ }
        const nv = k < E ? Math.trunc(fin(V[k++])) : 0;
        for (let v = 0; v < nv && k < E; v++) { const x = nx(), y = nx(); let bu = 0; if (hb && C[k] === 42) bu = nx(); L.points.push({ x, y }); L.bulges.push(bu) }
      } else {
        while (k < E && C[k] !== 93) k++;
        const ne = k < E ? Math.trunc(fin(V[k++])) : 0;
        for (let ed = 0; ed < ne && k < E; ed++) {
          const ty = Math.trunc(nx()); let pe: Vec2[] = [];
          if (ty === 1) { const x1 = nx(), y1 = nx(), x2 = nx(), y2 = nx(); pe = [{ x: x1, y: y1 }, { x: x2, y: y2 }] }
          else if (ty === 2) {
            const c = { x: nx(), y: nx() }, rr = nx(); let s = nx() * D, e = nx() * D; const ccw = nx() !== 0;
            if (e <= s) e += TAU;
            if (ccw) pe = tessellateArc(c, rr, s, e, TH); else { s = TAU - s; e = TAU - e; pe = tessellateArc(c, rr, Math.min(s, e), Math.min(s, e) + Math.abs(e - s), TH).reverse() }
          } else if (ty === 3) {
            const c = { x: nx(), y: nx() }, mj = { x: nx(), y: nx() }, ra = nx(); let s = nx() * D, e = nx() * D; const ccw = nx() !== 0;
            if (e <= s) e += TAU;
            pe = ccw ? tessellateEllipse(c, mj, ra, s, e, TH) : tessellateEllipse(c, mj, ra, TAU - e, TAU - s, TH).reverse();
          } else if (ty === 4) {
            const dg = Math.trunc(nx()), rat = nx() !== 0; nx();
            const nk = Math.trunc(nx()), nc = Math.trunc(nx()), kn: number[] = [], cp: Vec2[] = [], wt: number[] = [];
            for (let i = 0; i < nk && k < E; i++) kn.push(nx());
            for (let i = 0; i < nc && k < E; i++) { cp.push({ x: nx(), y: nx() }); if (rat) wt.push(nx()); else if (C[k] === 42) k++ }
            if (C[k] === 97 && C[k + 1] === 11) { const nf = Math.trunc(nx()); k += 2 * nf }
            if (C[k] === 12) k += 2;
            if (C[k] === 13) k += 2;
            pe = cp.length >= 2 && kn.length === cp.length + dg + 1 ? tessellateSpline(dg, cp, kn, rat ? wt : undefined, false, TH) : cp;
          } else break;
          for (const p of pe) { const l = L.points[L.points.length - 1]; if (!l || Math.abs(l.x - p.x) > 1e-9 || Math.abs(l.y - p.y) > 1e-9) L.points.push(xy(p)) }
        }
        const f = L.points[0], l = L.points[L.points.length - 1];
        if (L.points.length > 1 && Math.abs(f.x - l.x) < 1e-9 && Math.abs(f.y - l.y) < 1e-9) L.points.pop();
        L.bulges = L.points.map(() => 0);
      }
      loops.push(L);
    }
    return loops;
  };

  const ents = (rs: Rc[], top: boolean): RawEntity[] => {
    const out: RawEntity[] = [];
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i], b = bs(r, top), nx = n(r, 210), ny = n(r, 220), nz = n(r, 230, 1);
      const put = (e: RawEntity, oc = false) => { if (oc) { const t = ocsT(nx, ny, nz); if (t) e = xf(e, t) } out.push(e) };
      try {
        switch (r.t) {
          case 'LINE': put({ ...b, type: 'LINE', a: p3(r, 10), b: p3(r, 11) }); break;
          case 'POINT': put({ ...b, type: 'POINT', position: p3(r, 10) }); break;
          case 'CIRCLE': put({ ...b, type: 'CIRCLE', center: { x: n(r, 10), y: n(r, 20) }, radius: n(r, 40), z: n(r, 30) }, true); break;
          case 'ARC': { const s = n(r, 50) * D; let e = n(r, 51) * D; if (e <= s) e += TAU; put({ ...b, type: 'ARC', center: { x: n(r, 10), y: n(r, 20) }, radius: n(r, 40), start: s, end: e, z: n(r, 30) }, true); break }
          case 'ELLIPSE': {
            let s = n(r, 41), e = n(r, 42, TAU); if (e <= s) e += TAU;
            if (nz < 0) { const s2 = TAU - e; e = TAU - s; s = s2 }
            put({ ...b, type: 'ELLIPSE', center: { x: n(r, 10), y: n(r, 20) }, major: { x: n(r, 11), y: n(r, 21) }, ratio: n(r, 40, 1), start: s, end: e, z: n(r, 30) }); break;
          }
          case 'LWPOLYLINE': {
            const P: Vec2[] = [], B: number[] = []; let w0 = 0;
            for (let k = r.s + 1; k < r.e; k++) { const c = C[k]; if (c === 10) { P.push({ x: fin(V[k]), y: 0 }); B.push(0) } else if (c === 20 && P.length) P[P.length - 1].y = fin(V[k]); else if (c === 42 && B.length) B[B.length - 1] = fin(V[k]); else if (c === 40 && !w0) w0 = fin(V[k]) }
            put({ ...b, type: 'POLYLINE', points: P, bulges: B, closed: (n(r, 70) & 1) !== 0, elevation: n(r, 38), width: n(r, 43) || w0 }, true); break;
          }
          case 'POLYLINE': {
            let j = i + 1; const vs: Rc[] = [];
            while (j < rs.length && rs[j].t === 'VERTEX') vs.push(rs[j++]);
            if (j < rs.length && rs[j].t === 'SEQEND') j++;
            i = j - 1;
            const f = n(r, 70);
            if (f & 64) {
              const pos = vs.filter(v => n(v, 70) & 64);
              for (const v of vs) { const vf = n(v, 70); if ((vf & 128) && !(vf & 64)) { const pp: Vec3[] = []; for (const c of [71, 72, 73, 74]) { const k = Math.abs(n(v, c)); if (k > 0 && k <= pos.length) pp.push(p3(pos[k - 1], 10)) } if (pp.length >= 3) put({ ...b, type: 'FACE3D', points: pp }) } }
            } else if (f & 16) mesh++;
            else if (f & 8) put({ ...b, type: 'POLYLINE3D', points: vs.filter(v => !(n(v, 70) & 16)).map(v => p3(v, 10)), closed: (f & 1) !== 0 });
            else { const vv = vs.filter(v => !(n(v, 70) & 16)); put({ ...b, type: 'POLYLINE', points: vv.map(v => ({ x: n(v, 10), y: n(v, 20) })), bulges: vv.map(v => n(v, 42)), closed: (f & 1) !== 0, elevation: n(r, 30), width: n(r, 40) }, true) }
            break;
          }
          case 'SPLINE': {
            const cp = pts(r, 10), w = al(r, 41).map(v => fin(v));
            put({ ...b, type: 'SPLINE', degree: n(r, 71, 3), controlPoints: cp, knots: al(r, 40).map(v => fin(v)), weights: w.length === cp.length ? w : [], fitPoints: pts(r, 11), closed: (n(r, 70) & 1) !== 0 }); break;
          }
          case 'HATCH': put({ ...b, type: 'HATCH', loops: hatchLoops(r), pattern: g(r, 2) ?? '', solid: n(r, 70) === 1, angle: n(r, 52) * D, scale: n(r, 41, 1) }, true); break;
          case 'TEXT': case 'ATTRIB': case 'ATTDEF': {
            const pp = (n(r, 72) || n(r, 73)) && g(r, 11) !== undefined ? { x: n(r, 11), y: n(r, 21) } : { x: n(r, 10), y: n(r, 20) };
            put({ ...b, type: 'TEXT', position: pp, height: n(r, 40), rotation: n(r, 50) * D, content: dec(g(r, 1) ?? ''), width: 0 }, true); break;
          }
          case 'MTEXT': {
            let s = ''; for (let k = r.s + 1; k < r.e; k++) if (C[k] === 3) s += V[k];
            s += g(r, 1) ?? '';
            put({ ...b, type: 'TEXT', position: { x: n(r, 10), y: n(r, 20) }, height: n(r, 40), rotation: g(r, 11) !== undefined ? Math.atan2(n(r, 21), n(r, 11)) : n(r, 50) * D, content: mt(s), width: n(r, 41) }); break;
          }
          case 'DIMENSION': {
            const dp: Vec2[] = []; for (let c = 10; c <= 16; c++) if (g(r, c) !== undefined) dp.push({ x: n(r, c), y: n(r, c + 10) });
            put({ ...b, type: 'DIMENSION', dimType: n(r, 70) & 7, defPoints: dp, text: mt(g(r, 1) ?? ''), measurement: n(r, 42), blockName: g(r, 2) ?? '' }); break;
          }
          case 'INSERT': {
            const at: Record<string, string> = {}; let j = i + 1;
            if (n(r, 66) === 1) { while (j < rs.length && rs[j].t === 'ATTRIB') { at[g(rs[j], 2) ?? ''] = dec(g(rs[j], 1) ?? ''); j++ } if (j < rs.length && rs[j].t === 'SEQEND') j++; i = j - 1 }
            put({ ...b, type: 'INSERT', blockName: g(r, 2) ?? '', position: p3(r, 10), rotation: n(r, 50) * D, scale: { x: n(r, 41, 1), y: n(r, 42, 1), z: n(r, 43, 1) }, attributes: at, columns: Math.max(1, Math.trunc(n(r, 70, 1))), rows: Math.max(1, Math.trunc(n(r, 71, 1))), colSpacing: n(r, 44), rowSpacing: n(r, 45) }, true); break;
          }
          case 'SOLID': case 'TRACE': case '3DFACE': {
            const a = p3(r, 10), c = p3(r, 11), d = p3(r, 12), e = g(r, 13) !== undefined ? p3(r, 13) : d, same = e.x === d.x && e.y === d.y && e.z === d.z;
            const q = r.t === '3DFACE' ? [a, c, d, e] : [a, c, e, d];
            if (same) q.pop();
            put({ ...b, type: r.t === '3DFACE' ? 'FACE3D' : 'SOLID', points: q }); break;
          }
          case 'LEADER': put({ ...b, type: 'LEADER', points: pts(r, 10).map(xy), text: '' }); break;
          case 'MLEADER': case 'MULTILEADER': put({ ...b, type: 'LEADER', points: pts(r, 10).map(xy), text: mt(g(r, 304) ?? '') }); break;
          case 'SEQEND': case 'VERTEX': case 'ENDBLK': case 'BLOCK': break;
          default: skipped[r.t] = (skipped[r.t] ?? 0) + 1;
        }
      } catch { errs++ }
    }
    return out;
  };

  const blocks: DxfDocument['blocks'] = {};
  if (sec.BLOCKS) {
    const rs = recs(sec.BLOCKS[0], sec.BLOCKS[1]);
    for (let i = 0; i < rs.length; i++) if (rs[i].t === 'BLOCK') {
      let j = i + 1; while (j < rs.length && rs[j].t !== 'ENDBLK') j++;
      const nm = g(rs[i], 2) ?? g(rs[i], 3) ?? '';
      if (nm.toLowerCase() !== '*model_space') blocks[nm] = { name: nm, base: p3(rs[i], 10), entities: ents(rs.slice(i + 1, j), false) };
      i = j;
    }
  }
  const entities = sec.ENTITIES ? ents(recs(sec.ENTITIES[0], sec.ENTITIES[1]), true) : [];
  const lay: { n: string; o: number }[] = [];
  if (sec.OBJECTS) for (const r of recs(sec.OBJECTS[0], sec.OBJECTS[1])) if (r.t === 'LAYOUT' && g(r, 1)) lay.push({ n: g(r, 1) as string, o: n(r, 71) });
  lay.sort((a, b) => a.o - b.o || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
  const sk = Object.keys(skipped).sort();
  if (sk.length) W.push('Skipped unsupported entities: ' + sk.map(k => `${k}×${skipped[k]}`).join(', '));
  if (mesh) W.push(`Skipped ${mesh} polygon mesh(es)`);
  if (errs) W.push(`${errs} malformed entities skipped`);

  const a = { x: hn('$EXTMIN', 10), y: hn('$EXTMIN', 20) }, c = { x: hn('$EXTMAX', 10), y: hn('$EXTMAX', 20) };
  let extents: Box2 | null = [a.x, a.y, c.x, c.y].every(v => Number.isFinite(v) && Math.abs(v) < 1e15) && c.x >= a.x && c.y >= a.y && (c.x > a.x || c.y > a.y) ? { min: a, max: c } : null;
  if (!extents) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const e of entities) if (e.space === 'model') for (const p of epts(e)) if (Number.isFinite(p.x) && Number.isFinite(p.y)) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y }
    extents = x0 <= x1 ? { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } } : null;
  }
  let iu = hn('$INSUNITS', 70); if (!Number.isFinite(iu)) iu = 0;
  let u = UN[Math.trunc(iu)], guessed = false;
  if (!u) {
    guessed = true;
    const dim = extents ? Math.max(extents.max.x - extents.min.x, extents.max.y - extents.min.y) : 0;
    u = dim > 1000 ? UN[4] : dim > 100 ? UN[5] : UN[6];
  }
  return { doc: { version, units: u[0], unitScaleToMetres: u[1], unitsGuessed: guessed, layers, blocks, entities, layouts: lay.map(l => l.n), extents }, warnings: W };
}

export function parseDxf(input: string | ArrayBuffer | Uint8Array): DxfParseResult {
  const W: string[] = [];
  try {
    let tk: Tok;
    if (typeof input === 'string') tk = tokAscii(input);
    else {
      const b = input instanceof Uint8Array ? input : new Uint8Array(input);
      const sig = 'AutoCAD Binary DXF';
      let bin = b.length >= 22;
      for (let i = 0; bin && i < sig.length; i++) if (b[i] !== sig.charCodeAt(i)) bin = false;
      if (bin) {
        const u8 = new TextDecoder('utf-8', { fatal: true }), w = new TextDecoder('windows-1252');
        tk = tokBin(b, u => { let a = true; for (let i = 0; i < u.length; i++) if (u[i] > 127) { a = false; break } if (a) { let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return s } try { return u8.decode(u) } catch { return w.decode(u) } });
      } else tk = tokAscii(decBytes(b));
    }
    return build(tk, W);
  } catch (x) {
    W.push('Parser failure: ' + msg(x));
    return { doc: emptyDoc(), warnings: W };
  }
}

export async function parseCad(file: ArrayBuffer, name: string, dwgToDxf?: DwgToDxf): Promise<DxfParseResult> {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase(), h = new Uint8Array(file, 0, Math.min(4, file.byteLength));
  const dwg = ext === 'dwg' || (h.length === 4 && h[0] === 65 && h[1] === 67 && h[2] === 49 && h[3] === 48);
  if (dwg) {
    if (!dwgToDxf) return { doc: emptyDoc(), warnings: ['DWG input requires a DWG→DXF converter; none supplied'] };
    try { const r = await dwgToDxf(file); return parseDxf(typeof r === 'string' ? r : new Uint8Array(r)) } catch (x) { return { doc: emptyDoc(), warnings: ['DWG conversion failed: ' + msg(x)] } }
  }
  const r = parseDxf(new Uint8Array(file));
  if (ext !== 'dxf') r.warnings.unshift(`Unrecognised extension ".${ext}"; parsed as DXF`);
  return r;
}

export function flattenInserts(doc: DxfDocument, entities?: RawEntity[], opts?: { maxDepth?: number; skipLayers?: (l: string) => boolean }): RawEntity[] {
  const md = opts?.maxDepth ?? 8, sk = opts?.skipLayers, out: RawEntity[] = [];
  const ex = (ins: Ins, pt: T | null, depth: number, stack: string[]): void => {
    const bl = doc.blocks[ins.blockName];
    if (!bl || depth >= md || stack.indexOf(ins.blockName) >= 0) return;
    const cols = Math.max(1, Math.min(Math.trunc(ins.columns) || 1, 100000)), rows = Math.max(1, Math.min(Math.trunc(ins.rows) || 1, 100000));
    const cs = Math.cos(ins.rotation), sn = Math.sin(ins.rotation), sc = ins.scale;
    const bc = ins.color === null ? (doc.layers[ins.layer]?.color ?? null) : ins.color;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const ox = c * ins.colSpacing, oy = r * ins.rowSpacing;
      const M = mul([1, 0, 0, 1, ins.position.x + ox * cs - oy * sn, ins.position.y + ox * sn + oy * cs], mul([cs, sn, -sn, cs, 0, 0], mul([sc.x, 0, 0, sc.y, 0, 0], [1, 0, 0, 1, -bl.base.x, -bl.base.y])));
      const zo = ins.position.z - sc.z * bl.base.z;
      const lt: T = pt ? { m: mul(pt.m, M), zs: pt.zs * sc.z, zo: pt.zs * zo + pt.zo } : { m: M, zs: sc.z, zo };
      const sfx = rows * cols > 1 ? `#${r}_${c}` : '';
      for (const ch of bl.entities) {
        const layer = ch.layer === '0' ? ins.layer : ch.layer;
        if (sk && sk(layer)) continue;
        const c2: RawEntity = { ...ch, layer, color: ch.color === 0 ? bc : ch.color, linetype: ch.linetype.toUpperCase() === 'BYBLOCK' ? ins.linetype : ch.linetype, space: ins.space, handle: `${ins.handle}${sfx}/${ch.handle}`, ...(ins.layout !== undefined ? { layout: ins.layout } : {}) };
        if (c2.type === 'INSERT') ex(c2, lt, depth + 1, [...stack, ins.blockName]); else out.push(xf(c2, lt));
      }
    }
  };
  for (const e of entities ?? doc.entities) { if (sk && sk(e.layer)) continue; out.push(e); if (e.type === 'INSERT') ex(e, null, 0, []) }
  return out;
}

export function entityToPolylines(e: RawEntity, tol = 0.01): { points: Vec2[]; closed: boolean }[] {
  const o = (a: Vec2[], closed: boolean): { points: Vec2[]; closed: boolean }[] => {
    const p = a.filter(v => Number.isFinite(v.x) && Number.isFinite(v.y)).map(xy);
    if (closed && p.length > 1 && Math.abs(p[0].x - p[p.length - 1].x) < 1e-12 && Math.abs(p[0].y - p[p.length - 1].y) < 1e-12) p.pop();
    return p.length > 1 ? [{ points: p, closed }] : [];
  };
  const sw = (s: number, en: number) => { while (en <= s) en += TAU; return en };
  try {
    switch (e.type) {
      case 'LINE': return o([e.a, e.b], false);
      case 'POLYLINE': return o(bulgePolyline(e.points, e.bulges, e.closed, tol), e.closed);
      case 'POLYLINE3D': return o(e.points, e.closed);
      case 'ARC': return o(tessellateArc(e.center, e.radius, e.start, sw(e.start, e.end), tol), false);
      case 'CIRCLE': return o(tessellateArc(e.center, e.radius, 0, TAU, tol), true);
      case 'ELLIPSE': { const en = sw(e.start, e.end); return o(tessellateEllipse(e.center, e.major, e.ratio, e.start, en, tol), en - e.start >= TAU - 1e-9) }
      case 'SPLINE': {
        const cp = e.controlPoints.map(xy), fp = e.fitPoints.map(xy);
        if (cp.length >= 2 && e.degree >= 1 && e.knots.length === cp.length + e.degree + 1) return o(tessellateSpline(e.degree, cp, e.knots, e.weights.length === cp.length ? e.weights : undefined, e.closed, tol), e.closed);
        if (!cp.length && fp.length >= 3) { const f = fitSplineThrough(fp, 3); return o(tessellateSpline(f.degree, f.controlPoints, f.knots, undefined, false, tol), false) }
        return o(cp.length ? cp : fp, e.closed);
      }
      case 'HATCH': return e.loops.flatMap(l => o(bulgePolyline(l.points, l.bulges, true, tol), true));
      case 'SOLID': case 'FACE3D': return o(e.points, true);
      case 'LEADER': return o(e.points, false);
      default: return [];
    }
  } catch { return [] }
}

export function aciToHex(aci: number): string {
  const h = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.floor(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const a = Math.trunc(aci);
  if (a >= 1 && a <= 9) return ['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FFFFFF', '#808080', '#C0C0C0'][a - 1];
  if (a >= 250 && a <= 255) return ['#333333', '#505050', '#696969', '#828282', '#BEBEBE', '#FFFFFF'][a - 250];
  if (!(a >= 10 && a <= 249)) return '#FFFFFF';
  const i = a - 10, hue = Math.floor(i / 10) * 15, p = i % 10, mx = [255, 204, 153, 127, 76][p >> 1], mn = p & 1 ? Math.floor(mx / 2) : 0, k = Math.floor(hue / 60), f = (hue % 60) / 60, ri = mn + (mx - mn) * f, fa = mn + (mx - mn) * (1 - f);
  return [h(mx, ri, mn), h(fa, mx, mn), h(mn, mx, ri), h(mn, fa, mx), h(ri, mn, mx), h(mx, mn, fa)][k];
}

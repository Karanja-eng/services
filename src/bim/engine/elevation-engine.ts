import type { BIMElement, Box2, BIMModel, DrawEntity, DrawingDoc, DrawLayer, ElevationDef, MeshData, Polygon, Vec2 } from './bim-contract';
import { createSpatialIndex } from './geom-core';
import { clipSegmentToPolygon, polygonBoolean } from './geom-poly';
import { getMaterialDef } from './materials';

export interface ElevationOpts { materialHatch?: boolean }
type V3 = [number, number, number];
type Hit = [number, number];
const TOL = 1e-4, EP = 1e-6, MINLEN = 2e-5, QN = 1e4, COS30 = Math.cos(Math.PI / 6), KM = 67108864;
const LAYERS: DrawLayer[] = ([['E-OUTLINE', '#000000', 0.5], ['E-EDGE', '#1a1a1a', 0.25], ['E-GROUND', '#000000', 0.7], ['E-FILL', '#808080', 0.13], ['E-ANNO', '#0000aa', 0.18], ['E-LEVEL', '#007700', 0.18]] as [string, string, number][])
  .map(([name, color, lineweight]) => ({ name, color, lineweight, linetype: 'continuous', visible: true, locked: false }));
const DIRS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
const NAMES: Record<string, string> = { E: 'EAST', NE: 'NORTH-EAST', N: 'NORTH', NW: 'NORTH-WEST', W: 'WEST', SW: 'SOUTH-WEST', S: 'SOUTH', SE: 'SOUTH-EAST' };
const fmt = (z: number): string => `${z < -5e-4 ? '-' : '+'}${Math.abs(z).toFixed(3)}`;
const dirName = (d: number): string => {
  const deg = (((d * 180) / Math.PI) % 360 + 360) % 360, k = Math.round(deg / 45);
  return Math.abs(deg - k * 45) < 1 ? `${NAMES[DIRS[k % 8]]} ELEVATION` : `ELEVATION ${deg.toFixed(0)}\u00b0`;
};

export function generateElevation(def: ElevationDef, meshes: MeshData[], model: BIMModel, opts: ElevationOpts = {}): DrawingDoc {
  const sc = Number.isFinite(def.scale) && def.scale > 0 ? def.scale : 100, u = sc / 1000;
  const ents: DrawEntity[] = [], warns: string[] = [];
  let cnt = 0, X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity;
  const ext = (x: number, y: number): void => { if (x < X0) X0 = x; if (x > X1) X1 = x; if (y < Y0) Y0 = y; if (y > Y1) Y1 = y; };
  const st = (layer: string, lineweight: number, linetype = 'continuous') => ({ layer, lineweight, linetype });
  const sid = (s?: string) => (s ? { sourceId: s } : {});
  const line = (a: Vec2, b: Vec2, layer: string, lw: number, lt = 'continuous', s?: string): void => { ents.push({ id: `el-${cnt++}`, style: st(layer, lw, lt), ...sid(s), type: 'line', a, b }); ext(a.x, a.y); ext(b.x, b.y); };
  const text = (p: Vec2, h: number, s: string, anchor: 'left' | 'center' | 'right', layer = 'E-ANNO'): void => { ents.push({ id: `el-${cnt++}`, style: st(layer, 0.18), type: 'text', position: p, height: h, rotation: 0, content: s, anchor }); ext(p.x, p.y); };
  const poly = (points: Vec2[], layer: string, lw: number, s?: string): void => { ents.push({ id: `el-${cnt++}`, style: st(layer, lw), ...sid(s), type: 'polyline', points, closed: true }); for (const p of points) ext(p.x, p.y); };
  const idx = createSpatialIndex<number>(1);

  const run = (): void => {
    const d = Number.isFinite(def.direction) ? def.direction : 0;
    const vx = -Math.cos(d), vy = -Math.sin(d), rx = -Math.sin(d), ry = Math.cos(d);
    const inter = def.kind === 'interior';
    const sto = def.storeyId === undefined ? undefined : model.storeys.find((s) => s.id === def.storeyId);
    const planes: [number, number, boolean][] = [];
    if (inter && def.bounds) {
      const b = def.bounds;
      planes.push([0, b.min.x, true], [0, b.max.x, false], [1, b.min.y, true], [1, b.max.y, false]);
      if (sto) planes.push([2, sto.elevation, true], [2, sto.elevation + sto.height, false]);
    } else if (inter) warns.push('Interior elevation without bounds: treated as exterior');
    const gz = inter && sto ? sto.elevation : 0;
    const clipP = (p: V3[], ax: number, val: number, ge: boolean): V3[] => {
      const o: V3[] = [], s = ge ? 1 : -1;
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length], da = s * (a[ax] - val), db = s * (b[ax] - val);
        if (da >= 0) o.push(a);
        if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); o.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
      }
      return o;
    };
    const T: number[] = [], TM: number[] = [];
    meshes.forEach((m, mi) => {
      const P = m.positions, I = m.indices, N = m.normals, hasN = N !== undefined && N.length >= P.length;
      for (let k = 0; k + 2 < I.length; k += 3) {
        const ia = I[k] * 3, ib = I[k + 1] * 3, ic = I[k + 2] * 3;
        if (Math.max(ia, ib, ic) + 2 >= P.length) continue;
        const a: V3 = [P[ia], P[ia + 1], P[ia + 2]]; let b: V3 = [P[ib], P[ib + 1], P[ib + 2]], c: V3 = [P[ic], P[ic + 1], P[ic + 2]];
        if (!a.concat(b, c).every(Number.isFinite)) continue;
        if (hasN) {
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
          const g = (uy * wz - uz * wy) * (N[ia] + N[ib] + N[ic]) + (uz * wx - ux * wz) * (N[ia + 1] + N[ib + 1] + N[ic + 1]) + (ux * wy - uy * wx) * (N[ia + 2] + N[ib + 2] + N[ic + 2]);
          if (g < 0) { const t = b; b = c; c = t; }
        }
        let pl: V3[] = [a, b, c];
        for (const q of planes) { pl = clipP(pl, q[0], q[1], q[2]); if (pl.length < 3) break; }
        for (let j = 1; j + 1 < pl.length; j++) { T.push(...pl[0], ...pl[j], ...pl[j + 1]); TM.push(mi); }
      }
    });
    const nT = T.length / 9;
    if (nT === 0) { warns.push('No geometry: empty model'); return; }
    const Q = new Float64Array(nT * 9), face = new Int8Array(nT), NR = new Float64Array(nT * 3), ok = new Uint8Array(nT);
    let wmin = Infinity, wmax = -Infinity, xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (let i = 0; i < nT; i++) {
      const o = i * 9, ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], wx = T[o + 6] - T[o], wy = T[o + 7] - T[o + 1], wz = T[o + 8] - T[o + 2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz);
      if (!(l > 1e-12)) continue;
      ok[i] = 1; NR[i * 3] = nx / l; NR[i * 3 + 1] = ny / l; NR[i * 3 + 2] = nz / l;
      const nv = (nx * vx + ny * vy) / l; face[i] = nv < -1e-6 ? 1 : nv > 1e-6 ? -1 : 0;
      for (let k = 0; k < 3; k++) {
        const x = T[o + 3 * k], y = T[o + 3 * k + 1], X = x * rx + y * ry, Y = T[o + 3 * k + 2], W = x * vx + y * vy;
        Q[o + 3 * k] = X; Q[o + 3 * k + 1] = Y; Q[o + 3 * k + 2] = W;
        if (X < xmin) xmin = X; if (X > xmax) xmax = X; if (Y < ymin) ymin = Y; if (Y > ymax) ymax = Y; if (W < wmin) wmin = W; if (W > wmax) wmax = W;
      }
    }
    if (!Number.isFinite(xmin)) { warns.push('No valid triangles'); return; }
    const O = new Float64Array(nT * 14);
    const span = Math.max(xmax - xmin, ymax - ymin, 1);
    idx.clear(); (idx as unknown as { cell?: number }).cell = undefined;
    const ix = createSpatialIndex<number>(span / Math.max(8, Math.min(200, Math.sqrt(nT))));
    for (let i = 0; i < nT; i++) {
      if (!ok[i] || face[i] <= 0) continue;
      const o = i * 9; let a = [Q[o], Q[o + 1], Q[o + 2]], b = [Q[o + 3], Q[o + 4], Q[o + 5]], c = [Q[o + 6], Q[o + 7], Q[o + 8]];
      let det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(det) < 1e-10) continue;
      if (det < 0) { const t = b; b = c; c = t; det = -det; }
      const xs = [a[0], b[0], c[0]], ys = [a[1], b[1], c[1]], p = i * 14;
      for (let k = 0; k < 3; k++) {
        const q = (k + 1) % 3, ex = xs[q] - xs[k], ey = ys[q] - ys[k], l = Math.hypot(ex, ey), nx = -ey / l, ny = ex / l;
        O[p + 3 * k] = nx; O[p + 3 * k + 1] = ny; O[p + 3 * k + 2] = nx * xs[k] + ny * ys[k];
      }
      O[p + 9] = ((b[2] - a[2]) * (c[1] - a[1]) - (c[2] - a[2]) * (b[1] - a[1])) / det;
      O[p + 10] = ((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) / det;
      O[p + 11] = a[0]; O[p + 12] = a[1]; O[p + 13] = a[2];
      ix.insert({ min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } }, i);
    }
    const vid = new Map<string, number>(), VX: number[] = [], VY: number[] = [], VZ: number[] = [], TV = new Int32Array(nT * 3);
    for (let i = 0; i < nT; i++) {
      if (!ok[i]) continue;
      for (let k = 0; k < 3; k++) {
        const x = T[i * 9 + 3 * k], y = T[i * 9 + 3 * k + 1], z = T[i * 9 + 3 * k + 2], key = `${Math.round(x * QN)},${Math.round(y * QN)},${Math.round(z * QN)}`;
        let id = vid.get(key);
        if (id === undefined) { id = VX.length; vid.set(key, id); VX.push(x); VY.push(y); VZ.push(z); }
        TV[i * 3 + k] = id;
      }
    }
    const em = new Map<number, number>(), EA: number[] = [], EB: number[] = [], E1: number[] = [], E2: number[] = [], EC: number[] = [];
    for (let i = 0; i < nT; i++) {
      if (!ok[i]) continue;
      for (let k = 0; k < 3; k++) {
        const a = TV[i * 3 + k], b = TV[i * 3 + (k + 1) % 3];
        if (a === b) continue;
        const key = a < b ? a * KM + b : b * KM + a, e = em.get(key);
        if (e === undefined) { em.set(key, EA.length); EA.push(a); EB.push(b); E1.push(i); E2.push(-1); EC.push(1); }
        else { EC[e]++; if (E2[e] < 0) E2[e] = i; }
      }
    }
    const stamp = new Int32Array(nT).fill(-1), wr = Math.max(wmax - wmin, 1e-9);
    const seg = (ax: number, ay: number, dx: number, dy: number, t0: number, t1: number, layer: string, lw: number): void =>
      line({ x: ax + dx * t0, y: ay + dy * t0 }, { x: ax + dx * t1, y: ay + dy * t1 }, layer, lw);
    for (let e = 0; e < EA.length; e++) {
      let cls = 0; const t1 = E1[e];
      if (EC[e] === 1) cls = 2;
      else if (EC[e] === 2) {
        const t2 = E2[e], f1 = face[t1], f2 = face[t2];
        if ((f1 > 0) !== (f2 > 0)) cls = 1;
        else if (f1 > 0 && NR[t1 * 3] * NR[t2 * 3] + NR[t1 * 3 + 1] * NR[t2 * 3 + 1] + NR[t1 * 3 + 2] * NR[t2 * 3 + 2] < COS30) cls = 2;
      } else cls = 2;
      if (!cls) continue;
      const a = EA[e], b = EB[e];
      const ax = VX[a] * rx + VY[a] * ry, ay = VZ[a], aw = VX[a] * vx + VY[a] * vy, bx = VX[b] * rx + VY[b] * ry, by = VZ[b], bw = VX[b] * vx + VY[b] * vy;
      const dx = bx - ax, dy = by - ay, dw = bw - aw, L = Math.hypot(dx, dy);
      if (L < MINLEN) continue;
      const hid: Hit[] = [];
      for (const j of ix.search({ min: { x: Math.min(ax, bx) - EP, y: Math.min(ay, by) - EP }, max: { x: Math.max(ax, bx) + EP, y: Math.max(ay, by) + EP } })) {
        if (stamp[j] === e) continue;
        stamp[j] = e;
        const o = j * 14; let lo = 0, hi = 1;
        for (let k = 0; k < 3 && lo < hi; k++) {
          const nx = O[o + 3 * k], ny = O[o + 3 * k + 1], f0 = nx * ax + ny * ay - O[o + 3 * k + 2] - EP, f1 = nx * dx + ny * dy;
          if (Math.abs(f1) < 1e-12) { if (f0 < 0) lo = 2; } else { const t = -f0 / f1; if (f1 > 0) { if (t > lo) lo = t; } else if (t < hi) hi = t; }
        }
        if (hi - lo < 1e-9) continue;
        const gx = O[o + 9], gy = O[o + 10], g0 = aw - O[o + 13] - gx * (ax - O[o + 11]) - gy * (ay - O[o + 12]), g1 = dw - gx * dx - gy * dy;
        const ga = g0 + g1 * lo, gb = g0 + g1 * hi;
        if (ga <= TOL && gb <= TOL) continue;
        if (ga > TOL && gb > TOL) hid.push([lo, hi]);
        else { const tc = (TOL - g0) / g1; hid.push(ga > TOL ? [lo, tc] : [tc, hi]); }
      }
      hid.sort((p, q) => p[0] - q[0]);
      const near = (aw + bw) / 2 - wmin <= 0.5 * wr, layer = cls === 1 ? 'E-OUTLINE' : 'E-EDGE', lw = cls === 1 ? 0.5 : near ? 0.25 : 0.13;
      let cur = 0;
      for (const h of hid) { if (h[0] > cur && (h[0] - cur) * L > MINLEN) seg(ax, ay, dx, dy, cur, h[0], layer, lw); if (h[1] > cur) cur = h[1]; }
      if (cur < 1 && (1 - cur) * L > MINLEN) seg(ax, ay, dx, dy, cur, 1, layer, lw);
    }
    line({ x: xmin - 1.5, y: gz }, { x: xmax + 1.5, y: gz }, 'E-GROUND', 0.7);

    const byId = new Map<string, BIMElement>(); for (const el of model.elements) byId.set(el.id, el);
    const byMesh: number[][] = meshes.map(() => []);
    for (let i = 0; i < nT; i++) if (ok[i] && face[i] > 0) byMesh[TM[i]].push(i);
    const tpoly = (i: number): Polygon | null => {
      const o = i * 9; let p: Vec2[] = [{ x: Q[o], y: Q[o + 1] }, { x: Q[o + 3], y: Q[o + 4] }, { x: Q[o + 6], y: Q[o + 7] }];
      const det = (p[1].x - p[0].x) * (p[2].y - p[0].y) - (p[2].x - p[0].x) * (p[1].y - p[0].y);
      if (Math.abs(det) < 1e-8) return null;
      if (det < 0) p = [p[0], p[2], p[1]];
      return { outer: p, holes: [] };
    };
    const frames = new Map<string, [number, number, number, number]>();
    try {
      for (let mi = 0; mi < meshes.length; mi++) {
        const tr = byMesh[mi]; if (!tr.length) continue;
        const m = meshes[mi], md = getMaterialDef(model, m.materialId), kind = byId.get(m.elementId)?.kind;
        const glass = m.materialId === 'glass' || md.opacity < 0.6, fr = kind === 'door' || kind === 'window';
        const hat = !!opts.materialHatch && (md.texture === 'brick' || md.texture === 'blockwork' || md.texture === 'roof_sheet') && md.hatch !== '' && md.hatch !== 'none';
        if (!glass && !hat && !fr) continue;
        if (tr.length > 1500) { warns.push(`Enrichment skipped for ${m.elementId}`); continue; }
        const faces: Polygon[] = [], occ: Polygon[] = [], seen = new Set<number>();
        for (const i of tr) {
          const p = tpoly(i); if (!p) continue;
          faces.push(p);
          const xs = p.outer.map((q) => q.x), ys = p.outer.map((q) => q.y), cx = (xs[0] + xs[1] + xs[2]) / 3, cy = (ys[0] + ys[1] + ys[2]) / 3, wi = (Q[i * 9 + 2] + Q[i * 9 + 5] + Q[i * 9 + 8]) / 3;
          for (const j of ix.search({ min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } })) {
            if (seen.has(j) || TM[j] === mi) continue;
            const o = j * 14;
            if (O[o + 13] + O[o + 9] * (cx - O[o + 11]) + O[o + 10] * (cy - O[o + 12]) < wi - TOL) { seen.add(j); const q = tpoly(j); if (q) occ.push(q); }
          }
        }
        if (occ.length > 4000) { warns.push(`Enrichment skipped for ${m.elementId}`); continue; }
        const vis = occ.length ? polygonBoolean(faces, occ, 'difference') : faces;
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const pg of vis) for (const p of pg.outer) { bx0 = Math.min(bx0, p.x); by0 = Math.min(by0, p.y); bx1 = Math.max(bx1, p.x); by1 = Math.max(by1, p.y); }
        if (!Number.isFinite(bx0)) continue;
        if (fr) { const f = frames.get(m.elementId); frames.set(m.elementId, f ? [Math.min(f[0], bx0), Math.min(f[1], by0), Math.max(f[2], bx1), Math.max(f[3], by1)] : [bx0, by0, bx1, by1]); }
        if (glass) {
          const s = Math.min(bx1 - bx0, by1 - by0), cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
          if (s > 0.05) for (const o of [-0.12, 0.12]) for (const pg of vis) for (const [p, q] of clipSegmentToPolygon({ x: cx + o * s - 0.3 * s, y: cy - 0.3 * s }, { x: cx + o * s + 0.3 * s, y: cy + 0.3 * s }, pg)) line(p, q, 'E-FILL', 0.13, 'continuous', m.elementId);
        }
        if (hat) ents.push({ id: `el-${cnt++}`, style: st('E-FILL', 0.13), sourceId: m.elementId, type: 'hatch', polygons: vis, pattern: md.hatch, scale: md.hatchScale * sc / 100, angle: md.hatchAngle });
      }
      for (const [id, f] of frames) poly([{ x: f[0], y: f[1] }, { x: f[2], y: f[1] }, { x: f[2], y: f[3] }, { x: f[0], y: f[3] }], 'E-EDGE', 0.25, id);
    } catch (err) { warns.push('Facade enrichment failed: ' + (err instanceof Error ? err.message : String(err))); }

    const lvl: { z: number; t: string }[] = [];
    const addL = (z: number, t: string): void => { if (!Number.isFinite(z)) return; const o = lvl.find((l) => Math.abs(l.z - z) < 5e-4); if (o) o.t += ' / ' + t; else lvl.push({ z, t }); };
    if (!inter) addL(0, 'NGL');
    for (const s of [...model.storeys].sort((a, b) => a.elevation - b.elevation)) if (!inter || s.id === def.storeyId) addL(s.elevation, 'FFL');
    if (!inter) for (const el of model.elements) {
      if (el.kind !== 'roof' || el.hidden || !el.boundary.length) continue;
      const s = model.storeys.find((q) => q.id === el.storeyId), base = (s ? s.elevation : 0) + el.baseZ, xs = el.boundary.map((p) => p.x), ys = el.boundary.map((p) => p.y);
      const sp = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      addL(base, el.roofType === 'flat' ? 'ROOF' : 'EAVES');
      if (el.roofType !== 'flat') addL(base + (el.roofType === 'mono' ? sp : sp / 2) * Math.tan((el.pitchDeg * Math.PI) / 180), 'RIDGE');
    }
    lvl.sort((a, b) => a.z - b.z);
    const xm = xmax + 1.5 + 2 * u;
    for (const l of lvl) {
      line({ x: xm, y: l.z }, { x: xm + 16 * u, y: l.z }, 'E-LEVEL', 0.18);
      poly([{ x: xm + 2 * u, y: l.z }, { x: xm + 0.5 * u, y: l.z + 3 * u }, { x: xm + 3.5 * u, y: l.z + 3 * u }], 'E-LEVEL', 0.18);
      text({ x: xm + 5 * u, y: l.z + 0.5 * u }, 2.5 * u, `${fmt(l.z)} ${l.t}`, 'left', 'E-LEVEL');
    }
    const gx = new Set<number>(), base = Math.min(ymin, gz);
    for (const g of model.grids) {
      const gdx = g.end.x - g.start.x, gdy = g.end.y - g.start.y, gl = Math.hypot(gdx, gdy);
      if (!(gl > 1e-9) || Math.abs((gdx * vy - gdy * vx) / gl) > 0.05) continue;
      const x = ((g.start.x + g.end.x) / 2) * rx + ((g.start.y + g.end.y) / 2) * ry, k = Math.round(x * 1000);
      if (x < xmin - 0.5 || x > xmax + 0.5 || gx.has(k)) continue;
      gx.add(k);
      const cy = ymax + 12 * u;
      line({ x, y: base }, { x, y: ymax + 8 * u }, 'E-ANNO', 0.13, 'center');
      ents.push({ id: `el-${cnt++}`, style: st('E-ANNO', 0.18), type: 'circle', center: { x, y: cy }, radius: 4 * u }); ext(x - 4 * u, cy + 4 * u);
      text({ x, y: cy - 1.25 * u }, 2.5 * u, g.label, 'center');
    }
    text({ x: (xmin + xmax) / 2, y: base - 10 * u }, 5 * u, `${inter ? 'INTERIOR ' : ''}${dirName(d)} 1:${sc}`, 'center');
  };
  try { run(); } catch (err) { warns.push('Elevation failed: ' + (err instanceof Error ? err.message : String(err))); } finally { idx.clear(); }
  const wx = Number.isFinite(X0) ? X0 : 0, wy = Number.isFinite(Y0) ? Y0 - 4 * u : 0;
  warns.forEach((w, i) => text({ x: wx, y: wy - i * 4 * u }, 2.5 * u, `WARNING: ${w}`, 'left'));
  const bounds: Box2 = Number.isFinite(X0) ? { min: { x: X0, y: Y0 }, max: { x: X1, y: Y1 } } : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
  return { id: def.id, name: def.name, kind: 'elevation', ...(def.storeyId === undefined ? {} : { storeyId: def.storeyId }), scale: sc, entities: ents, blocks: {}, layers: LAYERS.map((l) => ({ ...l })), bounds };
}
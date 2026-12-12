import type { BIMElement, BIMModel, Box2, Discipline, DxfDocument, GridLine, Id, RawEntity, RecogInput, RecogResult, SourceFile, Storey, UnresolvedItem, Vec2, WallElement } from './bim-contract';
import { createSpatialIndex } from './geom-core';
import { polyArea } from './geom-poly';
import { emptyModel, newId } from './bim-store';
import { flattenInserts } from './dxf-reader';
import { recognizeWallsAndOpenings } from './recog-walls';
import { recognizeStructureAndSpaces } from './recog-structure';

type Disc = Exclude<Discipline, 'unknown'>;
type Kind = 'plan' | 'section' | 'elevation' | 'detail' | 'site' | 'schedule' | 'unknown';
type Bx = [number, number, number, number];
type TextE = Extract<RawEntity, { type: 'TEXT' }>;
export interface SheetInfo { kind: Kind; title: string; scale: number | null; box: Box2; idx: number[]; lvl: number | null; name: string; roof: boolean; elev: number | null }
interface TI { kind: Kind; lvl: number | null; name: string; roof: boolean }
interface Ctx { f: { fileId: Id; name: string; doc: DxfDocument }; us: number; ents: RawEntity[]; sh: SheetInfo[]; disc: Discipline }
interface Wr { c: Ctx; s: SheetInfo; id: Id; lv: number | null; sid: Id | null; dx: number; dy: number }

const DISCS: Disc[] = ['architectural', 'structural', 'electrical', 'plumbing', 'hvac', 'fire', 'site'];
const KEYS = ((): Map<string, Disc> => {
  const m = new Map<string, Disc>();
  const r = (d: Disc, s: string) => { for (const k of s.split(' ')) m.set(k, d); };
  r('architectural', 'WALL WALLS DOOR DOORS WINDOW WINDOWS WIN ROOM ROOMS FURN FURNITURE STAIR STAIRS CEIL CEILING ARCH ARCHITECTURAL GLAZ PARTITION FINISH FLOR');
  r('structural', 'COL COLS COLUMN COLUMNS BEAM BEAMS SLAB SLABS FOUNDATION FOOTING FTG STRUCT STRUCTURAL STR GIRDER PILE REBAR LINTEL STEEL CONC FRAMING');
  r('electrical', 'ELEC ELECTRICAL LITE LIGHT LIGHTS LIGHTING LTG POWER POWR PWR SOCKET SOCKETS SWITCH SWITCHES DB CONDUIT CABLE CABLES DATA TEL LV EARTH SWBD');
  r('plumbing', 'PLUMB PLUMBING SANR SANITARY SAN DRAIN DRAINAGE SEWER SEWAGE WATER WASTE HW CW WC PIPE PIPES PIPING');
  r('hvac', 'HVAC DUCT DUCTS VENT VENTILATION AC MECH MECHANICAL DIFFUSER HEAT AIR');
  r('fire', 'FIRE SPRN SPRINKLER SPRINKLERS SPRK HYDRANT ALARM SMOKE');
  r('site', 'SITE CONTOUR CONTOURS FENCE ROAD ROADS TOPO LAND LANDSCAPE BOUNDARY PAVING TREE TREES KERB');
  return m;
})();
const PFX: Record<string, Disc> = { A: 'architectural', S: 'structural', E: 'electrical', P: 'plumbing', M: 'hvac', F: 'fire', C: 'site', L: 'site' };
const EV: [RegExp, Disc][] = [
  [/(?:^|[^A-Z])(?:SOCKET|SOCK|SWITCH|DB|LUMINAIRE|LIGHT|LAMP|JB|CONDUIT|CCTV)S?(?:[^A-Z]|$)/, 'electrical'],
  [/(?:^|[^A-Z])(?:WC|BASIN|WHB|SINK|SHOWER|URINAL|BATH|BIDET|TAP|GULLY|MANHOLE)S?(?:[^A-Z]|$)/, 'plumbing'],
  [/DUCT|DIFFUSER|AIRCON|SPLIT AC|EXTRACT/, 'hvac'],
  [/SPRINKLER|EXTINGUISHER|SMOKE|HYDRANT|FIRE/, 'fire'],
  [/(?:^|[^A-Z])(?:DOOR|WINDOW|BED|SOFA|DESK|CHAIR|TABLE|WARDROBE|STAIR|KITCHEN|CUPBOARD)S?(?:[^A-Z]|$)/, 'architectural'],
  [/(?:^|[^A-Z])(?:COLUMN|BEAM|FOOTING|PILE)S?(?:[^A-Z]|$)/, 'structural'],
];
const evid = (s: string): Disc | undefined => { const u = s.toUpperCase(); for (const [r, d] of EV) if (r.test(u)) return d; return undefined; };
const ORDN = ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];
const OW = ORDN.map(s => s.toUpperCase());
const OWR = new RegExp('\\b(' + OW.slice(1).join('|') + ')\\b');
const lvlName = (l: number): string => l === 0 ? 'Ground Floor' : l > 0 ? (l <= 10 ? `${ORDN[l]} Floor` : `Level ${l}`) : l === -1 ? 'Basement' : `Basement ${-l}`;
const SC = /\b1\s*:\s*(\d{1,4})\b/;
const LV = /(?:FFL|F\.F\.L\.?|FL|LEVEL|RL)\s*[:=]?\s*([+\-±−]\s*\d+(?:\.\d+)?|\d+\.\d+)/;
const LS = /^\s*([+\-±−]\s*\d+(?:\.\d+)?)\s*$/;
const FRM = /BORDER|TITLEBLOCK|TTLB|TBLK|VPORT|SHEET/;
const msg = (e: unknown) => e instanceof Error ? e.message : String(e);
const clean = (s: string) => s.replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;\\]*;/g, '').replace(/[{}]/g, ' ').toUpperCase().replace(/\s+/g, ' ').trim();

export function classifyLayer(name: string): { discipline: Discipline; score: number } {
  const t = String(name).toUpperCase().replace(/^.*\|/, '').replace(/^.*\$\d\$/, '').split(/[-_.\s$|]+/).filter(Boolean);
  const sc: Partial<Record<Disc, number>> = {};
  const add = (d: Disc, w: number) => { sc[d] = (sc[d] ?? 0) + w; };
  const pd: Disc | undefined = t.length > 1 ? PFX[t[0] ?? ''] : undefined;
  if (pd) add(pd, 2);
  for (let i = pd ? 1 : 0; i < t.length; i++) {
    const k = t[i] ?? '', d = KEYS.get(k);
    if (d) add(d, 2);
    else for (const [kk, dd] of KEYS) if (kk.length > 3 && k.startsWith(kk)) { add(dd, 1.5); break; }
  }
  let best: Disc | null = null, bs = 0;
  for (const d of DISCS) { const v = sc[d] ?? 0; if (v > bs) { bs = v; best = d; } }
  return best ? { discipline: best, score: Math.min(1, bs / 4) } : { discipline: 'unknown', score: 0 };
}

export function classifyFile(doc: DxfDocument): { discipline: Discipline; scores: Record<string, number> } {
  const sc: Record<string, number> = {};
  for (const d of DISCS) sc[d] = 0;
  const cache = new Map<string, { discipline: Discipline; score: number }>();
  for (const e of doc.entities) {
    let c = cache.get(e.layer);
    if (!c) { c = classifyLayer(e.layer); cache.set(e.layer, c); }
    if (c.discipline !== 'unknown') sc[c.discipline] = (sc[c.discipline] ?? 0) + c.score;
    else if (/^CEN/i.test(e.linetype || '')) sc.structural = (sc.structural ?? 0) + .25;
    const ev = e.type === 'INSERT' ? evid(e.blockName) : e.type === 'TEXT' ? evid(e.content) : undefined;
    if (ev) sc[ev] = (sc[ev] ?? 0) + (e.type === 'INSERT' ? 1 : .5);
  }
  const tot = DISCS.reduce((s, d) => s + (sc[d] ?? 0), 0);
  let best: Discipline = 'unknown', bv = 0;
  for (const d of DISCS) { const v = sc[d] ?? 0; if (v > bv) { bv = v; best = d; } }
  if (tot > 0) for (const d of DISCS) sc[d] = (sc[d] ?? 0) / tot;
  return { discipline: best, scores: sc };
}

function pts(e: RawEntity): Vec2[] {
  switch (e.type) {
    case 'LINE': return [e.a, e.b];
    case 'POLYLINE': case 'POLYLINE3D': case 'SOLID': case 'FACE3D': case 'LEADER': return e.points as Vec2[];
    case 'ARC': case 'CIRCLE': return [{ x: e.center.x - e.radius, y: e.center.y - e.radius }, { x: e.center.x + e.radius, y: e.center.y + e.radius }];
    case 'ELLIPSE': { const r = Math.hypot(e.major.x, e.major.y); return [{ x: e.center.x - r, y: e.center.y - r }, { x: e.center.x + r, y: e.center.y + r }]; }
    case 'SPLINE': return e.controlPoints;
    case 'HATCH': return e.loops.flatMap(l => l.points);
    case 'TEXT': { const w = Math.max(e.width || 0, e.content.length * e.height * .6); return [e.position, { x: e.position.x + w * Math.cos(e.rotation), y: e.position.y + w * Math.sin(e.rotation) }]; }
    case 'DIMENSION': return e.defPoints;
    case 'INSERT': case 'POINT': return [e.position];
    default: return [];
  }
}
function box(e: RawEntity, us: number): Bx | null {
  const p = pts(e);
  if (!p.length) return null;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const q of p) { if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) return null; a = Math.min(a, q.x); b = Math.min(b, q.y); c = Math.max(c, q.x); d = Math.max(d, q.y); }
  return [a * us, b * us, c * us, d * us];
}
function mv(e: RawEntity, dx: number, dy: number): RawEntity {
  const p = <T extends Vec2>(v: T): T => ({ ...v, x: v.x + dx, y: v.y + dy });
  switch (e.type) {
    case 'LINE': return { ...e, a: p(e.a), b: p(e.b) };
    case 'POLYLINE': case 'POLYLINE3D': case 'SOLID': case 'FACE3D': case 'LEADER': return { ...e, points: (e.points as Vec2[]).map(v => p(v)) } as RawEntity;
    case 'ARC': case 'CIRCLE': case 'ELLIPSE': return { ...e, center: p(e.center) } as RawEntity;
    case 'SPLINE': return { ...e, controlPoints: e.controlPoints.map(v => p(v)), fitPoints: e.fitPoints.map(v => p(v)) };
    case 'HATCH': return { ...e, loops: e.loops.map(l => ({ ...l, points: l.points.map(v => p(v)) })) };
    case 'TEXT': case 'INSERT': case 'POINT': return { ...e, position: p(e.position) } as RawEntity;
    case 'DIMENSION': return { ...e, defPoints: e.defPoints.map(v => p(v)) };
    default: return e;
  }
}

function parseTitle(s: string): TI | null {
  const T = (kind: Kind, o: Partial<TI> = {}): TI => ({ kind, lvl: null, name: '', roof: false, ...o });
  if (/\bSCHEDULES?\b/.test(s)) return T('schedule');
  if (/\b(?:SITE|LOCATION|BLOCK) PLAN\b/.test(s)) return T('site');
  if (/\bSECTIONS?\b/.test(s)) return T('section');
  if (/\bELEVATIONS?\b/.test(s)) return T('elevation');
  if (/\bDETAILS?\b/.test(s)) return T('detail');
  if (!/\b(?:PLAN|FLOOR|LAYOUT|LEVEL)\b/.test(s)) return null;
  if (/\bROOF\b/.test(s)) return T('plan', { roof: true, name: 'Roof' });
  if (/\b(?:FOUNDATION|FOOTING)S?\b/.test(s)) return T('plan', { lvl: -1, name: 'Foundation' });
  let m = /\bBASEMENT(?:\s*(?:LEVEL|FLOOR)?\s*(\d+))?/.exec(s);
  if (m) { const k = m[1] ? +m[1] : 1; return T('plan', { lvl: -k, name: lvlName(-k) }); }
  if (/\bGROUND\b/.test(s)) return T('plan', { lvl: 0, name: 'Ground Floor' });
  m = OWR.exec(s);
  if (m) { const l = OW.indexOf(m[1] ?? ''); return T('plan', { lvl: l, name: lvlName(l) }); }
  m = /\b(\d+)(?:ST|ND|RD|TH)\b/.exec(s);
  if (m) { const l = +(m[1] ?? 0); return T('plan', { lvl: l, name: lvlName(l) }); }
  if (/\bTYP(?:ICAL|\.)/.test(s)) return T('plan', { name: 'Typical Floor' });
  return T('plan');
}
function levelElev(ss: string[]): number | null {
  for (const rx of [LV, LS]) for (const s of ss) {
    const m = rx.exec(s);
    if (!m) continue;
    let v = parseFloat((m[1] ?? '').replace(/\s/g, '').replace('−', '-').replace('±', ''));
    if (!Number.isFinite(v)) continue;
    if (Math.abs(v) > 100) v /= 1000;
    return v;
  }
  return null;
}

export function detectSheets(ents: RawEntity[], us: number): SheetInfo[] {
  const n = ents.length, bx = new Float64Array(n * 4 + 4), ok: number[] = [];
  let X0 = Infinity, Y0 = Infinity, X1 = -Infinity, Y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const b = box(ents[i] as RawEntity, us);
    if (!b) continue;
    bx.set(b, i * 4); ok.push(i);
    X0 = Math.min(X0, b[0]); Y0 = Math.min(Y0, b[1]); X1 = Math.max(X1, b[2]); Y1 = Math.max(Y1, b[3]);
  }
  if (!ok.length) return [];
  const ext = Math.max(X1 - X0, Y1 - Y0), g = Math.max(3, .04 * ext);
  const B = (i: number): Bx => [bx[i * 4] as number, bx[i * 4 + 1] as number, bx[i * 4 + 2] as number, bx[i * 4 + 3] as number];
  const inb = (i: number, r: Bx) => { const b = B(i), x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2; return x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]; };
  const bb = (r: Bx): Box2 => ({ min: { x: r[0], y: r[1] }, max: { x: r[2], y: r[3] } });
  const ub = (idx: number[]): Bx => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const i of idx) { const q = B(i); a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[2]); d = Math.max(d, q[3]); } return [a, b, c, d]; };
  const cands = ok.filter(i => {
    const e = ents[i] as RawEntity;
    if (e.type !== 'POLYLINE' || e.points.length < 4 || e.points.length > 5 || (e.points.length === 4 && !e.closed)) return false;
    const b = B(i), w = b[2] - b[0], h = b[3] - b[1];
    return Math.min(w, h) >= .04 * ext && Math.abs(Math.abs(polyArea(e.points)) * us * us - w * h) <= .02 * w * h;
  }).map(i => { const r = B(i); return { i, a: (r[2] - r[0]) * (r[3] - r[1]), r }; }).sort((p, q) => q.a - p.a || p.i - q.i).slice(0, 60);
  const frs: typeof cands = [], framed = new Set<number>(), asg = new Int32Array(n).fill(-1);
  const sx = createSpatialIndex<number>(g);
  const grp: number[][] = [];
  if (cands.length) {
    for (const i of ok) sx.insert(bb(B(i)), i);
    const min = Math.max(20, .04 * ok.length);
    const q = cands.filter(c => sx.search(bb(c.r)).filter(j => j !== c.i && inb(j, c.r)).length >= min);
    const kept = q.filter(f => q.filter(h => h !== f && h.a < .6 * f.a && inb(h.i, f.r)).length < 2);
    for (const f of kept) if (!frs.some(a => inb(f.i, a.r))) frs.push(f);
    for (const f of frs) framed.add(f.i);
    frs.forEach((f, k) => {
      grp[k] = [];
      for (const j of sx.search(bb(f.r))) if (!framed.has(j) && asg[j] === -1 && inb(j, f.r)) { asg[j] = k; (grp[k] as number[]).push(j); }
    });
  }
  sx.clear();
  const rem = ok.filter(i => asg[i] === -1 && !framed.has(i));
  const clusters = (ids: number[]): number[][] => {
    const par = ids.map((_, k) => k), h = g / 2, own = new Map<number, number>();
    const find = (a: number): number => { while (par[a] !== a) { par[a] = par[par[a] as number] as number; a = par[a] as number; } return a; };
    ids.forEach((id, k) => {
      const b = B(id), x0 = Math.floor((b[0] - h) / g), x1 = Math.floor((b[2] + h) / g), y0 = Math.floor((b[1] - h) / g), y1 = Math.floor((b[3] + h) / g);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const key = (x + 4194304) * 8388608 + y + 4194304, o = own.get(key);
        if (o === undefined) own.set(key, k);
        else { const a = find(o), c = find(k); if (a !== c) par[Math.max(a, c)] = Math.min(a, c); }
      }
    });
    const m = new Map<number, number[]>();
    ids.forEach((id, k) => { const r = find(k); const l = m.get(r); if (l) l.push(id); else m.set(r, [id]); });
    const all = [...m.values()], isLab = (c: number[]) => c.every(i => (ents[i] as RawEntity).type === 'TEXT');
    const real = all.filter(c => !isLab(c) && c.length >= 3);
    if (!real.length) return all;
    const bs = real.map(ub);
    for (const l of all.filter(isLab)) {
      const lb = ub(l);
      let bi = 0, bd = Infinity;
      bs.forEach((b, k) => { const d = Math.hypot(Math.max(b[0] - lb[2], lb[0] - b[2], 0), Math.max(b[1] - lb[3], lb[1] - b[3], 0)); if (d < bd) { bd = d; bi = k; } });
      (real[bi] as number[]).push(...l);
    }
    return real;
  };
  const mk = (idx: number[], r: Bx | null): SheetInfo => {
    idx.sort((a, b) => a - b);
    const tx = idx.map(i => ents[i] as RawEntity).filter((e): e is TextE => e.type === 'TEXT'), ss = tx.map(t => clean(t.content));
    let bh = -1, ti: TI | null = null, ts = '';
    for (let k = 0; k < tx.length; k++) { const p = parseTitle(ss[k] as string); if (p && (tx[k] as TextE).height > bh) { bh = (tx[k] as TextE).height; ti = p; ts = ss[k] as string; } }
    const sm = SC.exec(ts) ?? ss.map(s => SC.exec(s)).find(Boolean);
    return { kind: ti ? ti.kind : idx.length < 5 ? 'unknown' : 'plan', title: ts, scale: sm ? +(sm[1] ?? 0) : null, box: bb(r ?? ub(idx)), idx, lvl: ti ? ti.lvl : null, name: ti ? ti.name : '', roof: ti ? ti.roof : false, elev: levelElev(ss) };
  };
  const parts: { idx: number[]; r: Bx | null }[] = grp.map((ids, k) => ({ idx: ids, r: (frs[k] as { r: Bx }).r }));
  if (!frs.length || rem.length >= 5) for (const c of clusters(rem)) parts.push({ idx: c, r: null });
  if (!parts.length) parts.push({ idx: ok, r: null });
  return parts.map(p => mk(p.idx, p.r)).sort((a, b) => a.box.min.x - b.box.min.x || a.box.min.y - b.box.min.y);
}

function anchor(c: Ctx, s: SheetInfo, m: 'grid' | 'col' | 'wall'): Vec2 | null {
  const us = c.us;
  let ax = Infinity, ay = Infinity, wx = Infinity, wy = Infinity, nc = 0;
  for (const i of s.idx) {
    const e = c.ents[i] as RawEntity, N = e.layer.toUpperCase();
    if (FRM.test(N)) continue;
    if (m === 'grid') {
      if (!/GRID|AXIS|AXES/.test(N)) continue;
      const l = e.type === 'LINE' ? [e.a, e.b] : e.type === 'POLYLINE' && e.points.length === 2 ? e.points : null;
      if (!l) continue;
      const a = l[0] as Vec2, b = l[1] as Vec2, dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      if (dy > 5 * dx) ax = Math.min(ax, (a.x + b.x) / 2); else if (dx > 5 * dy) ay = Math.min(ay, (a.y + b.y) / 2);
    } else if (m === 'col') {
      if (!/COL/.test(N) || !(e.type === 'CIRCLE' || (e.type === 'POLYLINE' && e.closed))) continue;
      const b = box(e, 1);
      if (b && b[2] - b[0] <= 1.5 / us && b[3] - b[1] <= 1.5 / us) { ax = Math.min(ax, (b[0] + b[2]) / 2); ay = Math.min(ay, (b[1] + b[3]) / 2); nc++; }
    } else {
      if (e.type === 'TEXT' || e.type === 'DIMENSION' || e.type === 'LEADER') continue;
      const b = box(e, 1);
      if (!b) continue;
      if (/WALL/.test(N)) { wx = Math.min(wx, b[0]); wy = Math.min(wy, b[1]); }
      ax = Math.min(ax, b[0]); ay = Math.min(ay, b[1]);
    }
  }
  if (m === 'col' && nc < 2) return null;
  if (m === 'wall' && Number.isFinite(wx)) return { x: wx * us, y: wy * us };
  return Number.isFinite(ax) && Number.isFinite(ay) ? { x: ax * us, y: ay * us } : null;
}

export function importDxfToModel(files: { fileId: Id; name: string; doc: DxfDocument }[], opts: { wallHeight?: number; storeyHeight?: number } = {}): { model: BIMModel; sheets: { id: Id; fileId: Id; kind: string; title: string; storeyId: Id | null; bounds: Box2 }[]; warnings: string[] } {
  const warnings: string[] = [], H = opts.storeyHeight && opts.storeyHeight > 0 ? opts.storeyHeight : 3, cx: Ctx[] = [];
  const cache = new Map<string, Discipline>();
  const lc = (l: string): Discipline => { let d = cache.get(l); if (!d) { d = classifyLayer(l).discipline; cache.set(l, d); } return d; };
  for (const f of files) {
    try {
      let us = f.doc.unitScaleToMetres;
      if (!Number.isFinite(us) || us <= 0) { warnings.push(`${f.name}: invalid unit scale, assuming metres`); us = 1; }
      if (f.doc.unitsGuessed) warnings.push(`${f.name}: units guessed (${f.doc.units})`);
      const hid = (l: string) => { const y = f.doc.layers[l]; return !!y && (y.frozen || y.off); };
      const ents = flattenInserts(f.doc, f.doc.entities, { skipLayers: hid }).filter(e => e.space === 'model');
      const sh = detectSheets(ents, us);
      if (!sh.length) warnings.push(`${f.name}: no drawable model-space entities`);
      cx.push({ f, us, ents, sh, disc: classifyFile(f.doc).discipline });
    } catch (e) { warnings.push(`${f.name}: import failed: ${msg(e)}`); }
  }
  const all: Wr[] = cx.flatMap(c => c.sh.map(s => ({ c, s, id: newId('sheet'), lv: s.lvl, sid: null, dx: 0, dy: 0 })));
  const plans = all.filter(a => a.s.kind === 'plan'), storeys: Storey[] = [];
  try {
    for (const c of cx) {
      const ps = plans.filter(a => a.c === c && !a.s.roof), used = new Set(ps.map(a => a.lv).filter((v): v is number => v !== null));
      let k = 0;
      for (const a of ps.filter(a => a.lv === null)) { while (used.has(k)) k++; a.lv = k; used.add(k); }
    }
    const g = new Map<number, Wr[]>();
    const put = (l: number, a: Wr) => { const x = g.get(l); if (x) x.push(a); else g.set(l, [a]); };
    for (const a of plans) if (!a.s.roof && a.lv !== null) put(a.lv, a);
    const roofs = plans.filter(a => a.s.roof);
    if (roofs.length) { const t = Math.max(-1, ...g.keys()) + 1; for (const a of roofs) { a.lv = t; put(t, a); } }
    const lv = [...g.keys()].sort((p, q) => p - q);
    if (lv.length) {
      const ex = lv.map(l => { for (const a of g.get(l) as Wr[]) if (a.s.elev !== null) return a.s.elev; return null; });
      let gi = lv.findIndex(l => l >= 0);
      if (gi < 0) gi = lv.length - 1;
      const sh0 = lv[gi] === 0 && ex[gi] !== null ? ex[gi] as number : 0, el: number[] = new Array(lv.length).fill(0);
      const rel = (k: number) => ex[k] === null ? null : (ex[k] as number) - sh0;
      el[gi] = lv[gi] === 0 ? 0 : rel(gi) ?? (lv[gi] as number) * H;
      for (let k = gi + 1; k < lv.length; k++) { const d = (el[k - 1] as number) + ((lv[k] as number) - (lv[k - 1] as number)) * H, r = rel(k); el[k] = r !== null && r > (el[k - 1] as number) + .5 ? r : d; }
      for (let k = gi - 1; k >= 0; k--) { const d = (el[k + 1] as number) - ((lv[k + 1] as number) - (lv[k] as number)) * H, r = rel(k); el[k] = r !== null && r < (el[k + 1] as number) - .5 ? r : d; }
      const gr: { l: number; e: number; w: Wr[] }[] = [];
      lv.forEach((l, k) => {
        const p = gr[gr.length - 1], w = g.get(l) as Wr[], e = Math.round((el[k] as number) * 1000) / 1000;
        if (p && Math.abs(e - p.e) <= .15) p.w.push(...w); else gr.push({ l, e, w: [...w] });
      });
      gr.forEach((q, k) => {
        const id = newId('storey'), nx = gr[k + 1], hh = nx && nx.e - q.e > .05 ? nx.e - q.e : H;
        storeys.push({ id, name: q.w.map(a => a.s.name).find(Boolean) || lvlName(q.l), index: q.l, elevation: q.e, height: Math.round(hh * 1000) / 1000 });
        for (const a of q.w) a.sid = id;
      });
    }
  } catch (e) { warnings.push(`storey detection failed: ${msg(e)}`); }
  const todo = plans.filter(a => !a.s.roof && a.sid);
  try {
    if (todo.length > 1) for (const m of ['grid', 'col', 'wall'] as const) {
      const an = todo.map(a => anchor(a.c, a.s, m));
      if (an.every(Boolean)) {
        const r = an[0] as Vec2;
        todo.forEach((a, k) => { a.dx = r.x - (an[k] as Vec2).x; a.dy = r.y - (an[k] as Vec2).y; });
        break;
      }
    }
  } catch (e) { warnings.push(`plan alignment failed: ${msg(e)}`); }
  const elements: BIMElement[] = [], unres: UnresolvedItem[] = [], grids: GridLine[] = [], seen = new Set<Id>(), gseen = new Set<string>();
  const absorb = (r: RecogResult) => {
    const remap = new Map<Id, Id>();
    for (const e of r.elements) if (seen.has(e.id)) remap.set(e.id, newId(e.kind));
    for (const e of r.elements) {
      const id = remap.get(e.id) ?? e.id;
      seen.add(id);
      let x = (id === e.id ? e : { ...e, id }) as BIMElement;
      if ((x.kind === 'door' || x.kind === 'window') && x.hostWallId && remap.has(x.hostWallId)) x = { ...x, hostWallId: remap.get(x.hostWallId) as Id };
      elements.push(x);
    }
    for (const u of r.unresolved) { const v = seen.has(u.id) ? { ...u, id: newId('unres') } : u; seen.add(v.id); unres.push(v); }
    for (const q of r.grids) {
      const k = [q.label, q.start.x.toFixed(3), q.start.y.toFixed(3), q.end.x.toFixed(3), q.end.y.toFixed(3)].join();
      if (gseen.has(k)) continue;
      gseen.add(k);
      const v = seen.has(q.id) ? { ...q, id: newId('grid') } : q;
      seen.add(v.id); grids.push(v);
    }
  };
  for (const a of plans) {
    if (a.s.roof) { warnings.push(`${a.c.f.name}: roof plan "${a.s.title}" kept for reference only`); continue; }
    if (!a.sid) continue;
    try {
      const { c, s } = a, k = a.dx / c.us, l = a.dy / c.us;
      const entities = s.idx.map(i => c.ents[i] as RawEntity).filter(e => e.type === 'TEXT' || !FRM.test(e.layer.toUpperCase())).map(e => a.dx || a.dy ? mv(e, k, l) : e);
      const inp: RecogInput = { entities, unitScale: c.us, storeyId: a.sid, sourceFileId: c.f.fileId, layerDiscipline: lc, layers: c.f.doc.layers, ...(opts.wallHeight && opts.wallHeight > 0 ? { options: { wallHeight: opts.wallHeight } } : {}) };
      const r1 = recognizeWallsAndOpenings(inp);
      const walls = r1.elements.filter((e): e is WallElement => e.kind === 'wall');
      const r2 = recognizeStructureAndSpaces({ ...inp, walls });
      absorb(r1); absorb(r2);
    } catch (e) { warnings.push(`${a.c.f.name}: sheet "${a.s.title || a.id}" failed: ${msg(e)}`); }
  }
  const skipped = all.filter(a => a.s.kind !== 'plan').length;
  if (skipped) warnings.push(`${skipped} non-plan sheet(s) (section/elevation/detail/site/schedule/unknown) returned for reference only`);
  const sourceFiles: SourceFile[] = cx.map(c => {
    const p = todo.find(a => a.c === c);
    return { id: c.f.fileId, name: c.f.name, discipline: c.disc, sourceUnits: c.f.doc.units, placement: { offset: { x: p ? p.dx : 0, y: p ? p.dy : 0 }, rotation: 0, scale: c.us, elevation: 0 }, visible: true };
  });
  const m0 = emptyModel({ name: files[0]?.name ?? '' });
  const model: BIMModel = { ...m0, storeys: storeys.length ? storeys : m0.storeys, elements, grids, sourceFiles, unresolved: unres };
  return { model, sheets: all.map(a => ({ id: a.id, fileId: a.c.f.fileId, kind: a.s.kind, title: a.s.title, storeyId: a.sid, bounds: a.s.box })), warnings };
}

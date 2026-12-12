import { add2, sub2, mul2, dot2, cross2, len2, dist2, norm2, angleOf, normAngle, segIntersect, closestOnSeg, bulgePolyline, orientedBBox, bounds2, boxInflate, createSpatialIndex } from './geom-core';
import { polyArea, ensureCCW, ensureCW, polygonCentroid, pointInPolygon, polygonsFromSegments, simplifyPolyline } from './geom-poly';
import { FAMILY_IDS } from './bim-contract';
import type { Vec2, Box2, RawEntity, RecogInput, RecogResult, RecogOptions, WallElement, DxfDocument, BIMElement, BaseElement, ElementKind, UnresolvedItem, GridLine, ColumnElement, BeamElement, SlabElement, StairElement, SpaceElement, FurnitureElement, Discipline, Polygon, MaterialId } from './bim-contract';

type V = Vec2; type E = RawEntity; type Ins = Extract<E, { type: 'INSERT' }>;
export type StructInput = RecogInput & { walls: WallElement[]; blocks?: DxfDocument['blocks'] };
interface Tx { p: V; h: number; s: string; e: E }
interface Ln { a: V; b: V; e: E }
interface Sh { pts: V[]; c?: V; r?: number; e: E; pri: number; area: number }
interface Op { pts: V[]; e: E }
interface Fl { ax: 0 | 1; n: number; sp: number; w0: number; w1: number; lat0: number; lat1: number; ls: Ln[] }

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const fv = (v: unknown): v is V => !!v && typeof v === 'object' && fin((v as V).x) && fin((v as V).y);
const c01 = (n: number) => Math.max(0, Math.min(1, Math.round(n * 100) / 100));
const lp = (v: V): V => ({ x: -v.y, y: v.x });
const pb = (p: V): Box2 => ({ min: p, max: p });
const toks = (s: string) => String(s ?? '').toUpperCase().replace(/W\.C\.?/g, 'WC').replace(/([A-Z])(\d)/g, '$1_$2').split(/[^A-Z0-9]+/).filter(Boolean);
const onL = (l: string, ws: readonly string[]) => toks(l).some(t => ws.includes(t));
const COLL = ['COL', 'COLS', 'COLUMN', 'COLUMNS', 'STRUCT', 'STRUCTURAL', 'PILLAR'], BEAML = ['BEAM', 'BEAMS', 'BM', 'BMS', 'GB', 'LINTEL'];
const SLABL = ['SLAB', 'SLABS', 'DECK', 'FLR'], GRIDL = ['GRID', 'GRIDS', 'GRD', 'AXIS', 'AXES'], ROOML = ['ROOM', 'ROOMS', 'SPACE', 'SPACES', 'AREA', 'AREAS', 'ZONE', 'RM'];
const STAIRL = ['STAIR', 'STAIRS', 'STAIRCASE', 'STR'], HOLEL = ['VOID', 'VOIDS', 'OPENING', 'OPNG', 'SHAFT', 'HOLE', 'DUCT', 'STAIR', 'STAIRS', 'STAIRCASE'];
const DIM = /(\d{2,4})\s*[xX×*]\s*(\d{2,4})/, DIA = /(?:Ø|⌀|DIA\.?|D=)\s*(\d{2,4})/i, THK = /(\d{2,4})\s*(?:MM)?\s*TH(?:K|ICK)?\b|\bS\d+\s+(\d{2,4})\b/i;
const AREA = /\d+(?:[.,]\d+)?\s*(?:SQ\.?\s*M|SQM|M2|M²)/gi, LBL = /^(?:[A-Z]{1,2}\d{0,2}|\d{1,3}[A-Z]?)'?$/, TAG = /^\s*([A-Z]{1,3}\d+[A-Z]?)\b/i, UPDN = /^(UP|DN|DOWN)\b/i;
const clean = (s: string) => s.replace(/%%[cC]/g, 'Ø').replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;\\]*;/g, '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
const CATS: [string, RegExp][] = [
  ['wet', /\b(WC|TOILETS?|BATH|BATHROOM|SHOWER|ENSUITE|EN-SUITE|KITCHEN|KITCHENETTE|LAUNDRY|UTILITY|WASH|SCULLERY|CLOAKS?|LAV|SANITARY|ABLUTIONS?)\b/],
  ['circulation', /\b(CORRIDOR|HALL|HALLWAY|LOBBY|PASSAGE|STAIRS?|STAIRCASE|LANDING|ENTRANCE|ENTRY|FOYER|VERANDAH?|PORCH|CIRCULATION)\b/],
  ['service', /\b(STORE|STOREROOM|STORAGE|PANTRY|PLANT|DUCT|SHAFT|GARAGE|SERVER|ELEC|ELECTRICAL|MECH|CLOSET|CUPBOARD|SERVICE|BIN|DSQ)\b/],
  ['habitable', /\b(BED|BEDROOM|MASTER|LIVING|LOUNGE|DINING|STUDY|OFFICE|FAMILY|SITTING|GUEST|ROOM|MBR|BR|PLAYROOM|TV|CLASSROOM)\b/]];
const cat = (s: string) => CATS.find(([, re]) => re.test(s.toUpperCase()))?.[0] ?? 'unclassified';
const FD: [string, string[], string[]][] = [
  ['furn.cooker', ['COOKER', 'STOVE', 'OVEN', 'HOB'], ['CKR']], ['furn.fridge', ['FRIDGE', 'REFRIG', 'FREEZER'], ['FRG', 'REF']],
  ['san.urinal', ['URINAL'], ['UR', 'URN']], ['san.wc', ['TOILET', 'WATERCLOSET'], ['WC', 'PAN', 'WCPAN']],
  ['san.shower', ['SHOWER'], ['SHWR', 'SHR', 'SH']], ['san.bath', ['BATHTUB'], ['BATH', 'TUB', 'BTH']],
  ['san.basin', ['BASIN', 'LAVATORY', 'VANITY'], ['WHB', 'HWB', 'LAV', 'WB']], ['san.sink', ['SINK'], ['KS']],
  ['furn.desk', ['DESK', 'WORKSTATION'], ['WS', 'WSTN']], ['furn.sofa', ['SOFA', 'COUCH', 'SETTEE', 'LOVESEAT'], []],
  ['furn.chair', ['CHAIR', 'STOOL'], ['CHR', 'CH']], ['furn.wardrobe', ['WARDROBE', 'CLOSET', 'CUPBOARD', 'ARMOIRE'], ['WR', 'WRD', 'WARD', 'CPBD', 'BIC']],
  ['furn.table_dining', ['TABLE', 'DINING'], ['TBL', 'TAB', 'DT']], ['furn.kitchen_counter', ['KITCHEN', 'COUNTER', 'WORKTOP'], ['KIT', 'KTC', 'CTR']]];
const DS: Record<string, [number, number, number]> = { 'furn.bed_single': [0.9, 1.9, 0.5], 'furn.bed_double': [1.5, 2, 0.5], 'furn.desk': [1.2, 0.6, 0.75], 'furn.chair': [0.5, 0.5, 0.9],
  'furn.sofa': [2, 0.9, 0.85], 'furn.table_dining': [1.6, 0.9, 0.75], 'furn.wardrobe': [1.2, 0.6, 2.1], 'furn.kitchen_counter': [2.4, 0.6, 0.9], 'furn.cooker': [0.6, 0.6, 0.9],
  'furn.fridge': [0.6, 0.65, 1.8], 'san.wc': [0.4, 0.7, 0.8], 'san.basin': [0.55, 0.45, 0.85], 'san.shower': [0.9, 0.9, 2], 'san.bath': [0.75, 1.7, 0.55], 'san.sink': [1, 0.5, 0.9], 'san.urinal': [0.4, 0.35, 0.6] };
const FAM = new Set<string>(FAMILY_IDS);

export function matchFurnitureFamily(key: string, width = 0): { familyId: string; confidence: number } | null {
  const up = String(key ?? '').toUpperCase().replace(/W\.C\.?/g, 'WC'), cmp = up.replace(/[^A-Z]/g, ''), tk = toks(up);
  let r: { familyId: string; confidence: number } | null = null;
  if (/BED/.test(cmp) && !/BEDSIDE|BEDROOM/.test(cmp)) {
    const d = /DOUBLE|DBL|QUEEN|KING/.test(cmp) || tk.includes('D') || tk.includes('DB'), s = /SINGLE|SGL|SNGL|TWIN/.test(cmp) || tk.includes('S');
    r = { familyId: d ? 'furn.bed_double' : s ? 'furn.bed_single' : width > 0 && width < 1.2 ? 'furn.bed_single' : 'furn.bed_double', confidence: d || s ? 0.85 : 0.7 };
  } else for (const [f, lw, sw] of FD) { if (lw.some(x => cmp.includes(x))) { r = { familyId: f, confidence: 0.8 }; break; } if (sw.some(x => tk.includes(x))) { r = { familyId: f, confidence: 0.65 }; break; } }
  return r && FAM.has(r.familyId) ? r : null;
}
const off = (p: V[], d: number, cl: boolean): V[] => d === 0 ? p.slice() : p.map((q, k) => {
  const n = p.length, pr = k > 0 ? p[k - 1] : cl ? p[n - 1] : null, nx = k < n - 1 ? p[k + 1] : cl ? p[0] : null;
  const a = pr ? lp(norm2(sub2(q, pr))) : null, b = nx ? lp(norm2(sub2(nx, q))) : null;
  if (!a || !b) return add2(q, mul2((a ?? b) as V, d));
  const m = add2(a, b), ml = len2(m); if (ml < 1e-9) return add2(q, mul2(a, d));
  const mm = mul2(m, 1 / ml); return add2(q, mul2(mm, d / Math.max(dot2(mm, a), 0.25)));
});
const kSeg = (a: V, b: V) => [a, b].map(v => `${Math.round(v.x * 20)},${Math.round(v.y * 20)}`).sort().join('|');
const inPts = (pts: V[], pg: Polygon) => pts.every(p => pointInPolygon(p, pg) !== 'out');
const boxIn = (a: Box2, b: Box2) => a.min.x <= b.min.x + 1e-9 && a.min.y <= b.min.y + 1e-9 && a.max.x >= b.max.x - 1e-9 && a.max.y >= b.max.y - 1e-9;

export function recognizeStructureAndSpaces(inp: StructInput): RecogResult {
  const i: Partial<StructInput> = inp && typeof inp === 'object' ? inp : {};
  const grids: GridLine[] = [], un: UnresolvedItem[] = [], stats: Record<string, number> = {};
  const cols: ColumnElement[] = [], beams: BeamElement[] = [], slabs: SlabElement[] = [], stairs: StairElement[] = [], spaces: SpaceElement[] = [], furn: FurnitureElement[] = [];
  const S = fin(i.unitScale) && i.unitScale > 0 ? i.unitScale : 1, o: Partial<RecogOptions> = i.options ?? {};
  const H = fin(o.wallHeight) && o.wallHeight > 0 ? o.wallHeight : 3, tol = fin(o.snapTol) && o.snapTol > 0 ? Math.min(o.snapTol * S, 0.2) : 0.05;
  const sid = String(i.storeyId ?? ''), fid = String(i.sourceFileId ?? ''), layers = i.layers ?? {}, cnt: Record<string, number> = {};
  const nid = (p: string) => `${fid}:${p}${(cnt[p] = (cnt[p] ?? 0) + 1)}`;
  const disc = (l: string, d: Discipline): Discipline => { try { const r = i.layerDiscipline?.(l); return r && r !== 'unknown' ? r : d; } catch { return d; } };
  const lt = (e: E) => { const t = String(e.linetype ?? '').toUpperCase(); return t && t !== 'BYLAYER' && t !== 'BYBLOCK' ? t : String(layers[e.layer]?.linetype ?? '').toUpperCase(); };
  const isCen = (e: E) => /CENT|DASHDOT|DASH_DOT|PHANTOM|CHAIN/.test(lt(e)), isDash = (e: E) => /DASH|HIDDEN|DOT|CENT|PHANTOM/.test(lt(e));
  const sc = (v: V): V => ({ x: v.x * S, y: v.y * S });
  const used = new Set<E>();
  const unres = (e: E | null, layer: string, reason: string, pts: V[], kind?: ElementKind, conf = 0.3) => un.push({ id: nid('u'), sourceFileId: fid, handle: e?.handle, layer, reason,
    bounds: pts.length ? bounds2(pts) : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } }, suggestedKind: kind, confidence: c01(conf) });
  const base = (p: string, layer: string, name: string, d: Discipline, material: MaterialId, ifcClass: string, conf: number, e: E | null, props: BaseElement['props'] = {}): Omit<BaseElement, 'kind'> =>
    ({ id: nid(p), name, discipline: disc(layer, d), storeyId: sid, layer, material, ifcClass, props, source: e?.handle ? { fileId: fid, handle: e.handle } : { fileId: fid }, confidence: c01(conf) });
  const stage = (n: string, f: () => void) => { try { f(); } catch { stats[`error_${n}`] = 1; } };

  const T: Tx[] = [], L: Ln[] = [], SH: Sh[] = [], CI: { c: V; r: number; e: E }[] = [], OP: Op[] = [], INS: Ins[] = [];
  const addSh = (raw: V[], e: E, pri: number) => {
    let p = raw.filter(fv); if (p.length > 1 && dist2(p[0], p[p.length - 1]) < 1e-9) p = p.slice(0, -1); if (p.length < 3) return;
    p = simplifyPolyline(p, 1e-4 * Math.max(1, S), true); const a = p.length >= 3 ? Math.abs(polyArea(p)) : 0; if (fin(a) && a > 1e-6) SH.push({ pts: p, e, pri, area: a });
  };
  for (const e of Array.isArray(i.entities) ? i.entities : []) {
    if (!e || typeof e !== 'object') continue;
    try {
      switch (e.type) {
        case 'TEXT': if (fv(e.position) && typeof e.content === 'string') { const s = clean(e.content); if (s) T.push({ p: sc(e.position), h: fin(e.height) ? e.height * S : 0, s, e }); } break;
        case 'LINE': if (fv(e.a) && fv(e.b)) { const a = sc(e.a), b = sc(e.b); if (dist2(a, b) > 1e-6) L.push({ a, b, e }); } break;
        case 'POLYLINE': {
          const raw = (e.points ?? []).filter(fv).map(sc); if (raw.length < 2) break;
          const closed = !!e.closed || (raw.length > 3 && dist2(raw[0], raw[raw.length - 1]) < 1e-6), p = bulgePolyline(raw, e.bulges, closed);
          if (closed) addSh(p, e, 0); else if (p.length === 2) L.push({ a: p[0], b: p[1], e }); else OP.push({ pts: p, e }); break;
        }
        case 'CIRCLE': if (fv(e.center) && fin(e.radius) && e.radius > 0) { const c = sc(e.center), r = e.radius * S; CI.push({ c, r, e }); SH.push({ pts: [], c, r, e, pri: 0, area: Math.PI * r * r }); } break;
        case 'SOLID': { const p = (e.points ?? []).filter(fv).map(sc); addSh(p.length === 4 ? [p[0], p[1], p[3], p[2]] : p, e, 1); break; }
        case 'HATCH': if (e.solid || onL(e.layer, COLL)) for (const lo of e.loops ?? []) { if (lo.external === false && e.loops.length > 1) continue; addSh(bulgePolyline((lo.points ?? []).filter(fv).map(sc), lo.bulges, true), e, 1); } break;
        case 'LEADER': OP.push({ pts: (e.points ?? []).filter(fv).map(sc), e }); break;
        case 'INSERT': INS.push(e); break;
      }
    } catch { stats.badEntities = (stats.badEntities ?? 0) + 1; }
  }
  const TI = createSpatialIndex<Tx>(2); for (const t of T) TI.insert(pb(t.p), t);
  const tNear = (p: V, r: number, f: (t: Tx) => boolean) => TI.search(boxInflate(pb(p), r)).filter(t => !used.has(t.e) && dist2(t.p, p) <= r && f(t)).sort((a, b) => dist2(a.p, p) - dist2(b.p, p) || a.s.localeCompare(b.s));
  const tIn = (pg: Polygon) => TI.search(bounds2(pg.outer)).filter(t => pointInPolygon(t.p, pg) === 'in');
  const RINGS = SH.filter(s => s.e.type === 'POLYLINE' && s.pts.length >= 3);

  const II = createSpatialIndex<V>(2);
  stage('grids', () => {
    const B = CI.filter(c => c.r >= 0.1 && c.r <= 1.2).map(c => ({ ...c, l: tNear(c.c, c.r, t => LBL.test(t.s.toUpperCase()))[0] })).filter(b => b.l);
    const BI = createSpatialIndex<typeof B[number]>(4); for (const b of B) BI.insert(boxInflate(pb(b.c), b.r), b);
    const seen = new Set<string>();
    for (const ln of L) {
      const g = onL(ln.e.layer, GRIDL); if (dist2(ln.a, ln.b) < 2 || (!g && !isCen(ln.e))) continue;
      const d = norm2(sub2(ln.b, ln.a)); let a = ln.a, b = ln.b; const labs: string[] = [], hit: typeof B = [];
      for (const end of [0, 1]) {
        const p = end ? ln.b : ln.a, out = end ? d : mul2(d, -1);
        const bb = BI.search(boxInflate(pb(p), 4)).filter(x => !hit.includes(x) && Math.abs(cross2(d, sub2(x.c, p))) < Math.max(x.r * 0.6, tol) && dot2(sub2(x.c, p), out) > -x.r * 1.05 && dot2(sub2(x.c, p), out) < x.r * 4)
          .sort((x, y) => dist2(x.c, p) - dist2(y.c, p))[0];
        if (bb) { const q = sub2(bb.c, mul2(out, bb.r)); if (end) b = q; else a = q; labs.push(bb.l.s.toUpperCase()); hit.push(bb); }
      }
      if (!hit.length && !g) continue;
      const k = kSeg(a, b); if (seen.has(k)) continue; seen.add(k); used.add(ln.e); for (const h of hit) { used.add(h.e); used.add(h.l.e); }
      const an = Math.abs(Math.atan2(d.y, d.x)) % Math.PI, ax = Math.min(an, Math.PI - an) < 0.09 ? 'y' : Math.abs(an - Math.PI / 2) < 0.09 ? 'x' : 'other';
      grids.push({ id: '', label: labs[0] ?? '', start: a, end: b, axis: ax });
    }
    const ao = { x: 0, y: 1, other: 2 };
    grids.sort((p, q) => ao[p.axis] - ao[q.axis] || p.label.localeCompare(q.label, 'en', { numeric: true }) || p.start.x - q.start.x || p.start.y - q.start.y).forEach(g => { g.id = nid('grid'); });
    for (let a = 0; a < grids.length; a++) for (let b = a + 1; b < grids.length; b++) { const r = segIntersect(grids[a].start, grids[a].end, grids[b].start, grids[b].end, tol); if (r) II.insert(pb(r.point), r.point); }
  });

  const CX = createSpatialIndex<ColumnElement>(2);
  stage('columns', () => {
    let k = 0;
    for (const s of SH.filter(x => !used.has(x.e)).sort((a, b) => a.pri - b.pri)) {
      const c = s.c ?? orientedBBox(s.pts).center, onC = onL(s.e.layer, COLL), atG = II.search(boxInflate(pb(c), 0.35)).some(p => dist2(p, c) <= 0.35);
      if (!onC && !atG) continue;
      const pts = s.c && s.r ? [sub2(s.c, { x: s.r, y: s.r }), add2(s.c, { x: s.r, y: s.r })] : s.pts;
      if (s.area < 0.01 || s.area > 1.5) { if (onC && s.area > 1.5 && s.area <= 4) unres(s.e, s.e.layer, 'column-layer outline outside 0.01–1.5 m²', pts, 'column', 0.3); continue; }
      if (CX.search(boxInflate(pb(c), 0.05)).some(x => dist2(x.position, c) < 0.05)) { used.add(s.e); continue; }
      let shape: ColumnElement['shape'] = 'rect', w = 0, d = 0, rot = 0, conf = onC ? 0.75 : 0.6, web = 0;
      if (s.c && s.r) { shape = 'circle'; w = d = 2 * s.r; conf += 0.1; }
      else {
        const ob = orientedBBox(s.pts); w = 2 * ob.halfU; d = 2 * ob.halfV; rot = normAngle(angleOf(ob.axisU));
        const fill = s.area / Math.max(w * d, 1e-12), n = s.pts.length, asp = Math.min(w, d) / Math.max(w, d, 1e-12);
        if (n >= 8 && asp > 0.9 && fill > 0.68 && fill < 0.86) { shape = 'circle'; w = d = (w + d) / 2; rot = 0; }
        else if (fill > 0.9) conf += 0.1; else if (n === 6) shape = 'L'; else if (n === 8) shape = 'T'; else conf -= 0.2;
        if (shape === 'L' || shape === 'T') { const sm = w + d, ds = sm * sm - 4 * s.area; web = ds > 0 ? (sm - Math.sqrt(ds)) / 2 : Math.min(w, d) / 3; }
      }
      let name = `C${++k}`; const tg = tNear(c, Math.max(1, 2 * Math.max(w, d)), t => (DIM.test(t.s) || DIA.test(t.s)) && !/^\s*(B|S|GB|W|D|SL)\d/i.test(t.s))[0];
      if (tg) {
        const m = DIA.exec(tg.s), m2 = DIM.exec(tg.s), tm = TAG.exec(tg.s);
        if (m && +m[1] >= 100 && +m[1] <= 2000) { shape = 'circle'; w = d = +m[1] / 1000; rot = 0; }
        else if (m2 && +m2[1] >= 100 && +m2[2] >= 100 && +m2[1] <= 2000 && +m2[2] <= 2000) { w = +m2[1] / 1000; d = +m2[2] / 1000; if (shape === 'circle') shape = 'rect'; }
        if (tm) name = tm[1].toUpperCase(); used.add(tg.e); conf += 0.1;
      }
      used.add(s.e);
      const col: ColumnElement = { ...base('col', s.e.layer, name, 'structural', 'concrete', 'IfcColumn', conf, s.e, { tag: tg?.s ?? null, atGrid: atG }), kind: 'column', position: c, shape, width: w, depth: d,
        webThickness: web, flangeThickness: web, height: H, baseOffset: 0, rotation: rot };
      cols.push(col); CX.insert(pb(c), col);
    }
  });

  stage('beams', () => {
    const BL = L.filter(l => !used.has(l.e) && onL(l.e.layer, BEAML) && dist2(l.a, l.b) > 0.3), BX = createSpatialIndex<number>(2);
    BL.forEach((l, k) => BX.insert(boxInflate(bounds2([l.a, l.b]), 1), k));
    const pair = new Set<number>(), seen = new Set<string>();
    const mk = (a: V, b: V, w: number | null, conf: number, es: E[]) => {
      const key = kSeg(a, b); if (seen.has(key)) return; seen.add(key); es.forEach(e => used.add(e));
      const dd = (t: Tx) => closestOnSeg(t.p, a, b).dist, isB = (t: Tx) => (/^\s*B/i.test(t.s) ? 1 : 0);
      const tg = TI.search(boxInflate(bounds2([a, b]), 1.2)).filter(t => !used.has(t.e) && DIM.test(t.s) && !/^\s*(C|S|W|D)\d/i.test(t.s) && dd(t) <= 1.2).sort((x, y) => isB(y) - isB(x) || dd(x) - dd(y) || x.s.localeCompare(y.s))[0];
      let W = w ?? 0.23, D = 0.45, name = `B${beams.length + 1}`; const m = tg ? DIM.exec(tg.s) : null;
      if (m && +m[1] >= 50 && +m[2] >= 50 && +m[1] <= 3000 && +m[2] <= 3000) { W = +m[1] / 1000; D = +m[2] / 1000; conf += 0.1; const tm = TAG.exec(tg?.s ?? ''); if (tm) name = tm[1].toUpperCase(); }
      beams.push({ ...base('bm', es[0].layer, name, 'structural', 'concrete', 'IfcBeam', conf, es[0], { tag: tg?.s ?? null }), kind: 'beam', start: a, end: b, profile: 'rect', width: W, depth: D,
        flangeWidth: W, flangeThickness: 0, webThickness: W, topZ: H });
    };
    BL.forEach((l, k) => {
      if (pair.has(k)) return;
      const d = norm2(sub2(l.b, l.a)), len = dist2(l.a, l.b); let best = -1, bs = Infinity;
      for (const j of BX.search(bounds2([l.a, l.b]))) {
        if (j <= k || pair.has(j)) continue; const m = BL[j];
        if (Math.abs(cross2(d, norm2(sub2(m.b, m.a)))) > 0.02) continue;
        const sp = Math.abs(cross2(d, sub2(m.a, l.a))); if (sp < 0.1 || sp > 1) continue;
        const t0 = dot2(sub2(m.a, l.a), d), t1 = dot2(sub2(m.b, l.a), d), ov = Math.min(len, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
        if (ov >= 0.5 * Math.min(len, Math.abs(t1 - t0)) && sp < bs) { bs = sp; best = j; }
      }
      if (best >= 0) {
        pair.add(k); pair.add(best); const m = BL[best], t0 = dot2(sub2(m.a, l.a), d), t1 = dot2(sub2(m.b, l.a), d);
        const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(len, Math.max(t0, t1)), n = lp(d), sg = Math.sign(dot2(sub2(m.a, l.a), n)) || 1, of = mul2(n, sg * bs / 2);
        mk(add2(add2(l.a, mul2(d, lo)), of), add2(add2(l.a, mul2(d, hi)), of), bs, isDash(l.e) ? 0.8 : 0.7, [l.e, m.e]);
      } else mk(l.a, l.b, null, isCen(l.e) || !isDash(l.e) ? 0.7 : 0.5, [l.e]);
    });
    const ct = Math.max(tol, 0.05), atC = (p: V) => CX.search(boxInflate(pb(p), ct)).some(c => dist2(c.position, p) <= ct);
    for (const l of L) if (!used.has(l.e) && dist2(l.a, l.b) > 0.5 && atC(l.a) && atC(l.b)) mk(l.a, l.b, null, 0.65, [l.e]);
  });

  const thk = (s: string) => { const m = THK.exec(s), v = m ? +(m[1] ?? m[2]) / 1000 : NaN; return fin(v) && v >= 0.05 && v <= 1.5 ? v : null; };
  const mkSlab = (outer: V[], holes: V[][], th: number | null, layer: string, e: E | null, conf: number): SlabElement => {
    const ob = orientedBBox(outer);
    return { ...base('slab', layer, `Slab ${slabs.length + 1}`, 'structural', 'concrete', 'IfcSlab', conf + (th ? 0.05 : 0), e, { thicknessFromText: th !== null }), kind: 'slab',
      boundary: ensureCCW(outer), holes: holes.map(h => ensureCW(h)), thickness: th ?? 0.15, topZ: 0, spanDirection: normAngle(angleOf(ob.axisU) + (ob.halfU > ob.halfV ? Math.PI / 2 : 0)), slabType: 'floor' };
  };
  stage('slabs', () => {
    const sr = RINGS.filter(s => !used.has(s.e) && onL(s.e.layer, SLABL) && s.area > 1.5).sort((a, b) => b.area - a.area);
    const hc = RINGS.filter(s => onL(s.e.layer, HOLEL) || onL(s.e.layer, SLABL)), owned = new Set<Sh>();
    for (const s of sr) {
      if (owned.has(s)) continue;
      const pg: Polygon = { outer: s.pts, holes: [] }, bb = bounds2(s.pts);
      const hs = hc.filter(h => h !== s && !owned.has(h) && h.area < s.area && boxIn(bb, bounds2(h.pts)) && inPts(h.pts, pg));
      const dir = hs.filter(h => !hs.some(q => q !== h && q.area > h.area && inPts(h.pts, { outer: q.pts, holes: [] })));
      hs.forEach(h => { owned.add(h); if (onL(h.e.layer, SLABL)) used.add(h.e); }); used.add(s.e);
      const t = tIn({ outer: s.pts, holes: dir.map(h => h.pts) }).find(x => !used.has(x.e) && thk(x.s) !== null); if (t) used.add(t.e);
      slabs.push(mkSlab(s.pts, dir.map(h => h.pts), t ? thk(t.s) : null, s.e.layer, s.e, 0.85));
    }
  });

  stage('stairs', () => {
    const LX = createSpatialIndex<Ln>(2); for (const l of L) if (!used.has(l.e)) LX.insert(bounds2([l.a, l.b]), l);
    const OX = createSpatialIndex<Op>(2); for (const op of OP) if (op.pts.length >= 2) OX.insert(bounds2(op.pts), op);
    for (const s of RINGS) {
      if (used.has(s.e) || s.pts.length !== 4 || s.area < 0.8 || s.area > 60) continue;
      const ob = orientedBBox(s.pts); if (s.area / (4 * ob.halfU * ob.halfV) < 0.95) continue;
      const pg: Polygon = { outer: s.pts, holes: [] }, U = norm2(ob.axisU), W = lp(U), c = ob.center, bb = bounds2(s.pts);
      const loc = (p: V) => ({ u: dot2(sub2(p, c), U), v: dot2(sub2(p, c), W) });
      const inL = LX.search(bb).filter(l => !used.has(l.e) && inPts([l.a, l.b], pg)), fl: Fl[] = [];
      for (const ax of [0, 1] as const) {
        const A = ax ? W : U, g = inL.filter(l => Math.abs(cross2(norm2(sub2(l.b, l.a)), A)) < 0.05).map(l => {
          const p = loc(l.a), q = loc(l.b); return { l, w: ax ? (p.u + q.u) / 2 : (p.v + q.v) / 2, lat0: ax ? Math.min(p.v, q.v) : Math.min(p.u, q.u), lat1: ax ? Math.max(p.v, q.v) : Math.max(p.u, q.u) };
        }).sort((a, b) => a.lat0 + a.lat1 - b.lat0 - b.lat1 || a.w - b.w);
        const cls: typeof g[] = [];
        for (const x of g) { const last = cls[cls.length - 1], lx = last?.[last.length - 1]; if (last && lx && Math.abs(x.lat0 + x.lat1 - lx.lat0 - lx.lat1) / 2 < 0.15) last.push(x); else cls.push([x]); }
        for (const cg of cls) {
          const ws = [...new Set(cg.map(x => Math.round(x.w * 1000) / 1000))].sort((a, b) => a - b); let bi = 0, bn = 0, cur = 0;
          for (let k = 1; k < ws.length; k++) {
            const dd = ws[k] - ws[k - 1]; if (dd < 0.15 || dd > 0.45) { cur = k; continue; }
            if (k - cur >= 2 && Math.abs(dd - (ws[cur + 1] - ws[cur])) > 0.02) cur = k - 1;
            if (k - cur + 1 > bn) { bn = k - cur + 1; bi = cur; }
          }
          if (bn < 3) continue;
          const w0 = ws[bi], w1 = ws[bi + bn - 1], ls = cg.filter(x => x.w >= w0 - 1e-3 && x.w <= w1 + 1e-3);
          fl.push({ ax, n: bn, sp: (w1 - w0) / (bn - 1), w0, w1, lat0: Math.min(...ls.map(x => x.lat0)), lat1: Math.max(...ls.map(x => x.lat1)), ls: ls.map(x => x.l) });
        }
      }
      if (!fl.length) { if (onL(s.e.layer, STAIRL)) unres(s.e, s.e.layer, 'stair outline without equally spaced treads', s.pts, 'stair', 0.4); continue; }
      const fs = fl.sort((a, b) => b.n - a.n || a.ax - b.ax).slice(0, 2);
      const wv = (f: Fl) => (f.ax ? U : W), lv = (f: Fl) => (f.ax ? W : U), hw = (f: Fl) => (f.ax ? ob.halfU : ob.halfV), lm = (f: Fl) => (f.lat0 + f.lat1) / 2;
      const cen = (f: Fl) => add2(c, add2(mul2(wv(f), (f.w0 + f.w1) / 2), mul2(lv(f), lm(f))));
      const arrow = OX.search(bb).find(op => !used.has(op.e) && inPts(op.pts, pg)), ud = tIn(pg).find(t => !used.has(t.e) && UPDN.test(t.s)), hint = arrow ? arrow.pts[0] : ud?.p;
      let f1 = fs[0], f2: Fl | undefined = fs[1];
      if (f2 && hint) { if (dist2(hint, cen(f2)) < dist2(hint, cen(f1))) [f1, f2] = [f2, f1]; } else if (f2 && f2.ax === f1.ax && lm(f2) < lm(f1)) [f1, f2] = [f2, f1];
      let sg = 1; const W1 = wv(f1);
      if (arrow) sg = Math.sign(dot2(sub2(arrow.pts[1], arrow.pts[0]), W1)) || 1;
      else if (ud) { const side = Math.sign(dot2(sub2(ud.p, cen(f1)), W1)) || -1; sg = /^UP/i.test(ud.s) ? -side : side; }
      else if (f2 && f2.ax !== f1.ax) sg = Math.sign(dot2(sub2(cen(f2), cen(f1)), W1)) || 1;
      const geo = (f: Fl, g: number) => { const a = g > 0 ? f.w0 : -f.w1, b = g > 0 ? f.w1 : -f.w0, near = (x: number) => (Math.abs(x - f.sp) < 0.35 * f.sp ? 1 : 0); return { a, b, gs: near(a + hw(f)), ge: near(hw(f) - b) }; };
      const g1 = geo(f1, sg), dir = mul2(W1, sg); let shape: StairElement['shape'] = 'straight', turn: StairElement['turn'] = 'left', risers: number, split: number, land = 0;
      if (!f2) { risers = f1.n - 1 + g1.gs + g1.ge + 1; split = risers; }
      else {
        const sg2 = f2.ax === f1.ax ? -sg : Math.sign(dot2(sub2(cen(f2), cen(f1)), wv(f2))) || 1, g2 = geo(f2, sg2);
        const t1 = f1.n - 1 + g1.gs, t2 = f2.n - 1 + g2.ge; risers = t1 + t2 + 2; split = t1 + 1;
        shape = f2.ax === f1.ax ? 'U' : 'L'; land = shape === 'U' ? Math.max(0, hw(f1) - g1.b) : f1.lat1 - f1.lat0;
        turn = cross2(dir, sub2(cen(f2), cen(f1))) > 0 ? 'left' : 'right'; f2.ls.forEach(l => used.add(l.e));
      }
      risers = Math.max(2, risers); f1.ls.forEach(l => used.add(l.e)); if (arrow) used.add(arrow.e); if (ud) used.add(ud.e);
      const origin = add2(c, add2(mul2(dir, g1.a - (g1.gs ? f1.sp : 0)), mul2(lv(f1), lm(f1))));
      const conf = 0.6 + (arrow || ud ? 0.15 : 0) + (onL(s.e.layer, STAIRL) ? 0.1 : 0), fam = `stair.${shape}`;
      stairs.push({ ...base('st', s.e.layer, `Stair ${stairs.length + 1}`, 'architectural', 'concrete', 'IfcStair', conf, s.e, { familyId: fam, flights: f2 ? 2 : 1 }), kind: 'stair', origin,
        direction: normAngle(angleOf(dir)), width: f1.lat1 - f1.lat0, shape, turn, risers, flightSplit: split, riserHeight: H / risers, treadDepth: f1.sp, landingDepth: land, waist: 0.15, handrail: true, baseZ: 0 });
    }
  });

  stage('spaces', () => {
    const segs: [V, V][] = [], ends: { p: V; o: V; l: V; r: V }[] = [];
    for (const w of Array.isArray(i.walls) ? i.walls : []) {
      if (!w || !Array.isArray(w.path)) continue;
      const t = fin(w.thickness) && w.thickness > 0 ? w.thickness : 0.2; let p = w.path.filter(fv).filter((q, k, a) => k === 0 || dist2(q, a[k - 1]) > 1e-9);
      const cl = !!w.closed && p.length > 2; if (p.length < 2) continue; p = bulgePolyline(p, w.bulges, cl);
      const [dl, dr] = w.justification === 'left' ? [0, -t] : w.justification === 'right' ? [t, 0] : [t / 2, -t / 2], A = off(p, dl, cl), B = off(p, dr, cl), n = p.length;
      for (let k = 0; k < (cl ? n : n - 1); k++) { const k2 = (k + 1) % n; segs.push([A[k], A[k2]], [B[k], B[k2]]); }
      if (!cl) { segs.push([A[0], B[0]], [A[n - 1], B[n - 1]]); ends.push({ p: p[0], o: norm2(sub2(p[0], p[1])), l: A[0], r: B[0] }, { p: p[n - 1], o: norm2(sub2(p[n - 1], p[n - 2])), l: A[n - 1], r: B[n - 1] }); }
    }
    const EX = createSpatialIndex<number>(3), br = new Set<string>(); ends.forEach((e, k) => EX.insert(pb(e.p), k));
    ends.forEach((e, k) => {
      let bj = -1, bd = Infinity;
      for (const j of EX.search(boxInflate(pb(e.p), 2.6))) { const f = ends[j], dd = dist2(e.p, f.p); if (j === k || dd < 0.3 || dd > 2.6 || dd >= bd) continue; if (dot2(norm2(sub2(f.p, e.p)), e.o) > 0.995 && dot2(f.o, e.o) < -0.995) { bd = dd; bj = j; } }
      const key = `${Math.min(k, bj)},${Math.max(k, bj)}`; if (bj < 0 || br.has(key)) return; br.add(key); const f = ends[bj];
      const [fa, fb] = dist2(e.l, f.l) < dist2(e.l, f.r) ? [f.l, f.r] : [f.r, f.l]; segs.push([e.l, fa], [e.r, fb]);
    });
    stats.openingChords = br.size;
    type C = { pg: Polygon; ex: boolean; e: E | null; area: number; c: V };
    const cands: C[] = [];
    for (const s of RINGS) if (!used.has(s.e) && onL(s.e.layer, ROOML) && s.area >= 0.5) { const pg = { outer: ensureCCW(s.pts), holes: [] }; cands.push({ pg, ex: true, e: s.e, area: s.area, c: polygonCentroid(pg) }); }
    const wd: C[] = [];
    for (const q of segs.length ? polygonsFromSegments(segs, Math.max(tol / 10, 1e-4)) : []) {
      if (!q?.outer || q.outer.length < 3) continue;
      const pg = { outer: ensureCCW(q.outer), holes: (q.holes ?? []).map(h => ensureCW(h)) }, area = Math.abs(polyArea(pg.outer)) - pg.holes.reduce((a, h) => a + Math.abs(polyArea(h)), 0);
      const ob = orientedBBox(pg.outer); if (!(area >= 1) || Math.min(ob.halfU, ob.halfV) * 2 < 0.6) continue; wd.push({ pg, ex: false, e: null, area, c: polygonCentroid(pg) });
    }
    const AI = createSpatialIndex<C>(4), acc: C[] = [];
    for (const cd of [...cands, ...wd.sort((a, b) => a.area - b.area)]) {
      const bb = bounds2(cd.pg.outer);
      if (!cd.ex && AI.search(bb).some(h => (h.ex ? pointInPolygon(cd.c, h.pg) === 'in' : pointInPolygon(h.c, cd.pg) === 'in'))) continue;
      acc.push(cd); AI.insert(bb, cd);
    }
    acc.sort((a, b) => Math.round(b.c.y) - Math.round(a.c.y) || a.c.x - b.c.x || a.c.y - b.c.y);
    acc.forEach((cd, k) => {
      const inside = tIn(cd.pg), lab = (t: Tx) => t.s.replace(AREA, '').replace(/\s+/g, ' ').trim();
      const ts = inside.filter(t => !used.has(t.e) && /[A-Z]{2,}/i.test(lab(t)) && !DIM.test(t.s) && thk(t.s) === null && !UPDN.test(t.s) && !/^[A-Z]{1,3}\d+[A-Z]?$/i.test(t.s));
      const best = ts.sort((a, b) => (cat(lab(b)) !== 'unclassified' ? 10 : 0) + b.h - (cat(lab(a)) !== 'unclassified' ? 10 : 0) - a.h || a.s.localeCompare(b.s))[0];
      const label = best ? lab(best).toUpperCase() : '', num = `R${String(k + 1).padStart(2, '0')}`; if (best) used.add(best.e);
      const st = inside.map(t => /(\d+(?:[.,]\d+)?)\s*(?:SQ\.?\s*M|SQM|M2|M²)/i.exec(t.s)).find(Boolean), layer = cd.e?.layer ?? 'SPACES';
      spaces.push({ ...base('sp', layer, label || num, 'architectural', 'generic', 'IfcSpace', (cd.ex ? 0.9 : 0.75) - (label ? 0 : 0.15), cd.e, { from: cd.ex ? 'polyline' : 'walls', statedArea: st ? +st[1].replace(',', '.') : null }),
        kind: 'space', boundary: cd.pg.outer, holes: cd.pg.holes, number: num, label, area: Math.round(cd.area * 1e4) / 1e4, category: cat(label) });
    });
  });

  stage('roomSlabs', () => {
    for (const sp of spaces) {
      const pg = { outer: sp.boundary, holes: sp.holes }, t = tIn(pg).find(x => !used.has(x.e) && thk(x.s) !== null); if (!t) continue;
      const c = polygonCentroid(pg); if (slabs.some(s => pointInPolygon(c, { outer: s.boundary, holes: [] }) === 'in')) continue;
      used.add(t.e); slabs.push(mkSlab(sp.boundary, sp.holes, thk(t.s), sp.layer, null, 0.65));
    }
  });

  stage('furniture', () => {
    for (const e of INS) {
      if (used.has(e) || !fv(e.position)) continue;
      const nm = String(e.blockName ?? ''), key = [nm, ...Object.values(e.attributes ?? {})].join(' ');
      if (/^\*|DOOR|WINDOW|GRID|BUBBLE|TITLE|NORTH|LEVEL|SECTION|ARROW|^TAG|^DR\d|^WD?\d/i.test(nm)) { stats.skippedInserts = (stats.skippedInserts ?? 0) + 1; continue; }
      const sx = fin(e.scale?.x) && e.scale.x !== 0 ? e.scale.x : 1, sy = fin(e.scale?.y) && e.scale.y !== 0 ? e.scale.y : 1, rot = fin(e.rotation) ? e.rotation : 0, pos = sc(e.position);
      const blk = i.blocks?.[nm], bp: V[] = [];
      for (const be of blk?.entities ?? []) {
        if (be.type === 'LINE') bp.push(be.a, be.b); else if (be.type === 'POLYLINE') bp.push(...be.points);
        else if ((be.type === 'CIRCLE' || be.type === 'ARC') && fv(be.center) && fin(be.radius)) bp.push(sub2(be.center, { x: be.radius, y: be.radius }), add2(be.center, { x: be.radius, y: be.radius }));
      }
      const pf = bp.filter(fv), bx = pf.length ? bounds2(pf) : null, bw = bx ? (bx.max.x - bx.min.x) * S * Math.abs(sx) : 0, bh = bx ? (bx.max.y - bx.min.y) * S * Math.abs(sy) : 0, hasB = bw > 0.05 && bh > 0.05;
      const m = matchFurnitureFamily(key, hasB ? Math.min(bw, bh) : 0);
      if (!m) { unres(e, e.layer, `unmatched block "${nm}"`, hasB ? [sub2(pos, { x: bw / 2, y: bh / 2 }), add2(pos, { x: bw / 2, y: bh / 2 })] : [pos], 'furniture', 0.2); continue; }
      const df = DS[m.familyId] ?? [1, 1, 1]; let p = pos;
      if (hasB && bx && blk) { const lc = { x: ((bx.min.x + bx.max.x) / 2 - (blk.base?.x ?? 0)) * S * sx, y: ((bx.min.y + bx.max.y) / 2 - (blk.base?.y ?? 0)) * S * sy }; p = add2(pos, { x: lc.x * Math.cos(rot) - lc.y * Math.sin(rot), y: lc.x * Math.sin(rot) + lc.y * Math.cos(rot) }); }
      used.add(e); const san = m.familyId.startsWith('san.');
      furn.push({ ...base('fu', e.layer, nm, san ? 'plumbing' : 'architectural', 'generic', san ? 'IfcSanitaryTerminal' : 'IfcFurniture', m.confidence + (hasB ? 0.1 : 0), e, { block: nm }), kind: 'furniture',
        position: p, z: 0, rotation: normAngle(rot), mirrored: sx * sy < 0, familyId: m.familyId, width: hasB ? bw : df[0], depth: hasB ? bh : df[1], height: df[2] });
    }
  });

  const elements: BIMElement[] = [...cols, ...beams, ...slabs, ...stairs, ...spaces, ...furn];
  Object.assign(stats, { columns: cols.length, beams: beams.length, slabs: slabs.length, stairs: stairs.length, spaces: spaces.length, furniture: furn.length, grids: grids.length, unresolved: un.length, elements: elements.length });
  return { elements, unresolved: un, grids, stats };
}

import { FAMILY_IDS } from './bim-contract';
import type { FamilyId } from './bim-contract';
import { FAMILY_DEFS, familyDef } from './symbols-2d';
import type { SymbolCategory } from './symbols-2d';

export interface FamilyCatalogEntry { familyId: FamilyId; category: SymbolCategory; name: string; defaultWidth: number; defaultDepth: number; has3D: boolean }
export function getFamilyCatalog(): FamilyCatalogEntry[] {
  return FAMILY_IDS.map((f) => { const d = FAMILY_DEFS[f]; return { familyId: f, category: d.category, name: d.name, defaultWidth: d.w, defaultDepth: d.d, has3D: d.has3D }; });
}
const RAW: Record<string, string> = {
  'door.single': 'DOOR|DOORS|DR|FLUSH DOOR|FLUSH|SINGLE DOOR|PANEL DOOR|HINGED DOOR|~LEAF',
  'door.double': 'DOUBLE DOOR|DBL DOOR|DOUBLE LEAF|PAIR DOOR|~DD',
  'door.sliding': 'SLIDING DOOR|SLIDE DOOR|SLD DOOR|POCKET DOOR|~SD',
  'door.folding': 'FOLDING DOOR|BIFOLD|BI FOLD|FOLD DOOR|ACCORDION',
  'door.revolving': 'REVOLVING DOOR|REVOLVING',
  'door.opening': 'DOOR OPENING|ARCHWAY|ARCH|~OPENING|~OPNG',
  'window.casement': 'WINDOW|WINDOWS|WDW|WIN|WNDW|CASEMENT|CASEMENT WINDOW|~GLAZING',
  'window.fixed': 'FIXED WINDOW|FIXED GLAZING|FIXED LIGHT|FIXED PANE|~FIXED',
  'window.sliding': 'SLIDING WINDOW|SLIDING WDW|SLIDE WINDOW|SLD WDW',
  'window.awning': 'AWNING|AWNING WINDOW|TOP HUNG|TOP HUNG WINDOW',
  'window.double_hung': 'DOUBLE HUNG|SASH|SASH WINDOW',
  'window.opening': 'WINDOW OPENING|WDW OPENING',
  'stair.straight': 'STAIR|STAIRS|STAIRCASE|STAIRWAY|STR|STRAIGHT STAIR|FLIGHT',
  'stair.L': 'L STAIR|L SHAPED STAIR|QUARTER TURN|QUARTER LANDING',
  'stair.U': 'U STAIR|DOGLEG|DOGLEG STAIR|DOG LEG|HALF TURN|HALF LANDING|SWITCHBACK',
  'furn.bed_single': 'SINGLE BED|BED SGL|~BED',
  'furn.bed_double': 'DOUBLE BED|QUEEN|KING|QUEEN BED|KING BED|~BED|~BEDS',
  'furn.desk': 'DESK|WORKSTATION|STUDY TABLE|OFFICE TABLE|WRITING TABLE',
  'furn.chair': 'CHAIR|SEAT|ARMCHAIR|STOOL',
  'furn.sofa': 'SOFA|COUCH|SETTEE|LOUNGE|SOFA SET',
  'furn.table_dining': 'DINING TABLE|DINING|TABLE|DINNER TABLE',
  'furn.wardrobe': 'WARDROBE|WR|CLOSET|CUPBOARD|BIC|BUILT IN CUPBOARD|BUILT IN WARDROBE',
  'furn.kitchen_counter': 'KITCHEN COUNTER|WORKTOP|COUNTER|COUNTERTOP|KITCHEN UNIT|~KITCHEN|~KIT',
  'furn.cooker': 'COOKER|STOVE|HOB|OVEN|COOKER HOB|GAS COOKER',
  'furn.fridge': 'FRIDGE|REFRIGERATOR|REF|FREEZER',
  'san.wc': 'WC|TOILET|WATER CLOSET|WC PAN|CLOSET PAN|SQUAT PAN|~PAN',
  'san.basin': 'WHB|HWB|BASIN|WASH BASIN|WASH HAND BASIN|LAV|LAVATORY|VANITY',
  'san.shower': 'SHW|SHR|SHOWER|SHOWER TRAY|SH TRAY',
  'san.bath': 'BATH|BATHTUB|BATH TUB|TUB|~BT',
  'san.sink': 'SINK|KITCHEN SINK|KS|SINK UNIT|BTS|DOUBLE BOWL',
  'san.urinal': 'URINAL|UR|URINALS',
  'san.tap': 'TAP|BIB TAP|BIBCOCK|FAUCET|PILLAR TAP|~MIXER',
  'san.floor_drain': 'FD|FLOOR DRAIN|FLOOR GULLY|GULLY|FLOOR TRAP|FT',
  'elec.socket': 'SOCKET|13A|13AMP|SKT|SSO|SO|POWER POINT|PP|SOCKET OUTLET|OUTLET|~POWER',
  'elec.socket_double': 'DOUBLE SOCKET|TWIN SOCKET|DSO|DSSO|2G SOCKET|13A TWIN|SOCKET 2G',
  'elec.switch': 'SWITCH|~SW|1G SWITCH|1 WAY|1G|LIGHT SWITCH',
  'elec.switch_2gang': '2G|2 GANG|2GANG|2G SWITCH|2 GANG SWITCH|2W',
  'elec.light_ceiling': 'LIGHT|~LP|LIGHT POINT|CEILING LIGHT|LAMP|LUMINAIRE|PENDANT|DOWNLIGHT|LIGHTING',
  'elec.light_wall': 'WALL LIGHT|WALL LAMP|BRACKET LIGHT|~WL|BULKHEAD|SCONCE',
  'elec.db_board': 'DB|DISTRIBUTION BOARD|CONSUMER UNIT|CU|PANEL BOARD|PANELBOARD|MCB BOARD',
  'elec.fan': 'FAN|CEILING FAN',
  'elec.junction_box': 'JB|JUNCTION BOX|JUNCTION|J BOX',
  'elec.data_point': 'DATA|DATA POINT|RJ45|~DP|TEL|TELEPHONE|LAN|NETWORK POINT',
  'hvac.diffuser': 'DIFFUSER|GRILLE|SUPPLY DIFFUSER|CEILING DIFFUSER|~DUCT|~SAD|~RAG',
  'hvac.split_ac': 'SPLIT AC|AC|AIRCON|AIR CON|AIR CONDITIONER|SPLIT UNIT|FCU|INDOOR UNIT',
  'hvac.extract_fan': 'EXTRACT FAN|EXHAUST FAN|EF|XF|EXT FAN|EXTRACTOR',
  'fire.sprinkler': 'SPRINKLER|SPK|SPR|SPRINKLER HEAD',
  'fire.extinguisher': 'FIRE EXTINGUISHER|EXTINGUISHER|FE|~EXT|FEX|CO2 EXTINGUISHER',
  'fire.smoke_detector': 'SMOKE DETECTOR|SMOKE|~SD|DETECTOR|HEAT DETECTOR|SMOKE ALARM',
};
const RULES: [string, { words: string[]; amb: boolean }[]][] = Object.entries(RAW).map(([f, s]) => [f, s.split('|').map((x) => ({ amb: x.startsWith('~'), words: x.replace(/^~/, '').split(' ') }))]);
const CODES: [RegExp, string, number][] = [
  [/^D\d{1,3}[A-Z]?$/, 'door.single', 0.75], [/^DD\d{1,3}$/, 'door.double', 0.75], [/^DR\d*$/, 'door.single', 0.85], [/^W\d{1,3}[A-Z]?$/, 'window.casement', 0.75],
  [/^WC\d*$/, 'san.wc', 0.85], [/^DB\d*$/, 'elec.db_board', 0.85], [/^LP\d*$/, 'elec.light_ceiling', 0.75], [/^SKT\d*$/, 'elec.socket', 0.8],
  [/^FD\d*$/, 'san.floor_drain', 0.75], [/^WHB\d*$/, 'san.basin', 0.85], [/^SW\d$/, 'elec.switch', 0.65],
];
const HINT = new Set(['TYPE', 'NAME', 'FAMILY', 'DESC', 'DESCRIPTION', 'TAG', 'SYMBOL', 'ITEM']);
function norm(s: string): string {
  const last = s.split(/[$|]/).filter((x) => x.length > 0).pop() ?? '';
  return last.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase().replace(/\bA\s*\/\s*C\b/g, 'AC').replace(/[^A-Z0-9]+/g, ' ').trim().replace(/\b([A-Z]{1,3}) (\d{1,2})\b/g, '$1$2');
}
const put = (m: Map<string, number>, f: string, s: number): void => { m.set(f, Math.max(m.get(f) ?? 0, s)); };
function score(s: string, mult: number): Map<string, number> {
  const m = new Map<string, number>(), t = norm(s);
  if (!t) return m;
  const toks = t.split(' '), set = new Set(toks);
  for (const [f, ps] of RULES) for (const r of ps) if (r.words.every((x) => set.has(x))) put(m, f, (r.amb ? 0.7 : 0.88) + 0.03 * Math.min(3, r.words.length - 1));
  for (const tk of toks) for (const [re, f, c] of CODES) if (re.test(tk)) put(m, f, c);
  for (const [f, x] of m) m.set(f, x * mult);
  return m;
}
function fit(f: string, bb?: { w: number; h: number }): number {
  const d = familyDef(f);
  if (!d || !bb) return 1;
  const w = Math.abs(bb.w), h = Math.abs(bb.h);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return 1;
  let mx = Math.max(w, h), mn = Math.min(w, h);
  if (mx <= 1e-9) return 1;
  if (mx > 30) { mx *= 0.001; mn *= 0.001; }
  const dM = Math.max(d.w, d.d), dm = Math.min(d.w, d.d), loose = d.category === 'door' || d.category === 'window' || d.category === 'stair';
  let pen = (loose ? 0.15 : 0.2) * Math.abs(Math.log(mx / dM));
  if (!loose && mn > 1e-9 && dm > 1e-9) pen += 0.2 * Math.abs(Math.log(mn / dm));
  return Math.max(0.4, Math.min(1, 1 - pen));
}
export function matchBlockToFamily(blockName: string, attrs?: Record<string, string>, bbox?: { w: number; h: number }): { familyId: FamilyId; confidence: number } | null {
  const a = score(typeof blockName === 'string' ? blockName : '', 1), b = new Map<string, number>();
  if (attrs) for (const [key, val] of Object.entries(attrs)) if (typeof val === 'string' && HINT.has(key.toUpperCase().replace(/[^A-Z]/g, ''))) for (const [f, s] of score(val, 0.95)) put(b, f, s);
  const cands = [...new Set([...a.keys(), ...b.keys()])].map((f) => {
    const x = a.get(f) ?? 0, y = b.get(f) ?? 0;
    return { f, s: Math.min(1, (Math.max(x, y) + (x > 0 && y > 0 ? 0.08 : 0)) * fit(f, bbox)) };
  }).sort((p, q) => q.s - p.s || (p.f < q.f ? -1 : p.f > q.f ? 1 : 0));
  const best = cands[0];
  return best && best.s >= 0.35 ? { familyId: best.f, confidence: Math.round(best.s * 1000) / 1000 } : null;
}
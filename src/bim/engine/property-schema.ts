import type { BIMElement, BIMModel, BIMStoreAPI, ElementKind, Id, PropValue } from './bim-contract';
import { FAMILY_IDS } from './bim-contract';
import { Commands } from './bim-store';

export type FieldType = 'number' | 'text' | 'select' | 'bool' | 'material' | 'color' | 'readonly';
export type FieldUnit = 'm' | 'mm' | 'deg' | 'm2' | 'm3';
export type DisplayUnits = 'mm' | 'cm' | 'm' | 'ft-in';
export type FieldValue = string | number | boolean | null;
export type FieldError = { error: string };
export type SetResult = Partial<BIMElement> | FieldError;
export interface PropertyField {
  key: string; label: string; group: string; type: FieldType; unit?: FieldUnit; min?: number; max?: number; step?: number;
  options?: string[]; optional?: boolean; get(el: BIMElement): FieldValue; set(el: BIMElement, v: unknown): SetResult;
}
type R = Record<string, unknown>;
const o = (x: unknown): R => (x !== null && typeof x === 'object' ? (x as R) : {});
const P = (x: R): Partial<BIMElement> => x as Partial<BIMElement>;
const E = (error: string): FieldError => ({ error });
export const isErr = (r: SetResult): r is FieldError => typeof o(r).error === 'string';
const toNum = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const clampNum = (label: string, v: unknown, min: number, max: number, int: boolean): number | FieldError => {
  const n = toNum(v);
  if (!Number.isFinite(n)) return E(`${label} must be a number`);
  return Math.min(max, Math.max(min, int ? Math.round(n) : n));
};
const fld = (key: string, label: string, group: string, type: FieldType, get: PropertyField['get'], set: PropertyField['set'], x: Partial<PropertyField> = {}): PropertyField =>
  ({ key, label, group, type, get, set, ...x });
const num = (key: string, label: string, group: string, unit: FieldUnit | undefined, min: number, max: number, step = 0.01, int = false) =>
  fld(key, label, group, 'number', el => { const v = o(el)[key]; return typeof v === 'number' ? v : null; },
    (_e, v) => { const n = clampNum(label, v, min, max, int); return typeof n === 'number' ? P({ [key]: n }) : n; }, { unit, min, max, step });
const DEG = 180 / Math.PI;
const ang = (key: string, label: string, group: string) =>
  fld(key, label, group, 'number', el => { const v = o(el)[key]; return typeof v === 'number' ? v * DEG : null; },
    (_e, v) => { const n = clampNum(label, v, -360, 360, false); return typeof n === 'number' ? P({ [key]: n / DEG }) : n; }, { unit: 'deg', min: -360, max: 360, step: 1 });
const vec = (key: string, ax: 'x' | 'y' | 'z', label: string, group = 'Position') =>
  fld(`${key}.${ax}`, label, group, 'number', el => { const v = o(o(el)[key])[ax]; return typeof v === 'number' ? v : null; },
    (el, v) => { const n = clampNum(label, v, -1e6, 1e6, false); return typeof n === 'number' ? P({ [key]: { ...o(o(el)[key]), [ax]: n } }) : n; },
    { unit: 'm', min: -1e6, max: 1e6 });
const sel = (key: string, label: string, group: string, options: readonly string[], conv: (s: string) => unknown = s => s) =>
  fld(key, label, group, 'select', el => { const v = o(el)[key]; return v === undefined || v === null ? null : String(v); },
    (_e, v) => (options.includes(String(v)) ? P({ [key]: conv(String(v)) }) : E(`${label} must be one of: ${options.join(', ')}`)), { options: [...options] });
const txt = (key: string, label: string, group: string, required = false, nullable = false) =>
  fld(key, label, group, 'text', el => { const v = o(el)[key]; return v === null || v === undefined ? '' : String(v); },
    (_e, v) => {
      const s = String(v ?? '').trim();
      if (required && !s) return E(`${label} is required`);
      return s.length > 256 ? E(`${label} must be at most 256 characters`) : P({ [key]: nullable && !s ? null : s });
    });
const bool = (key: string, label: string, group: string) =>
  fld(key, label, group, 'bool', el => o(el)[key] === true,
    (_e, v) => (typeof v === 'boolean' ? P({ [key]: v }) : v === 'true' || v === 'false' ? P({ [key]: v === 'true' }) : E(`${label} must be true or false`)));
const ro = (key: string, label: string, group: string, get: PropertyField['get'], unit?: FieldUnit) => fld(key, label, group, 'readonly', get, () => E(`${label} is read-only`), { unit });
const MAT_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const ID = 'Identity', DIM = 'Dimensions', OFF = 'Offsets', TY = 'Type', POS = 'Position', MAT = 'Material', FIN = 'Finishes';
const finMat = (side: 'left' | 'right') => fld(`fin.${side}`, `Finish ${side}`, FIN, 'material',
  el => (el.kind === 'wall' ? el.finishes.find(f => f.side === side)?.material ?? '' : null),
  (el, v) => {
    if (el.kind !== 'wall') return E('Finishes apply to walls');
    const s = String(v ?? '');
    if (s && !MAT_RE.test(s)) return E('Material id is invalid');
    const old = el.finishes.find(f => f.side === side), rest = el.finishes.filter(f => f.side !== side);
    return P({ finishes: s ? [...rest, { side, material: s, thickness: old?.thickness ?? 0.015 }] : rest });
  }, { optional: true });
const finT = (side: 'left' | 'right') => fld(`finT.${side}`, `Finish ${side} thickness`, FIN, 'number',
  el => (el.kind === 'wall' ? el.finishes.find(f => f.side === side)?.thickness ?? null : null),
  (el, v) => {
    if (el.kind !== 'wall') return E('Finishes apply to walls');
    if (!el.finishes.some(f => f.side === side)) return E(`Set a ${side} finish material first`);
    const n = clampNum('Finish thickness', v, 0.001, 0.2, false);
    return typeof n === 'number' ? P({ finishes: el.finishes.map(f => (f.side === side ? { ...f, thickness: n } : f)) }) : n;
  }, { unit: 'mm', min: 0.001, max: 0.2, step: 0.001 });
const sec = (dim: 'diameter' | 'width' | 'height') => fld(`section.${dim}`, dim === 'diameter' ? 'Diameter' : `Section ${dim}`, DIM, 'number',
  el => { if (el.kind !== 'mep_segment') return null; const v = o(el.section)[dim]; return typeof v === 'number' ? v : null; },
  (el, v) => {
    if (el.kind !== 'mep_segment') return E('Section applies to MEP segments');
    if (!(dim in el.section)) return E(`${dim} does not apply to a ${el.section.shape} section`);
    const n = clampNum('Section size', v, 0.005, 5, false);
    return typeof n === 'number' ? P({ section: { ...el.section, [dim]: n } }) : n;
  }, { unit: 'mm', min: 0.005, max: 5, step: 0.005 });
const secShape = () => fld('section.shape', 'Section shape', DIM, 'select', el => (el.kind === 'mep_segment' ? el.section.shape : null),
  (el, v) => {
    if (el.kind !== 'mep_segment') return E('Section applies to MEP segments');
    const s = String(v), c = el.section, d = c.shape === 'round' ? c.diameter : Math.max(c.width, c.height);
    if (s === c.shape) return P({});
    return s === 'round' ? P({ section: { shape: 'round', diameter: d } }) : s === 'rect' ? P({ section: { shape: 'rect', width: d, height: d } }) : E('Section shape must be round or rect');
  }, { options: ['round', 'rect'] });
const fam = (...pre: string[]) => FAMILY_IDS.filter(f => pre.some(p => f.startsWith(p)));
const DISC = ['architectural', 'structural', 'electrical', 'plumbing', 'hvac', 'fire', 'site', 'unknown'] as const;
const SYS = ['conduit', 'cable_tray', 'cold_water', 'hot_water', 'drainage', 'storm', 'vent', 'duct_supply', 'duct_return', 'duct_exhaust', 'fire_sprinkler', 'gas'] as const;
export const ELEMENT_KINDS: readonly ElementKind[] = ['wall', 'column', 'beam', 'slab', 'roof', 'door', 'window', 'stair', 'furniture', 'space', 'mep_segment', 'mep_fixture', 'proxy'];
export const IFC_CLASSES: Record<ElementKind, readonly string[]> = {
  wall: ['IfcWall', 'IfcWallStandardCase'], column: ['IfcColumn'], beam: ['IfcBeam'], slab: ['IfcSlab'], roof: ['IfcRoof'], door: ['IfcDoor'], window: ['IfcWindow'],
  stair: ['IfcStair', 'IfcStairFlight'], furniture: ['IfcFurniture'], space: ['IfcSpace'], mep_segment: ['IfcPipeSegment', 'IfcDuctSegment', 'IfcCableCarrierSegment'],
  mep_fixture: ['IfcFlowTerminal', 'IfcLightFixture', 'IfcSanitaryTerminal', 'IfcElectricDistributionBoard'],
  proxy: ['IfcBuildingElementProxy'],
};
const opening = (): PropertyField[] => [
  num('width', 'Width', DIM, 'm', 0.2, 10), num('height', 'Height', DIM, 'm', 0.2, 10), num('sillHeight', 'Sill height', OFF, 'm', 0, 20),
  num('distance', 'Distance along wall', OFF, 'm', 0, 1e5), num('frameWidth', 'Frame width', DIM, 'mm', 0.005, 0.5, 0.005), num('frameDepth', 'Frame depth', DIM, 'mm', 0.005, 1, 0.005),
  sel('hinge', 'Hinge', TY, ['left', 'right']), sel('swingSide', 'Swing side', TY, ['1', '-1'], Number),
  vec('position', 'x', 'X'), vec('position', 'y', 'Y'), ang('rotation', 'Rotation', POS),
  ro('hostWallId', 'Host wall', ID, el => (el.kind === 'door' || el.kind === 'window' ? el.hostWallId : null)),
];
const KF: Record<ElementKind, () => PropertyField[]> = {
  wall: () => [num('thickness', 'Thickness', DIM, 'm', 0.01, 3), num('height', 'Height', DIM, 'm', 0.1, 100), num('baseOffset', 'Base offset', OFF, 'm', -100, 100),
    sel('justification', 'Justification', TY, ['center', 'left', 'right']), sel('function', 'Function', TY, ['load_bearing', 'partition', 'external', 'retaining', 'parapet']),
    ro('closed', 'Closed path', TY, el => el.kind === 'wall' && el.closed), finMat('left'), finT('left'), finMat('right'), finT('right')],
  column: () => [sel('shape', 'Shape', TY, ['rect', 'circle', 'L', 'T']), num('width', 'Width', DIM, 'm', 0.05, 5), num('depth', 'Depth', DIM, 'm', 0.05, 5),
    num('webThickness', 'Web thickness', DIM, 'mm', 0.005, 2, 0.005), num('flangeThickness', 'Flange thickness', DIM, 'mm', 0.005, 2, 0.005),
    num('height', 'Height', DIM, 'm', 0.1, 100), num('baseOffset', 'Base offset', OFF, 'm', -100, 100), vec('position', 'x', 'X'), vec('position', 'y', 'Y'), ang('rotation', 'Rotation', POS)],
  beam: () => [sel('profile', 'Profile', TY, ['rect', 'T', 'I']), num('width', 'Width', DIM, 'm', 0.05, 3), num('depth', 'Depth', DIM, 'm', 0.05, 5),
    num('flangeWidth', 'Flange width', DIM, 'm', 0, 5), num('flangeThickness', 'Flange thickness', DIM, 'mm', 0, 2, 0.005), num('webThickness', 'Web thickness', DIM, 'mm', 0, 2, 0.005),
    num('topZ', 'Top level', OFF, 'm', -100, 500), vec('start', 'x', 'Start X'), vec('start', 'y', 'Start Y'), vec('end', 'x', 'End X'), vec('end', 'y', 'End Y')],
  slab: () => [sel('slabType', 'Slab type', TY, ['floor', 'roof', 'foundation', 'landing']), num('thickness', 'Thickness', DIM, 'm', 0.02, 3),
    num('topZ', 'Top level', OFF, 'm', -100, 500), ang('spanDirection', 'Span direction', TY)],
  roof: () => [sel('roofType', 'Roof type', TY, ['flat', 'mono', 'gable', 'hip']), num('pitchDeg', 'Pitch', DIM, 'deg', 0, 80, 1), ang('ridgeAngle', 'Ridge angle', TY),
    num('overhang', 'Overhang', DIM, 'm', 0, 5), num('thickness', 'Thickness', DIM, 'm', 0.001, 2), num('baseZ', 'Base level', OFF, 'm', -100, 500)],
  door: () => [...opening(), sel('operation', 'Operation', TY, ['single', 'double', 'sliding', 'folding', 'revolving', 'opening']), sel('familyId', 'Family', TY, fam('door.'))],
  window: () => [...opening(), sel('operation', 'Operation', TY, ['fixed', 'casement', 'sliding', 'awning', 'double_hung', 'opening']),
    num('panes', 'Panes', TY, undefined, 1, 24, 1, true), sel('familyId', 'Family', TY, fam('window.'))],
  stair: () => [sel('shape', 'Shape', TY, ['straight', 'L', 'U']), sel('turn', 'Turn', TY, ['left', 'right']), num('width', 'Width', DIM, 'm', 0.6, 10),
    num('risers', 'Risers', DIM, undefined, 2, 200, 1, true), num('flightSplit', 'Risers in first flight', DIM, undefined, 1, 199, 1, true),
    num('riserHeight', 'Riser height', DIM, 'mm', 0.05, 0.25, 0.005), num('treadDepth', 'Going', DIM, 'mm', 0.15, 0.6, 0.005), num('landingDepth', 'Landing depth', DIM, 'm', 0, 10),
    num('waist', 'Waist', DIM, 'mm', 0.05, 1, 0.005), bool('handrail', 'Handrail', TY), num('baseZ', 'Base level', OFF, 'm', -100, 500),
    vec('origin', 'x', 'Origin X'), vec('origin', 'y', 'Origin Y'), ang('direction', 'Direction', POS)],
  furniture: () => [sel('familyId', 'Family', TY, fam('furn.', 'san.', 'elec.', 'hvac.', 'fire.')), num('width', 'Width', DIM, 'm', 0.01, 20), num('depth', 'Depth', DIM, 'm', 0.01, 20),
    num('height', 'Height', DIM, 'm', 0.01, 20), num('z', 'Elevation', OFF, 'm', -100, 500), vec('position', 'x', 'X'), vec('position', 'y', 'Y'), ang('rotation', 'Rotation', POS), bool('mirrored', 'Mirrored', TY)],
  space: () => [txt('number', 'Number', ID), txt('label', 'Label', ID), txt('category', 'Category', TY), ro('area', 'Area (stored)', DIM, el => (el.kind === 'space' ? el.area : null), 'm2')],
  mep_segment: () => [sel('system', 'System', TY, SYS), secShape(), sec('diameter'), sec('width'), sec('height'), txt('circuitId', 'Circuit', TY, false, true)],
  mep_fixture: () => [txt('fixtureType', 'Fixture type', TY, true), sel('familyId', 'Family', TY, fam('san.', 'elec.', 'hvac.', 'fire.')), vec('position', 'x', 'X'), vec('position', 'y', 'Y'),
    vec('position', 'z', 'Elevation', OFF), ang('rotation', 'Rotation', POS), ro('systems', 'Systems', TY, el => (el.kind === 'mep_fixture' ? el.systems.join(', ') : null)), txt('circuitId', 'Circuit', TY, false, true)],
  proxy: () => [ro('assemblyId', 'Assembly', ID, el => (el.kind === 'proxy' ? el.assemblyId : null)), num('baseZ', 'Base level', OFF, 'm', -100, 500), num('height', 'Height', DIM, 'm', 0.01, 200)],
};
function common(kind: ElementKind | null): PropertyField[] {
  const f = [ro('id', 'Id', ID, el => el.id), txt('name', 'Name', ID, true), sel('discipline', 'Discipline', ID, DISC), txt('layer', 'Layer', ID, true),
    fld('storeyId', 'Storey', ID, 'select', el => el.storeyId, (_e, v) => { const s = String(v ?? '').trim(); return s ? P({ storeyId: s }) : E('Storey is required'); }),
    fld('material', 'Material', MAT, 'material', el => el.material, (_e, v) => (MAT_RE.test(String(v)) ? P({ material: String(v) }) : E('Material id is invalid'))),
    fld('props.color', 'Display colour', MAT, 'color', el => (typeof el.props.color === 'string' ? el.props.color : ''), (el, v) => {
      const s = String(v ?? ''), props = { ...el.props };
      if (!s) { delete props.color; return P({ props }); }
      return /^#[0-9a-fA-F]{6}$/.test(s) ? P({ props: { ...props, color: s.toLowerCase() } }) : E('Colour must be #RRGGBB');
    }, { optional: true }),
    bool('locked', 'Locked', ID), bool('hidden', 'Hidden', ID), ro('confidence', 'Confidence', ID, el => el.confidence)];
  if (kind) f.splice(4, 0, sel('ifcClass', 'IFC class', ID, IFC_CLASSES[kind]));
  return f;
}
export function getSchema(kind: ElementKind): PropertyField[] {
  const k: (() => PropertyField[]) | undefined = KF[kind];
  return k ? [...common(kind), ...k()] : common(null);
}
export function commonFields(els: BIMElement[]): PropertyField[] {
  if (!els.length) return [];
  const k = els[0].kind;
  return els.every(e => e.kind === k) ? getSchema(k) : common(null);
}
const same = (a: FieldValue, b: FieldValue) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 : a === b);
export function fieldState(f: PropertyField, els: BIMElement[]): { mixed: boolean; value: FieldValue } {
  const vs = els.map(e => f.get(e)), v0 = vs[0] ?? null, mixed = vs.some(v => !same(v, v0));
  return { mixed, value: mixed ? null : v0 };
}
export function setCustomProp(el: BIMElement, key: string, value: PropValue | undefined): SetResult {
  const k = key.trim();
  if (!/^[\w .-]{1,64}$/.test(k)) return E('Property name must be 1-64 letters, digits, spaces, _ . -');
  if (typeof value === 'number' && !Number.isFinite(value)) return E('Property value must be finite');
  const props = { ...el.props };
  if (value === undefined) delete props[k]; else props[k] = value;
  return P({ props });
}
export const parsePropValue = (s: string): PropValue => {
  const t = s.trim();
  if (!t) return null;
  if (t === 'true' || t === 'false') return t === 'true';
  return /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) && Number.isFinite(Number(t)) ? Number(t) : s;
};
export function moveToStorey(el: BIMElement, to: Id, model: BIMModel, keepAbsolute: boolean): SetResult {
  const a = model.storeys.find(s => s.id === el.storeyId), b = model.storeys.find(s => s.id === to);
  if (!b) return E('Unknown storey');
  const p: R = { storeyId: to };
  if (keepAbsolute && a) {
    const d = a.elevation - b.elevation;
    switch (el.kind) {
      case 'wall': case 'column': p.baseOffset = el.baseOffset + d; break;
      case 'beam': case 'slab': p.topZ = el.topZ + d; break;
      case 'roof': case 'stair': p.baseZ = el.baseZ + d; break;
      case 'furniture': p.z = el.z + d; break;
      case 'door': case 'window': p.sillHeight = Math.max(0, el.sillHeight + d); break;
      case 'mep_segment': p.path = el.path.map(q => ({ ...q, z: q.z + d })); break;
      case 'mep_fixture': p.position = { ...el.position, z: el.position.z + d }; break;
      case 'proxy': p.baseZ = el.baseZ + d; break;
      case 'space': break;
    }
  }
  return P(p);
}
const IN = 0.0254, FT = 0.3048;
const isLen = (u: FieldUnit | undefined) => u === 'm' || u === 'mm';
const K = (u: FieldUnit | undefined, du: DisplayUnits): number => isLen(u) ? (du === 'mm' || (du === 'm' && u === 'mm') ? 1000 : du === 'cm' ? 100 : 1)
  : du === 'ft-in' && u === 'm2' ? 1 / (FT * FT) : du === 'ft-in' && u === 'm3' ? 1 / FT ** 3 : 1;
const trim = (n: number, d = 6) => String(Number(n.toFixed(d)) || 0);
const fmtFtIn = (m: number) => {
  const ti = Math.abs(m) / IN;
  let ft = Math.floor(ti / 12), inch = Math.round((ti - ft * 12) * 1e4) / 1e4;
  if (inch >= 12) { ft += 1; inch -= 12; }
  return `${m < 0 && ti * 1e4 >= 0.5 ? '-' : ''}${ft}'-${trim(inch, 4)}"`;
};
const FTIN = /^(-)?\s*(?:(\d+(?:\.\d+)?)\s*(?:'|ft))?\s*-?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in))?$/;
const parseFtIn = (t: string): number | null => {
  if (!/['"]|ft|in/.test(t)) { const n = Number(t); return Number.isFinite(n) ? n * FT : null; }
  const m = FTIN.exec(t);
  if (!m || (m[2] === undefined && m[3] === undefined)) return null;
  const v = (Number(m[2] ?? 0) * 12 + Number(m[3] ?? 0)) * IN;
  return m[1] ? -v : v;
};
export function unitLabel(u: FieldUnit | undefined, du: DisplayUnits): string {
  if (isLen(u)) return du === 'ft-in' ? '' : du === 'm' && u === 'mm' ? 'mm' : du;
  return u === 'm2' ? (du === 'ft-in' ? 'ft²' : 'm²') : u === 'm3' ? (du === 'ft-in' ? 'ft³' : 'm³') : u === 'deg' ? '°' : '';
}
export function toDisplay(v: number, u: FieldUnit | undefined, du: DisplayUnits): string {
  if (!Number.isFinite(v)) return '';
  return isLen(u) && du === 'ft-in' ? fmtFtIn(v) : trim(v * K(u, du));
}
export function fromDisplay(s: string, u: FieldUnit | undefined, du: DisplayUnits): number | null {
  const t = s.trim();
  if (!t) return null;
  if (isLen(u) && du === 'ft-in') return parseFtIn(t);
  const n = Number(t);
  return Number.isFinite(n) ? n / K(u, du) : null;
}
export interface EditSession { preview(make: (el: BIMElement) => SetResult, allowLocked?: boolean): string[]; commit(): void; cancel(): void; readonly pending: boolean }
export function createEditSession(store: BIMStoreAPI, ids: Id[], label = 'Edit properties'): EditSession {
  let ver = -1;
  const ours = () => ver >= 0 && store.getVersion() === ver;
  return {
    preview(make, allowLocked = false) {
      if (ours()) store.undo();
      ver = -1;
      const errors: string[] = [], patches: { id: Id; patch: Partial<BIMElement> }[] = [];
      for (const id of ids) {
        const el = store.getElement(id);
        if (!el) continue;
        if (el.locked && !allowLocked) { errors.push(`${el.name || el.id} is locked`); continue; }
        const r = make(el);
        if (isErr(r)) errors.push(r.error); else if (Object.keys(r).length) patches.push({ id, patch: r });
      }
      if (patches.length) { store.transaction(label, tx => tx.execute(Commands.updateElements(patches))); ver = store.getVersion(); }
      return [...new Set(errors)];
    },
    commit() { ver = -1; },
    cancel() { if (ours()) store.undo(); ver = -1; },
    get pending() { return ours(); },
  };
}

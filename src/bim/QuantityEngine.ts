import type {
  BIMElement,
  BIMModel,
  BeamElement,
  ColumnElement,
  DoorElement,
  FurnitureElement,
  Id,
  MepSegmentElement,
  RoofElement,
  SlabElement,
  SpaceElement,
  StairElement,
  WallElement,
  WindowElement,
} from './engine/bim-contract';
import { dist2, dist3, polylineLength } from './engine/geom-core';
import { polyArea } from './engine/geom-poly';
import { toCents, fromCents } from '../components/BIM/Dashboard/boqMath';
import type { Boq, BoqItem, BoqSection } from '../components/BIM/Dashboard/boqTypes';
import { PRELIMS_KEY } from '../components/BIM/Dashboard/boqTypes';
import rateTableJson from '../Backend/bim/boq/data/rate_table.json';

export type CSMMBill = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'J' | 'K' | 'L' | 'M' | 'N' | 'P';
export type MeasureUnit = 'm' | 'm2' | 'm3' | 'nr' | 'kg' | 't';

export interface QuantityRule {
  id: string;
  match(el: BIMElement, model: BIMModel): boolean;
  bill: CSMMBill;
  item: string;
  measure: MeasureUnit;
  compute(el: BIMElement, model: BIMModel): number;
  describe(el: BIMElement, model: BIMModel): string;
  rateKey: string;
}

export interface QuantityLine {
  ref: string;
  ruleId: string;
  bill: CSMMBill;
  rateKey: string;
  description: string;
  unit: string;
  quantity: number;
  rateKES: number;
  amountKES: number;
  storeyId: Id;
  storeyName: string;
  sourceElementIds: Id[];
}

export interface QuantityReport {
  lines: QuantityLine[];
  boq: Boq;
  unquantified: Id[];
  elementBills: Record<Id, CSMMBill>;
}

const SECTION_TITLES: Record<CSMMBill, string> = {
  A: 'Preliminaries',
  B: 'Demolitions',
  C: 'Excavation & Earthworks',
  D: 'Concrete Work',
  E: 'Masonry & Walling',
  F: 'Underpinning',
  G: 'Rubble Walling',
  H: 'Asphalt & Paving',
  J: 'Woodwork & Joinery',
  K: 'Structural Steelwork',
  L: 'Metalwork & Glazing',
  M: 'Plumbing & Drainage',
  N: 'Electrical Installations',
  P: 'Finishes & Painting',
};

interface RateEntry {
  section: string;
  description: string;
  unit: string;
  rate: number;
}

const RATES = rateTableJson.rates as Record<string, RateEntry>;
const PRELIMS_PCT = rateTableJson.meta.preliminaries_pct ?? 8.0;

const pos = (n: number | undefined, d = 0): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : d;

function wallLength(w: WallElement): number {
  return w.path.length >= 2 ? polylineLength(w.path, w.closed) : 0;
}

function hostedOpeningArea(wallId: Id, model: BIMModel): number {
  let sum = 0;
  for (const el of model.elements) {
    if ((el.kind === 'door' || el.kind === 'window') && el.hostWallId === wallId) {
      sum += pos(el.width) * pos(el.height);
    }
  }
  return sum;
}

function wallBlockRateKey(w: WallElement): string {
  const mm = pos(w.thickness, 0.15) * 1000;
  if (mm <= 125) return 'blockwork_100';
  if (mm <= 175) return 'blockwork_150';
  return 'blockwork_200';
}

function polyNetArea(outer: { x: number; y: number }[], holes: { x: number; y: number }[][] = []): number {
  if (outer.length < 3) return 0;
  const base = Math.abs(polyArea(outer));
  const h = holes.reduce((acc, ring) => acc + (ring.length >= 3 ? Math.abs(polyArea(ring)) : 0), 0);
  return Math.max(0, base - h);
}

function colAreaPerim(c: ColumnElement): { area: number; perim: number } {
  if (c.shape === 'circle') {
    const r = pos(c.radius, pos(c.width, 0.3) / 2);
    return { area: Math.PI * r * r, perim: 2 * Math.PI * r };
  }
  if (c.shape === 'polygon' && c.polygon && c.polygon.length >= 3) {
    let perim = 0;
    for (let i = 0; i < c.polygon.length; i++) {
      perim += dist2(c.polygon[i]!, c.polygon[(i + 1) % c.polygon.length]!);
    }
    return { area: Math.abs(polyArea(c.polygon)), perim };
  }
  const w = pos(c.width, 0.3);
  const d = pos(c.depth, 0.3);
  return { area: w * d, perim: 2 * (w + d) };
}

function designSteelKg(el: BIMElement, defaultVol: number, densityKgPerM3: number): number {
  const design = el.props?.design as Record<string, unknown> | undefined;
  if (design && typeof design.steelKg === 'number' && Number.isFinite(design.steelKg)) {
    return Math.max(0, design.steelKg);
  }
  if (typeof el.props?.bbsKg === 'number' && Number.isFinite(el.props.bbsKg)) {
    return Math.max(0, el.props.bbsKg);
  }
  return Math.max(0, defaultVol * densityKgPerM3);
}

const isConcreteWall = (el: BIMElement): el is WallElement =>
  el.kind === 'wall' && (el.material === 'concrete' || el.function === 'retaining');

const isMasonryWall = (el: BIMElement): el is WallElement =>
  el.kind === 'wall' && !isConcreteWall(el);

export const DEFAULT_QUANTITY_RULES: QuantityRule[] = [
  // Masonry Walls (Bill E)
  {
    id: 'wall.masonry.area',
    match: isMasonryWall,
    bill: 'E',
    item: 'Masonry walling (net of openings)',
    measure: 'm2',
    compute: (el, model) => {
      const w = el as WallElement;
      return Math.max(0, wallLength(w) * pos(w.height, 3) - hostedOpeningArea(w.id, model));
    },
    describe: (el) => RATES[wallBlockRateKey(el as WallElement)]?.description ?? 'Block walling',
    rateKey: 'blockwork_150',
  },
  {
    id: 'wall.masonry.plaster',
    match: isMasonryWall,
    bill: 'P',
    item: 'Wall plaster & paint',
    measure: 'm2',
    compute: (el, model) => {
      const w = el as WallElement;
      const net = Math.max(0, wallLength(w) * pos(w.height, 3) - hostedOpeningArea(w.id, model));
      const sides = w.finishes.length > 0 ? w.finishes.length : 2;
      return net * sides;
    },
    describe: () => RATES.plaster_and_paint?.description ?? 'Plaster and paint',
    rateKey: 'plaster_and_paint',
  },

  // Concrete / Retaining Walls (Bill D)
  {
    id: 'wall.concrete.vol',
    match: isConcreteWall,
    bill: 'D',
    item: 'Reinforced concrete wall',
    measure: 'm3',
    compute: (el, model) => {
      const w = el as WallElement;
      const net = Math.max(0, wallLength(w) * pos(w.height, 3) - hostedOpeningArea(w.id, model));
      return net * pos(w.thickness, 0.2);
    },
    describe: () => RATES.concrete_grade25?.description ?? 'Concrete grade 25',
    rateKey: 'concrete_grade25',
  },
  {
    id: 'wall.concrete.formwork',
    match: isConcreteWall,
    bill: 'D',
    item: 'Formwork to concrete wall sides',
    measure: 'm2',
    compute: (el, model) => {
      const w = el as WallElement;
      return Math.max(0, wallLength(w) * pos(w.height, 3) - hostedOpeningArea(w.id, model)) * 2;
    },
    describe: () => RATES.formwork_sides?.description ?? 'Formwork to sides',
    rateKey: 'formwork_sides',
  },

  // Slabs (Bill D & P)
  {
    id: 'slab.concrete',
    match: (el) => el.kind === 'slab',
    bill: 'D',
    item: 'Reinforced concrete slab',
    measure: 'm3',
    compute: (el) => {
      const s = el as SlabElement;
      return polyNetArea(s.boundary, s.holes) * pos(s.thickness, 0.15);
    },
    describe: () => RATES.concrete_grade25?.description ?? 'Concrete grade 25',
    rateKey: 'concrete_grade25',
  },
  {
    id: 'slab.formwork',
    match: (el) => el.kind === 'slab' && (el as SlabElement).slabType !== 'foundation',
    bill: 'D',
    item: 'Formwork to slab soffits',
    measure: 'm2',
    compute: (el) => {
      const s = el as SlabElement;
      return polyNetArea(s.boundary, s.holes);
    },
    describe: () => RATES.formwork_soffit?.description ?? 'Formwork to soffits',
    rateKey: 'formwork_soffit',
  },
  {
    id: 'slab.rebar',
    match: (el) => el.kind === 'slab',
    bill: 'D',
    item: 'Slab reinforcement',
    measure: 'kg',
    compute: (el) => {
      const s = el as SlabElement;
      const vol = polyNetArea(s.boundary, s.holes) * pos(s.thickness, 0.15);
      return designSteelKg(s, vol, 100);
    },
    describe: () => RATES.reinforcement_y12?.description ?? 'Steel bar reinforcement Y12',
    rateKey: 'reinforcement_y12',
  },
  {
    id: 'slab.screed',
    match: (el) => el.kind === 'slab',
    bill: 'P',
    item: 'Floor screed',
    measure: 'm2',
    compute: (el) => {
      const s = el as SlabElement;
      return polyNetArea(s.boundary, s.holes);
    },
    describe: () => RATES.floor_screed_25?.description ?? 'Cement sand screed 25mm',
    rateKey: 'floor_screed_25',
  },

  // Columns (Bill D)
  {
    id: 'column.concrete',
    match: (el) => el.kind === 'column',
    bill: 'D',
    item: 'Reinforced concrete columns',
    measure: 'm3',
    compute: (el) => {
      const c = el as ColumnElement;
      return colAreaPerim(c).area * pos(c.height, 3);
    },
    describe: () => RATES.concrete_grade25?.description ?? 'Concrete grade 25',
    rateKey: 'concrete_grade25',
  },
  {
    id: 'column.formwork',
    match: (el) => el.kind === 'column',
    bill: 'D',
    item: 'Formwork to columns',
    measure: 'm2',
    compute: (el) => {
      const c = el as ColumnElement;
      return colAreaPerim(c).perim * pos(c.height, 3);
    },
    describe: () => RATES.formwork_columns?.description ?? 'Formwork to columns',
    rateKey: 'formwork_columns',
  },
  {
    id: 'column.rebar',
    match: (el) => el.kind === 'column',
    bill: 'D',
    item: 'Column reinforcement',
    measure: 'kg',
    compute: (el) => {
      const c = el as ColumnElement;
      const vol = colAreaPerim(c).area * pos(c.height, 3);
      return designSteelKg(c, vol, 180);
    },
    describe: () => RATES.reinforcement_y16?.description ?? 'Steel bar reinforcement Y16',
    rateKey: 'reinforcement_y16',
  },

  // Beams (Bill D)
  {
    id: 'beam.concrete',
    match: (el) => el.kind === 'beam',
    bill: 'D',
    item: 'Reinforced concrete beams',
    measure: 'm3',
    compute: (el) => {
      const b = el as BeamElement;
      return dist2(b.start, b.end) * pos(b.width, 0.2) * pos(b.depth, 0.4);
    },
    describe: () => RATES.concrete_grade25?.description ?? 'Concrete grade 25',
    rateKey: 'concrete_grade25',
  },
  {
    id: 'beam.formwork',
    match: (el) => el.kind === 'beam',
    bill: 'D',
    item: 'Formwork to beams',
    measure: 'm2',
    compute: (el) => {
      const b = el as BeamElement;
      return dist2(b.start, b.end) * (pos(b.width, 0.2) + 2 * pos(b.depth, 0.4));
    },
    describe: () => RATES.formwork_sides?.description ?? 'Formwork to sides of beams',
    rateKey: 'formwork_sides',
  },
  {
    id: 'beam.rebar',
    match: (el) => el.kind === 'beam',
    bill: 'D',
    item: 'Beam reinforcement',
    measure: 'kg',
    compute: (el) => {
      const b = el as BeamElement;
      const vol = dist2(b.start, b.end) * pos(b.width, 0.2) * pos(b.depth, 0.4);
      return designSteelKg(b, vol, 150);
    },
    describe: () => RATES.reinforcement_y16?.description ?? 'Steel bar reinforcement Y16',
    rateKey: 'reinforcement_y16',
  },

  // Roofs (Bill J)
  {
    id: 'roof.structure',
    match: (el) => el.kind === 'roof',
    bill: 'J',
    item: 'Roof timber structure',
    measure: 'm2',
    compute: (el) => {
      const r = el as RoofElement;
      const plan = polyNetArea(r.boundary, r.holes ?? []);
      const rad = (Math.min(75, Math.max(0, r.pitchDeg || 0)) * Math.PI) / 180;
      return plan / Math.max(0.2, Math.cos(rad));
    },
    describe: () => RATES.roof_timber_truss?.description ?? 'Treated cypress roof structure',
    rateKey: 'roof_timber_truss',
  },

  // Doors (Bill J) & Windows (Bill L)
  {
    id: 'door.count',
    match: (el) => el.kind === 'door',
    bill: 'J',
    item: 'Doors',
    measure: 'nr',
    compute: () => 1,
    describe: () => RATES.door_internal_flush?.description ?? 'Flush door complete with frame',
    rateKey: 'door_internal_flush',
  },
  {
    id: 'window.area',
    match: (el) => el.kind === 'window',
    bill: 'L',
    item: 'Glazed windows',
    measure: 'm2',
    compute: (el) => {
      const w = el as WindowElement;
      return pos(w.width, 1.2) * pos(w.height, 1.2);
    },
    describe: () => RATES.window_aluminium?.description ?? 'Aluminium framed window',
    rateKey: 'window_aluminium',
  },

  // Stairs (Bill D)
  {
    id: 'stair.concrete',
    match: (el) => el.kind === 'stair',
    bill: 'D',
    item: 'Reinforced concrete stairs',
    measure: 'm3',
    compute: (el) => {
      const st = el as StairElement;
      const w = pos(st.width, 1.0);
      const r = pos(st.risers, 16);
      const td = pos(st.treadDepth, 0.25);
      const rh = pos(st.riserHeight, 0.175);
      const waist = pos(st.waist, 0.15);
      const runLen = r * td;
      const slopeLen = Math.hypot(runLen, r * rh);
      return w * (slopeLen * waist + 0.5 * r * td * rh);
    },
    describe: () => RATES.concrete_grade25?.description ?? 'Concrete grade 25 in stairs',
    rateKey: 'concrete_grade25',
  },

  // Spaces (Bill P)
  {
    id: 'space.floor_tiles',
    match: (el) => el.kind === 'space',
    bill: 'P',
    item: 'Space floor finish',
    measure: 'm2',
    compute: (el) => {
      const sp = el as SpaceElement;
      return sp.area > 0 ? sp.area : polyNetArea(sp.boundary, sp.holes);
    },
    describe: () => RATES.floor_tiles_ceramic?.description ?? 'Ceramic floor tiles',
    rateKey: 'floor_tiles_ceramic',
  },

  // MEP Segments (Bill M / N)
  {
    id: 'mep.segment.pipe',
    match: (el) => el.kind === 'mep_segment' && ['cold_water', 'hot_water', 'drainage', 'storm', 'vent'].includes((el as MepSegmentElement).system),
    bill: 'M',
    item: 'Plumbing & drainage pipework',
    measure: 'm',
    compute: (el) => {
      const seg = el as MepSegmentElement;
      let len = 0;
      for (let i = 1; i < seg.path.length; i++) len += dist3(seg.path[i - 1]!, seg.path[i]!);
      return len;
    },
    describe: (el) => {
      const seg = el as MepSegmentElement;
      return seg.system === 'drainage' ? RATES.pipe_upvc_110?.description ?? '110mm UPVC soil pipe' : RATES.pipe_ppr_20?.description ?? '20mm PPR water pipe';
    },
    rateKey: 'pipe_upvc_110',
  },
  {
    id: 'mep.fixture.sanitary',
    match: (el) => el.kind === 'mep_fixture' && (el as FurnitureElement).familyId.startsWith('san.'),
    bill: 'M',
    item: 'Sanitary fixtures',
    measure: 'nr',
    compute: () => 1,
    describe: () => RATES.wc_suite?.description ?? 'Sanitary fixture',
    rateKey: 'wc_suite',
  },
  {
    id: 'mep.fixture.electrical',
    match: (el) => el.kind === 'mep_fixture' && (el as FurnitureElement).familyId.startsWith('elec.'),
    bill: 'N',
    item: 'Electrical points',
    measure: 'nr',
    compute: () => 1,
    describe: (el) => {
      const f = el as FurnitureElement;
      if (f.familyId === 'elec.db_board') return RATES.elec_db_8way?.description ?? 'Distribution board';
      if (f.familyId.includes('light')) return RATES.elec_light_point?.description ?? 'Lighting point';
      if (f.familyId.includes('switch')) return RATES.elec_switch_1g?.description ?? 'Switch point';
      return RATES.elec_socket_13a?.description ?? 'Socket outlet';
    },
    rateKey: 'elec_socket_13a',
  },
];

function resolveRateKey(rule: QuantityRule, el: BIMElement): string {
  if (rule.id === 'wall.masonry.area') return wallBlockRateKey(el as WallElement);
  if (rule.id === 'mep.segment.pipe') {
    const seg = el as MepSegmentElement;
    if (seg.system === 'drainage' || seg.system === 'storm') return 'pipe_upvc_110';
    return (seg.diameter ?? 0.02) >= 0.025 ? 'pipe_ppr_25' : 'pipe_ppr_20';
  }
  if (rule.id === 'mep.fixture.electrical') {
    const f = el as FurnitureElement;
    if (f.familyId === 'elec.db_board') return 'elec_db_8way';
    if (f.familyId.includes('light')) return 'elec_light_point';
    if (f.familyId.includes('switch')) return 'elec_switch_1g';
    return 'elec_socket_13a';
  }
  if (rule.id === 'mep.fixture.sanitary') {
    const f = el as FurnitureElement;
    if (f.familyId === 'san.basin') return 'wash_hand_basin';
    if (f.familyId === 'san.sink') return 'kitchen_sink';
    return 'wc_suite';
  }
  return rule.rateKey;
}

export function computeQuantities(
  model: BIMModel,
  extraRules: QuantityRule[] = [],
): QuantityReport {
  const rules = [...DEFAULT_QUANTITY_RULES, ...extraRules];
  const storeyNames = new Map(model.storeys.map((s) => [s.id, s.name]));
  const unquantified: Id[] = [];
  const elementBills: Record<Id, CSMMBill> = {};

  // Group by (ruleId, rateKey, storeyId) for clean CSMM BOQ lines with sourceElementIds provenance
  const grouped = new Map<
    string,
    {
      rule: QuantityRule;
      rateKey: string;
      description: string;
      unit: string;
      rateKES: number;
      storeyId: Id;
      storeyName: string;
      qty: number;
      sourceIds: Set<Id>;
    }
  >();

  for (const el of model.elements) {
    let matched = false;
    for (const rule of rules) {
      if (!rule.match(el, model)) continue;
      const qty = rule.compute(el, model);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      matched = true;
      if (!elementBills[el.id]) elementBills[el.id] = rule.bill;
      const rKey = resolveRateKey(rule, el);
      const rateInfo = RATES[rKey];
      const rateKES = rateInfo?.rate ?? 0;
      const storeyName = storeyNames.get(el.storeyId) ?? el.storeyId;
      const gKey = `${rule.id}|${rKey}|${el.storeyId}`;
      let rec = grouped.get(gKey);
      if (!rec) {
        rec = {
          rule,
          rateKey: rKey,
          description: rule.describe(el, model),
          unit: rateInfo?.unit ?? rule.measure,
          rateKES,
          storeyId: el.storeyId,
          storeyName,
          qty: 0,
          sourceIds: new Set<Id>(),
        };
        grouped.set(gKey, rec);
      }
      rec.qty += qty;
      rec.sourceIds.add(el.id);
    }
    if (!matched) unquantified.push(el.id);
  }

  const lines: QuantityLine[] = [];
  const bySection = new Map<CSMMBill, BoqItem[]>();
  const billOrder: CSMMBill[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P'];
  for (const b of billOrder) bySection.set(b, []);

  let worksCents = 0;
  for (const rec of grouped.values()) {
    const quantity = Number(rec.qty.toFixed(3));
    const amountCents = Math.round(quantity * toCents(rec.rateKES));
    const amountKES = fromCents(amountCents);
    worksCents += amountCents;
    const sourceElementIds = [...rec.sourceIds];
    const items = bySection.get(rec.rule.bill)!;
    const ref = `${rec.rule.bill}${String(items.length + 1).padStart(3, '0')}`;

    lines.push({
      ref,
      ruleId: rec.rule.id,
      bill: rec.rule.bill,
      rateKey: rec.rateKey,
      description: rec.description,
      unit: rec.unit,
      quantity,
      rateKES: rec.rateKES,
      amountKES,
      storeyId: rec.storeyId,
      storeyName: rec.storeyName,
      sourceElementIds,
    });

    items.push({
      ref,
      section: rec.rule.bill,
      rate_key: rec.rateKey,
      description: rec.description,
      unit: rec.unit,
      quantity,
      rate_KES: rec.rateKES,
      amount_KES: amountKES,
      storey: rec.storeyName,
      entity_ids: sourceElementIds,
    });
  }

  // Preliminaries (Section A)
  const prelimCents = Math.round((worksCents * PRELIMS_PCT) / 100);
  if (prelimCents > 0) {
    const prelimKES = fromCents(prelimCents);
    bySection.get('A')!.push({
      ref: 'A001',
      section: 'A',
      rate_key: PRELIMS_KEY,
      description: `General preliminaries (${PRELIMS_PCT}% of works)`,
      unit: 'item',
      quantity: 1,
      rate_KES: prelimKES,
      amount_KES: prelimKES,
      storey: 'All',
      entity_ids: [],
    });
  }

  const sections: BoqSection[] = [];
  let grandCents = 0;
  for (const code of billOrder) {
    const items = bySection.get(code)!;
    if (items.length === 0) continue;
    const secCents = items.reduce((a, i) => a + toCents(i.amount_KES), 0);
    grandCents += secCents;
    sections.push({
      code,
      title: SECTION_TITLES[code],
      sheet_name: `Bill ${code}`,
      items,
      total_KES: fromCents(secCents),
    });
  }

  const boq: Boq = {
    project: {
      id: model.id,
      name: model.meta.name || 'Untitled Project',
      client: model.meta.client || null,
      location: model.meta.location || null,
      nca_reg_no: model.meta.ncaProjectNumber || null,
    },
    generated_at: new Date().toISOString(),
    currency: rateTableJson.meta.currency,
    rate_table: {
      version: rateTableJson.meta.version,
      currency: rateTableJson.meta.currency,
      market: rateTableJson.meta.market,
      effective_year: rateTableJson.meta.effective_year,
      basis: rateTableJson.meta.basis,
    },
    preliminaries_pct: PRELIMS_PCT,
    storeys: model.storeys.map((s) => s.name),
    applied_storeys: [],
    applied_sections: [],
    sections,
    grand_total_KES: fromCents(grandCents),
    entity_count: model.elements.length,
    measured_entity_count: model.elements.length - unquantified.length,
    warnings: unquantified.map((id) => ({ entity_id: id, message: 'Unquantified element (no matching rule)' })),
  };

  return { lines, boq, unquantified, elementBills };
}

export function exportBoqCsv(boq: Boq): string {
  const rows = ['Ref,Bill,Description,Unit,Quantity,Rate (KES),Amount (KES),Storey,ElementIds'];
  for (const sec of boq.sections) {
    for (const item of sec.items) {
      const desc = `"${item.description.replace(/"/g, '""')}"`;
      rows.push(
        `${item.ref},${sec.code},${desc},${item.unit},${item.quantity},${item.rate_KES.toFixed(2)},${item.amount_KES.toFixed(2)},"${item.storey}","${item.entity_ids.join(' ')}"`,
      );
    }
  }
  return rows.join('\n');
}

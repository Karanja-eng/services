import type { BoreholeLabTest, BoreholeLog, BoreholeSample, SiteBorehole } from './bim-contract';
import { newId } from './bim-store';

export interface LegacyBoringRecord {
  id: number;
  boring_number: string;
  boring_type?: string | null;
  northing?: number | null;
  easting?: number | null;
  elevation?: number | null;
  total_depth?: number | null;
  water_table_depth?: number | null;
  boring_date?: string | null;
  driller?: string | null;
  field_notes?: string | null;
}

export interface LegacySampleRecord {
  id: number;
  boring_id?: number | null;
  sample_number: string;
  depth_from: number;
  depth_to: number;
  sample_type?: string | null;
  uscs_classification?: string | null;
  visual_description?: string | null;
  moisture_content?: number | null;
  spt_n_value?: number | null;
}

export interface LegacyLabTestRecord {
  id: number;
  sample_id?: number | null;
  test_type: string;
  test_standard?: string | null;
  results?: Record<string, number | string>;
}

/**
 * Convert legacy soil_mechanics.db records into SiteBorehole[] + BoreholeLog[]
 * with provenance='imported'. Leaves the legacy SQLite DB untouched.
 */
export function importLegacySoilDbRecords(payload: {
  borings: ReadonlyArray<LegacyBoringRecord>;
  samples?: ReadonlyArray<LegacySampleRecord>;
  tests?: ReadonlyArray<LegacyLabTestRecord>;
}): { boreholes: SiteBorehole[]; logs: BoreholeLog[] } {
  const samples = payload.samples ?? [];
  const tests = payload.tests ?? [];

  const boreholes: SiteBorehole[] = [];
  const logs: BoreholeLog[] = [];

  for (const b of payload.borings) {
    const bhId = b.boring_number || `BH_${b.id}`;
    const kind: SiteBorehole['kind'] =
      b.boring_type && /pit/i.test(b.boring_type) ? 'trialPit' : 'borehole';

    boreholes.push({
      id: bhId,
      kind,
      e: b.easting ?? 0,
      n: b.northing ?? 0,
      ...(typeof b.elevation === 'number' ? { rl: b.elevation } : {}),
      ...(typeof b.total_depth === 'number' ? { depth: b.total_depth } : {}),
      ...(typeof b.water_table_depth === 'number' ? { gwtDepth: b.water_table_depth } : {}),
      logRef: `legacy_db:${b.id}`,
      provenance: 'imported',
    });

    const bhSamples = samples.filter(s => s.boring_id === b.id);
    const sampleIdMap = new Map<number, string>();
    const mappedSamples: BoreholeSample[] = bhSamples.map(s => {
      const sid = s.sample_number || newId('smp');
      sampleIdMap.set(s.id, sid);
      return { id: sid, depthM: s.depth_from, kind: s.sample_type || 'disturbed' };
    });

    const mappedTests: BoreholeLabTest[] = tests
      .filter(t => t.sample_id != null && sampleIdMap.has(t.sample_id))
      .map(t => ({
        id: newId('lab'),
        sampleId: sampleIdMap.get(t.sample_id!)!,
        type: t.test_type,
        values: t.results ?? {},
        ...(t.test_standard ? { standard: t.test_standard } : {}),
      }));

    logs.push({
      boreholeId: bhId,
      method: b.boring_type || 'SPT',
      date: b.boring_date ? b.boring_date.slice(0, 10) : new Date().toISOString().slice(0, 10),
      loggedBy: b.driller || 'Legacy DB Import',
      termDepth: b.total_depth ?? 0,
      layers: bhSamples.map((s, idx) => ({
        id: newId(`lay_${idx + 1}`),
        fromM: s.depth_from,
        toM: s.depth_to,
        description: s.visual_description || s.sample_number,
        ...(s.uscs_classification ? { uscs: s.uscs_classification } : {}),
        ...(typeof s.moisture_content === 'number' ? { moisture: s.moisture_content } : {}),
      })),
      spt: bhSamples
        .filter(s => typeof s.spt_n_value === 'number')
        .map(s => ({ depthM: s.depth_from, N: s.spt_n_value! })),
      samples: mappedSamples,
      labTests: mappedTests,
      gwObs: typeof b.water_table_depth === 'number'
        ? [{ date: b.boring_date ? b.boring_date.slice(0, 10) : '', depthM: b.water_table_depth, note: 'Imported from legacy DB' }]
        : [],
      provenance: 'imported',
    });
  }

  return { boreholes, logs };
}

export async function fetchAndImportLegacySoilDb(apiBase: string, projectId: number) {
  const [bRes, sRes, tRes] = await Promise.all([
    fetch(`${apiBase}/soil/database/project/${projectId}/borings`),
    fetch(`${apiBase}/soil/database/project/${projectId}/samples`),
    fetch(`${apiBase}/soil/database/project/${projectId}/tests`),
  ]);
  if (!bRes.ok) throw new Error(`Failed to fetch legacy borings: ${bRes.status}`);
  const borings = await bRes.json();
  const samples = sRes.ok ? await sRes.json() : [];
  const tests = tRes.ok ? await tRes.json() : [];
  return importLegacySoilDbRecords({ borings, samples, tests });
}

/**
 * Pre-loads Structure Builder from a BIM-synced structural member.
 *
 *   BIM StructuralPanel --[Design Now]--> /structure-builder?project_id=..&bim_entity=..
 *   Structure Builder page on mount  --> autoLoadFromLocation(populate)
 *   loadFromBIMEntity(id)            --> GET /api/bim/structural-sync/entity/{id}?project_id=..
 *
 * The ONLY thing to wire to your real form is the `populate` callback you pass in
 * (e.g. `form => structureBuilderStore.getState().hydrate(form)`).
 */

export type StructuralKind = 'column' | 'beam' | 'slab';

export interface StructuralMemberDetail {
  project_id: string;
  bim_entity_id: string;
  kind: StructuralKind;
  structural_member_id: string;
  code: 'BS8110';
  requires_design: boolean;
  section: { b_mm?: number; h_mm?: number; thickness_mm?: number };
  concrete: { grade: string; fcu: number } | null;
  reinforcement: { main_grade: 'Y'; fy_main: number; link_grade: 'R'; fy_link: number };
  geometry: {
    length_m?: number;
    area_m2?: number;
    start_bim?: number[];
    end_bim?: number[];
    level_z?: number;
    nodes?: { id: string; X: number; Y: number; Z: number }[];
  };
  loads: {
    self_weight_kN?: number;
    Gk_kN?: number;
    Axial_kN?: number;
    self_weight_kN_per_m?: number;
    slab_DL_kN_per_m?: number;
    DL_kN_per_m?: number;
    DL_ULS_kN_per_m?: number;
    DL_kPa?: number;
    DL_ULS_kPa?: number;
    basis?: string;
    [k: string]: unknown;
  };
}

export interface StructureBuilderFormState {
  source: 'bim';
  projectId: string;
  bimEntityId: string;
  memberId: string;
  memberType: StructuralKind;
  code: 'BS8110';
  concreteGrade: string | null;
  fcu: number | null;
  mainBarGrade: 'Y';   // Kenya: Y = high yield
  fyMain: number;
  linkGrade: 'R';      // Kenya: R = mild steel
  fyLinks: number;
  b_mm: number | null;
  h_mm: number | null;
  thickness_mm: number | null;
  length_m: number | null;
  area_m2: number | null;
  // preliminary loads from BIM (characteristic dead + 1.4 ULS where available)
  axialGk_kN: number | null;
  axialULS_kN: number | null;
  udlDL_kN_per_m: number | null;
  udlULS_kN_per_m: number | null;
  slabDL_kPa: number | null;
  slabULS_kPa: number | null;
  loadBasis: string | null;
  requiresDesign: boolean;
}

export const STRUCTURE_BUILDER_PATH = '/structure-builder';
export const API_BASE = '/api/bim/structural-sync';

export interface LoaderOptions {
  projectId?: string;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Called with the mapped form state; wire this to your Structure Builder store/form. */
  populate?: (form: StructureBuilderFormState) => void;
}

export class StructuralLoadError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'StructuralLoadError';
    this.status = status;
    this.code = code;
  }
}

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function buildStructureBuilderUrl(
  entityId: string,
  projectId: string,
  basePath: string = STRUCTURE_BUILDER_PATH,
): string {
  const q = new URLSearchParams({ project_id: projectId, bim_entity: entityId });
  return `${basePath}?${q.toString()}`;
}

export function readBIMEntityFromSearch(search: string): { entityId: string; projectId: string } | null {
  const p = new URLSearchParams(search);
  const entityId = p.get('bim_entity');
  const projectId = p.get('project_id');
  return entityId && projectId ? { entityId, projectId } : null;
}

export async function fetchStructuralMember(
  entityId: string,
  projectId: string,
  opts: Pick<LoaderOptions, 'fetchImpl' | 'baseUrl' | 'signal' | 'headers'> = {},
): Promise<StructuralMemberDetail> {
  const f = opts.fetchImpl ?? fetch;
  const url = `${opts.baseUrl ?? API_BASE}/entity/${encodeURIComponent(entityId)}?project_id=${encodeURIComponent(projectId)}`;
  const res = await f(url, { signal: opts.signal, headers: { Accept: 'application/json', ...(opts.headers ?? {}) } });
  if (!res.ok) {
    let code = 'http_error';
    let message = `Structural member request failed (${res.status})`;
    try {
      const body = await res.json();
      const d = body?.detail;
      if (d && typeof d === 'object') {
        code = d.code ?? code;
        message = d.message ?? message;
      }
    } catch {
      /* non-JSON error body: keep defaults */
    }
    throw new StructuralLoadError(res.status, code, message);
  }
  return (await res.json()) as StructuralMemberDetail;
}

export function toFormState(d: StructuralMemberDetail): StructureBuilderFormState {
  const L = d.loads ?? {};
  return {
    source: 'bim',
    projectId: d.project_id,
    bimEntityId: d.bim_entity_id,
    memberId: d.structural_member_id,
    memberType: d.kind,
    code: 'BS8110',
    concreteGrade: d.concrete?.grade ?? null,
    fcu: n(d.concrete?.fcu),
    mainBarGrade: 'Y',
    fyMain: d.reinforcement?.fy_main ?? 460,
    linkGrade: 'R',
    fyLinks: d.reinforcement?.fy_link ?? 250,
    b_mm: n(d.section?.b_mm),
    h_mm: n(d.section?.h_mm),
    thickness_mm: n(d.section?.thickness_mm),
    length_m: n(d.geometry?.length_m),
    area_m2: n(d.geometry?.area_m2),
    axialGk_kN: n(L.Gk_kN),
    axialULS_kN: n(L.Axial_kN),
    udlDL_kN_per_m: n(L.DL_kN_per_m),
    udlULS_kN_per_m: n(L.DL_ULS_kN_per_m),
    slabDL_kPa: n(L.DL_kPa),
    slabULS_kPa: n(L.DL_ULS_kPa),
    loadBasis: typeof L.basis === 'string' ? L.basis : null,
    requiresDesign: d.requires_design !== false,
  };
}

/** Spec entry point: fetch the structural member for a BIM entity and populate Structure Builder. */
export async function loadFromBIMEntity(entityId: string, opts: LoaderOptions = {}): Promise<StructureBuilderFormState> {
  const projectId =
    opts.projectId ??
    (typeof window !== 'undefined' ? readBIMEntityFromSearch(window.location.search)?.projectId : undefined);
  if (!projectId) {
    throw new StructuralLoadError(400, 'missing_project_id', 'loadFromBIMEntity needs a projectId (option or ?project_id=)');
  }
  const detail = await fetchStructuralMember(entityId, projectId, opts);
  const form = toFormState(detail);
  opts.populate?.(form);
  return form;
}

/** Call once from the Structure Builder page on mount. Returns null when the page was not opened from BIM. */
export async function autoLoadFromLocation(
  populate: (form: StructureBuilderFormState) => void,
  opts: Omit<LoaderOptions, 'populate' | 'projectId'> = {},
): Promise<StructureBuilderFormState | null> {
  if (typeof window === 'undefined') return null;
  const ref = readBIMEntityFromSearch(window.location.search);
  if (!ref) return null;
  return loadFromBIMEntity(ref.entityId, { ...opts, projectId: ref.projectId, populate });
}

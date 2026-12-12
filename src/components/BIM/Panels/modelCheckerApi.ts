export type CheckType = 'HARD' | 'SOFT' | 'DUPLICATE' | 'MEP' | 'STRUCTURAL' | 'BUILDING_CODE';

export interface BoundingBox {
  min: [number, number, number];
  max: [number, number, number];
}

export interface ClashResult {
  clash_id: string;
  type: CheckType;
  rule: string;
  entity_a: string | null;
  entity_b: string | null;
  overlap_volume_m3: number;
  severity: 'error' | 'warning';
  message: string;
  /** Millimetres, Z up. Null for project-wide findings. */
  bbox: BoundingBox | null;
}

export interface CheckModelResponse {
  total_clashes: number;
  errors: ClashResult[];
  warnings: ClashResult[];
  compliance_score: number;
  summary: string;
  not_checked: string[];
}

export async function checkModel(projectId: string, signal?: AbortSignal): Promise<CheckModelResponse> {
  const response = await fetch('/api/bim/check-model', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id: projectId }),
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = body?.detail;
    const message = typeof detail === 'string' ? detail : detail?.message;
    throw new Error(message ?? `Model check failed (HTTP ${response.status})`);
  }
  return response.json();
}

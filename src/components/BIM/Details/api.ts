import type { BoundingBox, Note, ServerDetail, ViewEntity } from './types';

export interface DetailsApi {
  createDetail(input: { project_id: string; source_view_id: string; region: BoundingBox; scale: number }): Promise<ServerDetail>;
  annotateDetail(input: { detail_id: string; entities: ViewEntity[] }): Promise<{ annotations: Note[]; warnings: string[] }>;
}

export function httpDetailsApi(baseUrl = '', init: RequestInit = {}): DetailsApi {
  async function post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} failed (${res.status})`);
    return (await res.json()) as T;
  }
  return {
    createDetail: ({ region: r, ...rest }) =>
      post('/api/bim/create-detail', {
        ...rest, region: { min_x: r.minX, min_y: r.minY, max_x: r.maxX, max_y: r.maxY },
      }),
    annotateDetail: (input) => post('/api/bim/annotate-detail', input),
  };
}

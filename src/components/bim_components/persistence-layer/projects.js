import { API_BASE } from '../../../config/runtime';

export const SNAPSHOT_SCHEMA = 'fundi.workspace/1';
export const DEFAULT_PROJECT_NAME = 'Untitled project';

/** Error thrown for every non-2xx response and for network failures (status 0). */
export class ApiError extends Error {
  constructor(message, { status = 0, detail = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

function describeDetail(detail, fallback) {
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    return detail
      .map((item) => {
        if (!item || typeof item !== 'object') return String(item);
        const loc = Array.isArray(item.loc)
          ? item.loc.filter((part) => part !== 'body').join('.')
          : '';
        const msg = item.msg ?? 'Invalid value';
        return loc ? `${loc}: ${msg}` : msg;
      })
      .join('; ');
  }
  return fallback;
}

async function request(path, { method = 'GET', token, body, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const init = { method, headers, signal };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  const base = String(API_BASE ?? '').replace(/\/+$/, '');

  let response;
  try {
    response = await fetch(`${base}${path}`, init);
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError('Network error: unable to reach the server', { status: 0 });
  }

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    throw new ApiError(
      describeDetail(payload && payload.detail, `Request failed (${response.status})`),
      { status: response.status, detail: payload ? payload.detail ?? null : null },
    );
  }
  return payload;
}

const enc = encodeURIComponent;

/**
 * POST /projects — creates the project together with its first revision.
 * @returns {Promise<object>} project with `latest_revision`
 */
export function createProject({ name, buildingName = null, document }, { token, signal } = {}) {
  return request('/api/projects', {
    method: 'POST',
    token,
    signal,
    body: { name, description: buildingName || '', length_unit: document?.units || 'm' },
  });
}

/** GET /api/projects/{id} */
export function getProject(projectId, { token, signal } = {}) {
  return request(`/api/projects/${enc(projectId)}`, { token, signal });
}

/**
 * POST /api/projects/{id}/revisions
 * @returns {Promise<object>} revision summary
 */
export function createRevision(projectId, document, { token, signal } = {}) {
  return request(`/api/projects/${enc(projectId)}/revisions`, {
    method: 'POST',
    token,
    signal,
    body: { model_id: `struct-${projectId}`, document_json: document },
  });
}

/** GET /api/projects/{id}/revisions/{revId} */
export function getRevision(projectId, revisionId, { token, signal } = {}) {
  return request(`/api/projects/${enc(projectId)}/revisions/${enc(revisionId)}`, { token, signal });
}

/* ------------------------------------------------------------------ */
/* Snapshot helpers (shared by useAutoSave and useWorkspaceHistory)     */
/* ------------------------------------------------------------------ */

/** Builds a `fundi.workspace/1` document from workspace state. */
export function buildWorkspaceSnapshot(ws, { projectName = '', buildingName = '' } = {}) {
  return {
    schema: SNAPSHOT_SCHEMA,
    savedAt: new Date().toISOString(),
    elements: ws.elements ?? [],
    stories: ws.stories ?? [],
    grid: ws.grid ?? {},
    units: ws.units ?? 'metric',
    projectName: projectName ?? '',
    buildingName: buildingName ?? '',
  };
}

/** Stable content key for change detection; ignores `savedAt`. */
export function snapshotKey(snapshot) {
  return JSON.stringify([
    snapshot.schema,
    snapshot.elements,
    snapshot.stories,
    snapshot.grid,
    snapshot.units,
    snapshot.projectName,
    snapshot.buildingName,
  ]);
}

/** Validates and normalises a document received from the server. */
export function parseWorkspaceSnapshot(doc) {
  if (!doc || typeof doc !== 'object' || doc.schema !== SNAPSHOT_SCHEMA) {
    throw new Error('Unsupported or corrupt workspace snapshot');
  }
  const gridOk = doc.grid && typeof doc.grid === 'object' && !Array.isArray(doc.grid);
  if (!Array.isArray(doc.elements) || !Array.isArray(doc.stories) || !gridOk) {
    throw new Error('Corrupt workspace snapshot: elements, stories or grid is malformed');
  }
  return {
    schema: SNAPSHOT_SCHEMA,
    savedAt: typeof doc.savedAt === 'string' ? doc.savedAt : new Date().toISOString(),
    elements: doc.elements,
    stories: doc.stories,
    grid: doc.grid,
    units: doc.units === 'imperial' ? 'imperial' : 'metric',
    projectName: typeof doc.projectName === 'string' ? doc.projectName : '',
    buildingName: typeof doc.buildingName === 'string' ? doc.buildingName : '',
  };
}

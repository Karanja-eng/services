import { API_BASE as RUNTIME_API_BASE } from '../../../../../../config/runtime';

const API_BASE = `${RUNTIME_API_BASE}/api/drawing`;

export class DrawingApiError extends Error {
  constructor(message, { status = 0, body = null, cause } = {}) {
    super(message);
    this.name = 'DrawingApiError';
    this.status = status;
    this.body = body;
    if (cause) this.cause = cause;
  }
}

function extractMessage(body, fallback) {
  if (!body) return fallback;
  if (typeof body === 'string') return body || fallback;
  const candidate = body.detail ?? body.message ?? body.error;
  if (typeof candidate === 'string') return candidate;
  if (Array.isArray(candidate) && candidate.length) {
    return candidate.map((d) => d?.msg ?? String(d)).join('; ');
  }
  return fallback;
}

async function parseBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function request(url, { signal, ...init } = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...init,
      signal,
      headers: { Accept: 'application/json', ...(init.headers || {}) },
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new DrawingApiError('Network error: unable to reach the server.', { cause: err });
  }

  const body = await parseBody(response);
  if (!response.ok) {
    throw new DrawingApiError(
      extractMessage(body, `Request failed with status ${response.status}`),
      { status: response.status, body }
    );
  }
  return body;
}

function assertJobId(jobId) {
  if (jobId === undefined || jobId === null || jobId === '') {
    throw new DrawingApiError('A drawing job id is required.');
  }
  return encodeURIComponent(String(jobId));
}

/**
 * Upload a drawing file. Uses XMLHttpRequest so upload progress is observable.
 * @param {File} file
 * @param {{ onProgress?: (fraction: number) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ jobId: string }>}
 */
export function uploadDrawingFile(file, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (!(file instanceof Blob)) {
      reject(new DrawingApiError('No file provided for upload.'));
      return;
    }
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('file', file, file.name);

    const onAbort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort);

    xhr.open('POST', `${API_BASE}/upload`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.responseType = 'text';

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && typeof onProgress === 'function') {
        onProgress(event.total > 0 ? event.loaded / event.total : 0);
      }
    };

    xhr.onerror = () => {
      cleanup();
      reject(new DrawingApiError('Network error while uploading the drawing.'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new DrawingApiError('Upload timed out.'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    xhr.onload = () => {
      cleanup();
      let body = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = xhr.responseText || null;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(
          new DrawingApiError(extractMessage(body, `Upload failed with status ${xhr.status}`), {
            status: xhr.status,
            body,
          })
        );
        return;
      }
      const jobId = body?.jobId ?? body?.job_id;
      if (!jobId) {
        reject(new DrawingApiError('Upload succeeded but no jobId was returned.', { status: xhr.status, body }));
        return;
      }
      resolve({ jobId: String(jobId) });
    };

    xhr.send(form);
  });
}

/** @returns {Promise<{ status: string, progress?: number, result?: any, error?: string }>} */
export function getDrawingStatus(jobId, { signal } = {}) {
  return request(`${API_BASE}/${assertJobId(jobId)}/status`, { signal });
}

/** @returns {Promise<{ elements?: any[], stories?: any[], grid?: object }>} */
export function getDrawingProposals(jobId, { signal } = {}) {
  return request(`${API_BASE}/${assertJobId(jobId)}/proposals`, { signal });
}

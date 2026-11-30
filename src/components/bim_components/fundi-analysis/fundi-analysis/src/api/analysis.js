const BASE_URL = '/api/analysis';

export class AnalysisApiError extends Error {
  constructor(message, { status = null, cause = null } = {}) {
    super(message);
    this.name = 'AnalysisApiError';
    this.status = status;
    this.cause = cause;
  }
}

async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      ...options,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new AnalysisApiError('Network error: unable to reach analysis service', { cause: err });
  }

  let body = null;
  const text = await response.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch (err) {
      throw new AnalysisApiError('Analysis service returned an invalid response', {
        status: response.status,
        cause: err,
      });
    }
  }

  if (!response.ok) {
    const message =
      (body && (body.message || body.error)) ||
      `Analysis request failed (HTTP ${response.status})`;
    throw new AnalysisApiError(message, { status: response.status });
  }
  return body;
}

export const JOB_STATUS = Object.freeze({
  QUEUED: 'queued',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const TERMINAL_STATUSES = new Set([
  JOB_STATUS.COMPLETED,
  JOB_STATUS.FAILED,
  JOB_STATUS.CANCELLED,
]);

export function validateLoadCombinations(loadCombinations) {
  if (!Array.isArray(loadCombinations) || loadCombinations.length === 0) {
    throw new AnalysisApiError('At least one load combination is required');
  }
  const names = new Set();
  for (const combo of loadCombinations) {
    if (!combo || typeof combo.name !== 'string' || !combo.name.trim()) {
      throw new AnalysisApiError('Every load combination must have a name');
    }
    if (names.has(combo.name)) {
      throw new AnalysisApiError(`Duplicate load combination name: "${combo.name}"`);
    }
    names.add(combo.name);
    const f = combo.factors;
    if (!f || ['DL', 'LL', 'WL'].some((k) => typeof f[k] !== 'number' || !Number.isFinite(f[k]))) {
      throw new AnalysisApiError(`Load combination "${combo.name}" has invalid factors`);
    }
  }
}

export async function runAnalysis({ projectId, loadCombinations, settings = {} }, { signal } = {}) {
  if (!projectId) throw new AnalysisApiError('projectId is required');
  validateLoadCombinations(loadCombinations);
  const data = await request(`${BASE_URL}/run`, {
    method: 'POST',
    body: JSON.stringify({ projectId, loadCombinations, settings }),
    signal,
  });
  if (!data || !data.jobId) {
    throw new AnalysisApiError('Analysis service did not return a job id');
  }
  return data.jobId;
}

export async function getAnalysisStatus(jobId, { signal } = {}) {
  if (!jobId) throw new AnalysisApiError('jobId is required');
  const data = await request(`${BASE_URL}/${encodeURIComponent(jobId)}/status`, { signal });
  if (!data || typeof data.status !== 'string') {
    throw new AnalysisApiError('Analysis service returned a malformed status');
  }
  return {
    status: data.status,
    progress: typeof data.progress === 'number' ? Math.min(100, Math.max(0, data.progress)) : null,
    results: data.results ?? null,
    error: data.error ?? data.message ?? null,
  };
}

export function normaliseResults(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new AnalysisApiError('Analysis completed without results');
  }
  return {
    nodes: Array.isArray(raw.nodes) ? raw.nodes : [],
    members: Array.isArray(raw.members) ? raw.members : [],
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    governingCombination: raw.governingCombination ?? null,
  };
}

export async function fetchResults(jobId, { signal } = {}) {
  const status = await getAnalysisStatus(jobId, { signal });
  if (status.status !== JOB_STATUS.COMPLETED) {
    throw new AnalysisApiError(`Results not available (status: ${status.status})`);
  }
  return normaliseResults(status.results);
}

export async function pollUntilDone(
  jobId,
  { intervalMs = 1000, onProgress, signal, maxDurationMs = 10 * 60 * 1000 } = {}
) {
  const startedAt = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (signal && signal.aborted) {
      throw new DOMException('Polling aborted', 'AbortError');
    }
    const status = await getAnalysisStatus(jobId, { signal });
    if (onProgress) onProgress(status);

    if (status.status === JOB_STATUS.COMPLETED) return normaliseResults(status.results);
    if (status.status === JOB_STATUS.FAILED) {
      throw new AnalysisApiError(status.error || 'Analysis failed');
    }
    if (status.status === JOB_STATUS.CANCELLED) {
      throw new AnalysisApiError('Analysis was cancelled');
    }
    if (Date.now() - startedAt > maxDurationMs) {
      throw new AnalysisApiError('Analysis timed out');
    }
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, intervalMs);
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            reject(new DOMException('Polling aborted', 'AbortError'));
          },
          { once: true }
        );
      }
    });
  }
}

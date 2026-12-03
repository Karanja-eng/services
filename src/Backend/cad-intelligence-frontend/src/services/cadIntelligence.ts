// src/services/cadIntelligence.ts
/// <reference types="vite/client" />
import {
  JobStatus,
  type BOQResponse,
  type CrossSheetLink,
  type MEPResponse,
  type RoomsResponse,
  type SheetsResponse,
  type StatusResponse,
  type StructuralResponse,
  type UploadResponse,
} from '../types/cadIntelligence';

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 300_000;
const FILE_FIELD = 'files';

export class FundiAPIError extends Error {
  constructor(message: string, readonly statusCode?: number) {
    super(message);
    this.name = new.target.name;
  }
}
export class ProcessingError extends FundiAPIError {}
export class NotFoundError extends FundiAPIError {}
export class FileSizeError extends FundiAPIError {}
export class FileTypeError extends FundiAPIError {}
export class ServerError extends FundiAPIError {}

const url = (path: string): string =>
  `${import.meta.env.VITE_API_URL}/api/cad-intelligence${path}`;
const id = encodeURIComponent;

export function validateFiles(files: File[]): void {
  if (files.length === 0) throw new FundiAPIError('No files selected');
  for (const file of files) {
    if (!/\.(dxf|dwg)$/i.test(file.name)) {
      throw new FileTypeError(`Unsupported file type: ${file.name} (only .dxf and .dwg)`);
    }
    if (file.size >= MAX_FILE_BYTES) {
      throw new FileSizeError(`File too large: ${file.name} (must be under 50MB)`);
    }
  }
}

async function toError(res: Response): Promise<FundiAPIError> {
  switch (res.status) {
    case 425:
      return new ProcessingError('Job still processing', 425);
    case 404:
      return new NotFoundError('Job not found', 404);
    case 413:
      return new FileSizeError('File too large', 413);
    case 415:
      return new FileTypeError('Unsupported file type', 415);
  }
  let message = res.statusText || `Request failed (${res.status})`;
  try {
    const body: unknown = await res.json();
    if (typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string') {
      message = body.detail;
    }
  } catch {
    // Non-JSON error body: keep the status text.
  }
  return res.status >= 500
    ? new ServerError(message, res.status)
    : new FundiAPIError(message, res.status);
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url(path), init);
  if (!res.ok) throw await toError(res);
  return res;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init);
  return (await res.json()) as T;
}

export async function uploadDrawings(files: File[], signal?: AbortSignal): Promise<UploadResponse> {
  validateFiles(files);
  const form = new FormData();
  files.forEach((file) => form.append(FILE_FIELD, file));
  return request<UploadResponse>('/upload', { method: 'POST', body: form, signal });
}

export function pollStatus(
  jobId: string,
  onProgress: (s: StatusResponse) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      signal?.removeEventListener('abort', onAbort);
      controller.abort();
      if (error) reject(error);
      else resolve();
    };
    const onAbort = (): void => finish(new FundiAPIError('Polling cancelled'));
    const deadline = setTimeout(
      () => finish(new FundiAPIError('Processing timed out after 300s')),
      POLL_TIMEOUT_MS,
    );

    const tick = async (): Promise<void> => {
      try {
        const status = await request<StatusResponse>(`/status/${id(jobId)}`, {
          signal: controller.signal,
        });
        if (settled) return;
        onProgress(status);
        if (status.status === JobStatus.COMPLETE) finish();
        else if (status.status === JobStatus.FAILED) {
          finish(new FundiAPIError(status.error ?? 'Processing failed'));
        } else timer = setTimeout(() => void tick(), POLL_INTERVAL_MS);
      } catch (error) {
        finish(error instanceof Error ? error : new FundiAPIError('Polling failed'));
      }
    };

    if (signal?.aborted) onAbort();
    else {
      signal?.addEventListener('abort', onAbort);
      void tick();
    }
  });
}

export const getSheets = (jobId: string): Promise<SheetsResponse> =>
  request<SheetsResponse>(`/sheets/${id(jobId)}`);

export const getRooms = (jobId: string, storeyId?: string): Promise<RoomsResponse> =>
  request<RoomsResponse>(`/rooms/${id(jobId)}${storeyId ? `?storey_id=${id(storeyId)}` : ''}`);

export const getMEP = (jobId: string): Promise<MEPResponse> =>
  request<MEPResponse>(`/mep/${id(jobId)}`);

export const getBOQ = (jobId: string): Promise<BOQResponse> =>
  request<BOQResponse>(`/boq/${id(jobId)}`);

export const getStructural = (jobId: string): Promise<StructuralResponse> =>
  request<StructuralResponse>(`/structural/${id(jobId)}`);

export const getLinks = (jobId: string): Promise<CrossSheetLink[]> =>
  request<CrossSheetLink[]>(`/links/${id(jobId)}`);

export function downloadBOQCsv(jobId: string): void {
  const anchor = document.createElement('a');
  anchor.href = url(`/boq/${id(jobId)}/csv`);
  anchor.download = `boq-${jobId}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function deleteJob(jobId: string): Promise<boolean> {
  await send(`/jobs/${id(jobId)}`, { method: 'DELETE' });
  return true;
}

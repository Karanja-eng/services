import { useCallback, useEffect, useRef, useState } from 'react';
import {
  uploadDrawingFile,
  getDrawingStatus,
  getDrawingProposals,
} from '../api/drawings';
import { canonicalToWorkspace } from '../utils/canonicalToWorkspace';

const SUCCESS = new Set(['completed', 'complete', 'done', 'succeeded', 'success', 'ready', 'finished']);
const FAILURE = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled']);

const UPLOAD_SHARE = 35;
const PROCESS_SHARE = 55;
const FETCH_PROGRESS = 92;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function normaliseServerProgress(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(1, n <= 1 ? n : n / 100);
}

/**
 * Upload a drawing, poll its job, fetch proposals and convert them to workspace elements.
 */
export function useDrawingImport({
  pollIntervalMs = 1000,
  maxPollIntervalMs = 3000,
  timeoutMs = 5 * 60 * 1000,
  maxConsecutivePollErrors = 3,
  conversionOptions,
} = {}) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [proposals, setProposals] = useState([]);
  const [importError, setImportError] = useState(null);
  const [jobId, setJobId] = useState(null);

  const controllerRef = useRef(null);
  const runRef = useRef(0);
  const optionsRef = useRef(conversionOptions);
  optionsRef.current = conversionOptions;

  const abortCurrent = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
    }
  }, []);

  useEffect(() => abortCurrent, [abortCurrent]);

  const reset = useCallback(() => {
    runRef.current += 1;
    abortCurrent();
    setIsProcessing(false);
    setProgress(0);
    setProposals([]);
    setImportError(null);
    setJobId(null);
  }, [abortCurrent]);

  const cancel = reset;

  const clearError = useCallback(() => setImportError(null), []);

  const uploadDrawing = useCallback(
    async (file) => {
      if (!file) {
        setImportError('No file selected.');
        return null;
      }

      abortCurrent();
      const runId = (runRef.current += 1);
      const controller = new AbortController();
      controllerRef.current = controller;
      const { signal } = controller;
      const isCurrent = () => runRef.current === runId && !signal.aborted;

      const advance = (value) => {
        if (!isCurrent()) return;
        setProgress((prev) => Math.max(prev, Math.min(100, Math.round(value))));
      };

      setIsProcessing(true);
      setProgress(0);
      setProposals([]);
      setImportError(null);
      setJobId(null);

      try {
        const { jobId: newJobId } = await uploadDrawingFile(file, {
          signal,
          onProgress: (fraction) => advance(fraction * UPLOAD_SHARE),
        });
        if (!isCurrent()) return null;
        setJobId(newJobId);
        advance(UPLOAD_SHARE);

        const startedAt = Date.now();
        let interval = pollIntervalMs;
        let consecutiveErrors = 0;
        let creep = 0;

        // eslint-disable-next-line no-constant-condition
        while (true) {
          if (Date.now() - startedAt > timeoutMs) {
            throw new Error('Drawing processing timed out. Please try again.');
          }

          let status;
          try {
            status = await getDrawingStatus(newJobId, { signal });
            consecutiveErrors = 0;
          } catch (err) {
            if (err?.name === 'AbortError') throw err;
            consecutiveErrors += 1;
            if (consecutiveErrors >= maxConsecutivePollErrors) throw err;
            await sleep(interval, signal);
            continue;
          }

          if (!isCurrent()) return null;

          const state = String(status?.status ?? '').toLowerCase();

          if (FAILURE.has(state)) {
            const detail =
              (typeof status?.error === 'string' && status.error) ||
              (typeof status?.result?.error === 'string' && status.result.error) ||
              (typeof status?.message === 'string' && status.message) ||
              'Drawing processing failed.';
            throw new Error(detail);
          }

          if (SUCCESS.has(state)) break;

          const serverProgress = normaliseServerProgress(status?.progress);
          if (serverProgress !== null) {
            advance(UPLOAD_SHARE + serverProgress * PROCESS_SHARE);
          } else {
            creep = Math.min(PROCESS_SHARE - 5, creep + 2);
            advance(UPLOAD_SHARE + creep);
          }

          await sleep(interval, signal);
          interval = Math.min(maxPollIntervalMs, Math.round(interval * 1.25));
        }

        advance(FETCH_PROGRESS);
        const model = await getDrawingProposals(newJobId, { signal });
        if (!isCurrent()) return null;

        const elements = canonicalToWorkspace(model, optionsRef.current);
        if (elements.length === 0) {
          throw new Error('No elements were detected in this drawing.');
        }

        setProposals(elements);
        setProgress(100);
        setIsProcessing(false);
        return elements;
      } catch (err) {
        if (err?.name === 'AbortError' || !isCurrent()) return null;
        setImportError(err?.message || 'Drawing import failed.');
        setProposals([]);
        setProgress(0);
        setIsProcessing(false);
        return null;
      } finally {
        if (controllerRef.current === controller && runRef.current === runId) {
          controllerRef.current = null;
        }
      }
    },
    [abortCurrent, pollIntervalMs, maxPollIntervalMs, timeoutMs, maxConsecutivePollErrors]
  );

  return {
    uploadDrawing,
    isProcessing,
    progress,
    proposals,
    importError,
    jobId,
    reset,
    cancel,
    clearError,
  };
}

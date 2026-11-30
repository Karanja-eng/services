import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AnalysisApiError,
  JOB_STATUS,
  TERMINAL_STATUSES,
  getAnalysisStatus,
  normaliseResults,
  runAnalysis as apiRunAnalysis,
  validateLoadCombinations,
} from '../api/analysis';

const DEFAULT_POLL_MS = 1000;
const MAX_POLL_MS = 5000;
const MAX_CONSECUTIVE_ERRORS = 5;
const MAX_DURATION_MS = 10 * 60 * 1000;

export function useAnalysis({ projectId, pollIntervalMs = DEFAULT_POLL_MS } = {}) {
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState(null);
  const [analysisError, setAnalysisError] = useState(null);
  const [jobId, setJobId] = useState(null);

  const pollTimerRef = useRef(null);
  const abortRef = useRef(null);
  const runTokenRef = useRef(0);
  const mountedRef = useRef(true);

  const clearPoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const teardown = useCallback(() => {
    clearPoll();
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, [clearPoll]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runTokenRef.current += 1;
      teardown();
    };
  }, [teardown]);

  const cancel = useCallback(() => {
    runTokenRef.current += 1;
    teardown();
    if (mountedRef.current) {
      setIsRunning(false);
      setProgress(0);
    }
  }, [teardown]);

  const runAnalysis = useCallback(
    async (loadCombinations, settings = {}) => {
      teardown();
      const token = ++runTokenRef.current;
      const isCurrent = () => mountedRef.current && runTokenRef.current === token;

      setAnalysisError(null);
      setResults(null);
      setProgress(0);
      setJobId(null);

      try {
        validateLoadCombinations(loadCombinations);
      } catch (err) {
        setAnalysisError(err.message);
        return null;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setIsRunning(true);

      const fail = (err) => {
        if (!isCurrent()) return;
        if (err && err.name === 'AbortError') return;
        setAnalysisError(err instanceof Error ? err.message : 'Analysis failed');
        setIsRunning(false);
      };

      let id;
      try {
        id = await apiRunAnalysis(
          { projectId, loadCombinations, settings },
          { signal: controller.signal }
        );
      } catch (err) {
        fail(err);
        return null;
      }
      if (!isCurrent()) return null;
      setJobId(id);

      return new Promise((resolve) => {
        const startedAt = Date.now();
        let consecutiveErrors = 0;
        let delay = pollIntervalMs;

        const finish = (value) => {
          clearPoll();
          resolve(value);
        };

        const tick = async () => {
          pollTimerRef.current = null;
          if (!isCurrent()) return finish(null);

          if (Date.now() - startedAt > MAX_DURATION_MS) {
            fail(new AnalysisApiError('Analysis timed out'));
            return finish(null);
          }

          try {
            const status = await getAnalysisStatus(id, { signal: controller.signal });
            if (!isCurrent()) return finish(null);
            consecutiveErrors = 0;
            delay = pollIntervalMs;

            if (typeof status.progress === 'number') setProgress(status.progress);

            if (TERMINAL_STATUSES.has(status.status)) {
              if (status.status === JOB_STATUS.COMPLETED) {
                const normalised = normaliseResults(status.results);
                setResults(normalised);
                setProgress(100);
                setIsRunning(false);
                abortRef.current = null;
                return finish(normalised);
              }
              const message =
                status.status === JOB_STATUS.CANCELLED
                  ? 'Analysis was cancelled'
                  : status.error || 'Analysis failed';
              fail(new AnalysisApiError(message));
              return finish(null);
            }
          } catch (err) {
            if (!isCurrent() || (err && err.name === 'AbortError')) return finish(null);
            consecutiveErrors += 1;
            const permanent =
              err instanceof AnalysisApiError && err.status && err.status < 500 && err.status !== 429;
            if (permanent || consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
              fail(err);
              return finish(null);
            }
            delay = Math.min(delay * 2, MAX_POLL_MS);
          }

          if (isCurrent()) {
            pollTimerRef.current = setTimeout(tick, delay);
          } else {
            finish(null);
          }
        };

        pollTimerRef.current = setTimeout(tick, 0);
      });
    },
    [projectId, pollIntervalMs, teardown, clearPoll]
  );

  const reset = useCallback(() => {
    cancel();
    setResults(null);
    setAnalysisError(null);
    setJobId(null);
  }, [cancel]);

  return { runAnalysis, cancel, reset, isRunning, progress, results, analysisError, jobId };
}

export default useAnalysis;

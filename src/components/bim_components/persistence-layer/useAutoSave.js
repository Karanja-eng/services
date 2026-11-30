import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  DEFAULT_PROJECT_NAME,
  buildWorkspaceSnapshot,
  createProject,
  createRevision,
  getProject,
  getRevision,
  parseWorkspaceSnapshot,
  snapshotKey,
} from './projects';

const DEFAULT_STORAGE_KEY = 'fundi.currentProjectId';
const BASE_RETRY_DELAY_MS = 2000;
const MAX_RETRY_DELAY_MS = 30000;

function readStoredId(key) {
  try {
    return window.localStorage.getItem(key) || null;
  } catch {
    return null;
  }
}

function writeStoredId(key, id) {
  try {
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable (private mode, quota) — persistence is best-effort */
  }
}

/**
 * Debounced auto-save with project creation on first save, revision posting,
 * and restoration of the latest revision on mount.
 *
 * @param {object}   opts
 * @param {object}   opts.ws             Workspace state (elements, stories, grid, units).
 * @param {string}   [opts.projectName]
 * @param {string}   [opts.buildingName]
 * @param {string}   [opts.projectId]    Explicit project to open; falls back to the last-used id in localStorage.
 * @param {(snapshot: object, info: {projectId: string, revisionId: string}) => void} [opts.onRestore]
 *                                       Must apply the snapshot to the workspace.
 * @param {number}   [opts.debounceMs=2000]
 * @param {boolean}  [opts.enabled=true]
 * @param {string}   [opts.storageKey]
 */
export function useAutoSave({
  ws,
  projectName = '',
  buildingName = '',
  projectId: initialProjectId = null,
  onRestore,
  debounceMs = 2000,
  enabled = true,
  storageKey = DEFAULT_STORAGE_KEY,
}) {
  const token = null;
  const hasToken = true;

  const [status, setStatusState] = useState('idle'); // idle | restoring | ready | blocked
  const [projectId, setProjectId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [restoreError, setRestoreError] = useState(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  // Latest-value refs so stable callbacks never close over stale props.
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const metaRef = useRef({ projectName, buildingName });
  metaRef.current = { projectName, buildingName };
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const storageKeyRef = useRef(storageKey);
  storageKeyRef.current = storageKey;

  const initialKeyRef = useRef(null);
  if (initialKeyRef.current === null) {
    initialKeyRef.current = snapshotKey(buildWorkspaceSnapshot(ws, { projectName, buildingName }));
  }

  const statusRef = useRef('idle');
  const projectIdRef = useRef(null);
  const restoredKeyRef = useRef(null);
  const lastKeyRef = useRef(null);
  const timerRef = useRef(null);
  const inFlightRef = useRef(null);
  const queuedRef = useRef(false);
  const dirtyRef = useRef(false);
  const changeSeqRef = useRef(0);
  const retryCountRef = useRef(0);
  const armedRef = useRef(false);
  const mountedRef = useRef(false);
  const flushRef = useRef(null);

  const setStatus = useCallback((next) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedule = useCallback(
    (delay) => {
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (flushRef.current) void flushRef.current();
      }, delay);
    },
    [clearTimer],
  );

  const saveOnce = useCallback(async () => {
    const meta = metaRef.current;
    const snapshot = buildWorkspaceSnapshot(wsRef.current, meta);
    const key = snapshotKey(snapshot);
    if (key === lastKeyRef.current) {
      dirtyRef.current = false;
      return true;
    }

    const seqAtStart = changeSeqRef.current;
    const authToken = tokenRef.current;
    if (mountedRef.current) {
      setIsSaving(true);
      setSaveError(null);
    }

    try {
      let revision = null;

      if (projectIdRef.current) {
        try {
          revision = await createRevision(projectIdRef.current, snapshot, { token: authToken });
        } catch (err) {
          if (!(err instanceof ApiError) || err.status !== 404) throw err;
          // The project was deleted server-side; recreate it so no work is lost.
          projectIdRef.current = null;
          restoredKeyRef.current = null;
        }
      }

      if (!projectIdRef.current) {
        const project = await createProject(
          {
            name: String(meta.projectName || '').trim() || DEFAULT_PROJECT_NAME,
            buildingName: String(meta.buildingName || '').trim() || null,
            document: snapshot,
          },
          { token: authToken },
        );
        projectIdRef.current = project.id;
        restoredKeyRef.current = project.id;
        writeStoredId(storageKeyRef.current, project.id);
        revision = project.latest_revision;
        if (mountedRef.current) setProjectId(project.id);
      }

      lastKeyRef.current = key;
      retryCountRef.current = 0;
      dirtyRef.current = changeSeqRef.current !== seqAtStart;
      if (mountedRef.current) {
        setLastSaved(
          revision && revision.created_at ? new Date(revision.created_at) : new Date(snapshot.savedAt),
        );
      }
      return true;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (mountedRef.current) setSaveError(error);
      const transient = error instanceof ApiError && (error.status === 0 || error.status >= 500);
      if (transient && mountedRef.current) {
        retryCountRef.current += 1;
        schedule(Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** retryCountRef.current));
      }
      return false;
    }
  }, [schedule]);

  const flush = useCallback(() => {
    clearTimer();
    if (statusRef.current !== 'ready' || !tokenRef.current || !enabledRef.current) {
      return Promise.resolve(false);
    }
    if (inFlightRef.current) {
      // A save is running: have it loop once more so the latest state is persisted.
      queuedRef.current = true;
      return inFlightRef.current;
    }
    const run = (async () => {
      let ok = true;
      try {
        do {
          queuedRef.current = false;
          ok = await saveOnce();
        } while (queuedRef.current && ok);
      } finally {
        inFlightRef.current = null;
        if (mountedRef.current) setIsSaving(false);
      }
      return ok;
    })();
    inFlightRef.current = run;
    return run;
  }, [clearTimer, saveOnce]);
  flushRef.current = flush;

  const saveNow = useCallback(() => flush(), [flush]);

  const retryRestore = useCallback(() => {
    restoredKeyRef.current = null;
    setRestoreAttempt((n) => n + 1);
  }, []);

  // Mount / unmount bookkeeping. Declared first so mountedRef is set before other effects run.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      if (dirtyRef.current && flushRef.current) void flushRef.current();
    };
  }, [clearTimer]);

  // Restore the latest revision once per project.
  useEffect(() => {
    if (!enabled || !hasToken) return undefined;

    const explicitId = initialProjectId || null;
    const targetId = explicitId || readStoredId(storageKey) || '';
    if (statusRef.current === 'ready' && restoredKeyRef.current === targetId) return undefined;

    const controller = new AbortController();
    const { signal } = controller;
    setStatus('restoring');
    setRestoreError(null);

    const startFresh = () => {
      projectIdRef.current = null;
      restoredKeyRef.current = '';
      lastKeyRef.current = initialKeyRef.current;
      setProjectId(null);
      setStatus('ready');
    };

    (async () => {
      try {
        if (!targetId) {
          startFresh();
          return;
        }

        const project = await getProject(targetId, { token: tokenRef.current, signal });
        const latest = project.latest_revision;
        if (!latest) {
          projectIdRef.current = targetId;
          restoredKeyRef.current = targetId;
          lastKeyRef.current = initialKeyRef.current;
          setProjectId(targetId);
          setStatus('ready');
          return;
        }

        const revision = await getRevision(targetId, latest.id, {
          token: tokenRef.current,
          signal,
        });
        const snapshot = parseWorkspaceSnapshot(revision.document);
        if (signal.aborted) return;

        projectIdRef.current = targetId;
        restoredKeyRef.current = targetId;
        lastKeyRef.current = snapshotKey(snapshot);
        writeStoredId(storageKey, targetId);
        setProjectId(targetId);
        setLastSaved(new Date(revision.created_at));
        if (onRestoreRef.current) {
          onRestoreRef.current(snapshot, { projectId: targetId, revisionId: revision.id });
        }
        setStatus('ready');
      } catch (err) {
        if (signal.aborted || (err && err.name === 'AbortError')) return;
        if (err instanceof ApiError && err.status === 404 && !explicitId) {
          // Stale id in localStorage (project deleted): start a fresh project.
          writeStoredId(storageKey, null);
          startFresh();
          return;
        }
        // Never autosave over server state we failed to load.
        setRestoreError(err instanceof Error ? err : new Error(String(err)));
        setStatus('blocked');
      }
    })();

    return () => controller.abort();
  }, [enabled, hasToken, initialProjectId, storageKey, restoreAttempt, setStatus]);

  // Schedule a debounced save whenever workspace content changes.
  useEffect(() => {
    if (status !== 'ready') {
      armedRef.current = false;
      return;
    }
    if (!armedRef.current) {
      // First pass after becoming ready: not a user edit. The key comparison in
      // saveOnce makes this a no-op unless edits were made before readiness.
      armedRef.current = true;
      schedule(debounceMs);
      return;
    }
    changeSeqRef.current += 1;
    dirtyRef.current = true;
    schedule(debounceMs);
  }, [
    status,
    ws.elements,
    ws.stories,
    ws.grid,
    ws.units,
    projectName,
    buildingName,
    debounceMs,
    schedule,
  ]);

  // Flush when the tab is hidden; warn if the user leaves with unsaved changes.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current && flushRef.current) {
        void flushRef.current();
      }
    };
    const onBeforeUnload = (event) => {
      if (dirtyRef.current || inFlightRef.current) {
        event.preventDefault();
        // eslint-disable-next-line no-param-reassign
        event.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  return {
    saveNow,
    isSaving,
    lastSaved,
    saveError,
    projectId,
    isRestoring: status === 'restoring',
    restoreError,
    retryRestore,
  };
}

export default useAutoSave;

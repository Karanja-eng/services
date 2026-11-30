import { useCallback, useEffect, useRef, useState } from 'react';
import { buildWorkspaceSnapshot } from './projects';

const DEFAULT_MAX_SNAPSHOTS = 50;
const DEFAULT_COMMIT_DELAY_MS = 400;
const APPLY_GUARD_MS = 50;

// Workspace state is treated as immutable, so content equality is reference equality.
const captureContent = (source) => ({
  elements: source.elements,
  stories: source.stories,
  grid: source.grid,
  units: source.units,
});

const sameContent = (a, b) =>
  a.elements === b.elements &&
  a.stories === b.stories &&
  a.grid === b.grid &&
  a.units === b.units;

function pushCapped(stack, entry, max) {
  stack.push(entry);
  if (stack.length > max) stack.splice(0, stack.length - max);
}

/**
 * Undo/redo for workspace content (elements, stories, grid, units).
 *
 * Changes are coalesced: a burst of edits (e.g. a drag) that settles for
 * `commitDelayMs` becomes a single undo step. At most `maxSnapshots` steps are kept.
 *
 * `applySnapshot` receives a full `fundi.workspace/1` snapshot and must set the
 * workspace state to exactly that content. Project/building names in the snapshot
 * are always the current ones, so undo never renames the project.
 *
 * After restoring a saved revision, call `reset(snapshot)` so the restore itself
 * is not an undoable step.
 */
export function useWorkspaceHistory({
  ws,
  applySnapshot,
  projectName = '',
  buildingName = '',
  maxSnapshots = DEFAULT_MAX_SNAPSHOTS,
  commitDelayMs = DEFAULT_COMMIT_DELAY_MS,
  enabled = true,
}) {
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const applyRef = useRef(applySnapshot);
  applyRef.current = applySnapshot;
  const metaRef = useRef({ projectName, buildingName });
  metaRef.current = { projectName, buildingName };
  const maxRef = useRef(DEFAULT_MAX_SNAPSHOTS);
  maxRef.current = Math.max(1, Math.floor(maxSnapshots) || 1);

  const presentRef = useRef(null);
  if (presentRef.current === null) presentRef.current = captureContent(ws);
  const pastRef = useRef([]);
  const futureRef = useRef([]);
  const pendingBaseRef = useRef(null);
  const timerRef = useRef(null);
  const guardRef = useRef(false);
  const guardTimerRef = useRef(null);

  const [flags, setFlags] = useState({ canUndo: false, canRedo: false });

  const syncFlags = useCallback(() => {
    const canUndo = pastRef.current.length > 0 || pendingBaseRef.current !== null;
    const canRedo = futureRef.current.length > 0;
    setFlags((prev) =>
      prev.canUndo === canUndo && prev.canRedo === canRedo ? prev : { canUndo, canRedo },
    );
  }, []);

  const raiseGuard = useCallback(() => {
    guardRef.current = true;
    if (guardTimerRef.current !== null) clearTimeout(guardTimerRef.current);
    guardTimerRef.current = setTimeout(() => {
      guardRef.current = false;
      guardTimerRef.current = null;
    }, APPLY_GUARD_MS);
  }, []);

  const commit = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const base = pendingBaseRef.current;
    if (base === null) return;
    pendingBaseRef.current = null;

    const current = captureContent(wsRef.current);
    if (sameContent(base, current)) {
      syncFlags();
      return;
    }
    pushCapped(pastRef.current, base, maxRef.current);
    futureRef.current = [];
    presentRef.current = current;
    syncFlags();
  }, [syncFlags]);

  const apply = useCallback(
    (entry) => {
      presentRef.current = entry;
      raiseGuard();
      if (applyRef.current) {
        applyRef.current(buildWorkspaceSnapshot(entry, metaRef.current));
      }
    },
    [raiseGuard],
  );

  const undo = useCallback(() => {
    commit(); // fold any in-progress burst into the stack first
    const target = pastRef.current.pop();
    if (!target) {
      syncFlags();
      return false;
    }
    pushCapped(futureRef.current, presentRef.current, maxRef.current);
    apply(target);
    syncFlags();
    return true;
  }, [apply, commit, syncFlags]);

  const redo = useCallback(() => {
    const target = futureRef.current.pop();
    if (!target) {
      syncFlags();
      return false;
    }
    pushCapped(pastRef.current, presentRef.current, maxRef.current);
    apply(target);
    syncFlags();
    return true;
  }, [apply, syncFlags]);

  const reset = useCallback(
    (snapshot) => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingBaseRef.current = null;
      pastRef.current = [];
      futureRef.current = [];
      presentRef.current = captureContent(snapshot || wsRef.current);
      // The workspace update that follows a reset is adopted, not recorded.
      raiseGuard();
      syncFlags();
    },
    [raiseGuard, syncFlags],
  );

  // Record workspace changes.
  useEffect(() => {
    if (!enabled) return;
    const present = presentRef.current;
    if (sameContent(present, ws)) return;

    if (guardRef.current) {
      presentRef.current = captureContent(ws);
      return;
    }

    if (pendingBaseRef.current === null) {
      pendingBaseRef.current = present;
      futureRef.current = []; // a new edit invalidates redo
      syncFlags();
    }
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(commit, commitDelayMs);
  }, [enabled, ws.elements, ws.stories, ws.grid, ws.units, commitDelayMs, commit, syncFlags]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      if (guardTimerRef.current !== null) clearTimeout(guardTimerRef.current);
    },
    [],
  );

  return {
    undo,
    redo,
    canUndo: flags.canUndo,
    canRedo: flags.canRedo,
    reset,
  };
}

export default useWorkspaceHistory;

import { useCallback, useSyncExternalStore } from 'react';
import { useDispatch, useSelector } from 'react-redux';

export type BIMViewType =
  | 'floor_plan'
  | 'section'
  | 'elevation'
  | 'interior_elevation'
  | 'detail'
  | 'layout'
  | '3d';

export type BIMEngine = 'mlightcad' | 'thatopen';

export interface BIMNavigatorRootState {
  bimNavigator: {
    activeView: BIMViewType;
    activeStoreyId: string | null;
  };
}

export const engineForView = (view: BIMViewType): BIMEngine =>
  view === '3d' ? 'thatopen' : 'mlightcad';

interface CanvasStatus {
  isReady: boolean;
  /** Bumped when the owning controller unmounts, so a waiting one can claim. */
  releases: number;
}

const INITIAL: CanvasStatus = { isReady: false, releases: 0 };
let status = INITIAL;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getStatus = (): CanvasStatus => status;

export function setBIMCanvasStatus(patch: Partial<CanvasStatus>): void {
  status = { ...status, ...patch };
  listeners.forEach((listener) => listener());
}

export function resetBIMCanvasStatus(): void {
  status = INITIAL;
  listeners.forEach((listener) => listener());
}

export function useBIMCanvasStatus(): CanvasStatus {
  return useSyncExternalStore(subscribe, getStatus, getStatus);
}

export function useBIMCanvas(): {
  activeEngine: BIMEngine;
  switchView: (view: BIMViewType) => void;
  isReady: boolean;
} {
  const dispatch = useDispatch();
  const activeView = useSelector((s: BIMNavigatorRootState) => s.bimNavigator.activeView);
  const { isReady } = useBIMCanvasStatus();

  const switchView = useCallback(
    (view: BIMViewType) => {
      dispatch({ type: 'bimNavigator/setActiveView', payload: view });
    },
    [dispatch],
  );

  return { activeEngine: engineForView(activeView), switchView, isReady };
}

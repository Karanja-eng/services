/**
 * Plain Redux-compatible reducer and actions (no toolkit dependency).
 * A Redux store satisfies DetailsStore. If you use combineReducers, mount
 * detailsReducer and adapt the selectors in this one file.
 */
import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { DetailsApi } from './api';
import type { BoundingBox, Detail, DetailScale, Markup, Note, ServerDetail, SourceView } from './types';

export interface DetailsState {
  projectName: string;
  views: Record<string, SourceView>;
  byId: Record<string, Detail>;
  order: string[];
  activeId: string | null;
  nextNumber: number;
}

export const initialState = (projectName = '', views: SourceView[] = []): DetailsState => ({
  projectName,
  views: Object.fromEntries(views.map((v) => [v.id, v])),
  byId: {}, order: [], activeId: null, nextNumber: 1,
});

export const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const createDetail = (sourceViewId: string, region: BoundingBox, scale: DetailScale) =>
  ({ type: 'details/create' as const, id: newId('detail'), sourceViewId, region, scale });
export const openDetail = (id: string | null) => ({ type: 'details/open' as const, id });
export const addMarkup = (id: string, markup: Markup) => ({ type: 'details/addMarkup' as const, id, markup });
export const undoMarkup = (id: string) => ({ type: 'details/undoMarkup' as const, id });
export const detailSynced = (id: string, server: ServerDetail) => ({ type: 'details/synced' as const, id, server });
export const rulesApplied = (id: string, notes: Note[], warnings: string[]) =>
  ({ type: 'details/rules' as const, id, notes, warnings });
export const detailFailed = (id: string, error: string) => ({ type: 'details/failed' as const, id, error });

export type DetailsAction = ReturnType<
  | typeof createDetail | typeof openDetail | typeof addMarkup | typeof undoMarkup
  | typeof detailSynced | typeof rulesApplied | typeof detailFailed
>;

export function detailsReducer(state: DetailsState = initialState(), action: DetailsAction): DetailsState {
  const patch = (id: string, fn: (d: Detail) => Partial<Detail>): DetailsState => {
    const d = state.byId[id];
    return d ? { ...state, byId: { ...state.byId, [id]: { ...d, ...fn(d) } } } : state;
  };
  switch (action.type) {
    case 'details/create': {
      const { id, sourceViewId, region, scale } = action;
      const detail: Detail = {
        id, sourceViewId, region, scale, number: state.nextNumber,
        markup: [], ruleNotes: [], warnings: [],
      };
      return {
        ...state,
        byId: { ...state.byId, [id]: detail },
        order: [...state.order, id],
        nextNumber: state.nextNumber + 1,
      };
    }
    case 'details/open': return { ...state, activeId: action.id };
    case 'details/addMarkup': return patch(action.id, (d) => ({ markup: [...d.markup, action.markup] }));
    case 'details/undoMarkup': return patch(action.id, (d) => ({ markup: d.markup.slice(0, -1) }));
    case 'details/synced': {
      // The server's number is authoritative.
      const next = patch(action.id, () => ({ server: action.server, number: action.server.number, error: undefined }));
      return { ...next, nextNumber: Math.max(next.nextNumber, action.server.number + 1) };
    }
    case 'details/rules': return patch(action.id, () => ({ ruleNotes: action.notes, warnings: action.warnings, error: undefined }));
    case 'details/failed': return patch(action.id, () => ({ error: action.error }));
    default: return state;
  }
}

export interface DetailsStore {
  getState(): DetailsState;
  subscribe(listener: () => void): () => void;
  dispatch(action: DetailsAction): unknown;
}

interface Ctx { store: DetailsStore; api?: DetailsApi; projectId: string }
const DetailsContext = createContext<Ctx | null>(null);

export function DetailsProvider({ children, ...value }: Ctx & { children?: ReactNode }) {
  return createElement(DetailsContext.Provider, { value }, children);
}

export function useDetails(): Ctx {
  const ctx = useContext(DetailsContext);
  if (!ctx) throw new Error('DetailsProvider is missing');
  return ctx;
}

/** Selector must return a stored reference or a primitive, never a new object. */
export function useDetailsSelector<T>(select: (s: DetailsState) => T): T {
  const { store } = useDetails();
  return useSyncExternalStore(store.subscribe, () => select(store.getState()));
}

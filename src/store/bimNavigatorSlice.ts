import { createSelector, createSlice, nanoid, PayloadAction } from '@reduxjs/toolkit';
import type { BIMActiveView, BIMView, BIMViewType, Storey } from '../types/bim';

export interface BIMNavigatorState {
  storeys: Storey[];
  views: BIMView[];
  activeView: BIMActiveView | null;
}

export interface BIMNavigatorRootState {
  bimNavigator: BIMNavigatorState;
}

export const NAVIGATOR_GROUPS: ReadonlyArray<{ type: BIMViewType; label: string }> = [
  { type: 'floor_plan', label: 'Floors' },
  { type: 'section', label: 'Sections' },
  { type: 'elevation', label: 'Elevations' },
  { type: 'interior_elevation', label: 'Interior Elevations' },
  { type: '3d', label: '3D Views' },
  { type: 'detail', label: 'Details' },
  { type: 'layout', label: 'Layouts' },
];

/** 0 -> "+0.000", -3000 -> "-3.000", 3150 -> "+3.150" (metres, 3 dp). */
export const formatElevationMm = (mm: number): string =>
  `${mm < 0 ? '-' : '+'}${(Math.abs(mm) / 1000).toFixed(3)}`;

/** "GF" + 0 -> "GF +0.000" */
export const formatStoreyLabel = (label: string, elevationMm: number): string =>
  `${label} ${formatElevationMm(elevationMm)}`;

const toActive = (v: BIMView): BIMActiveView => ({
  type: v.type,
  id: v.id,
  storeyId: v.storeyId ?? null,
});

const initialState: BIMNavigatorState = {
  storeys: [
    { id: 'st-b1', label: 'B1', elevation_mm: -3000 },
    { id: 'st-gf', label: 'GF', elevation_mm: 0 },
    { id: 'st-1f', label: '1F', elevation_mm: 3000 },
  ],
  views: [
    { id: 'fp-b1', type: 'floor_plan', label: 'B1', storeyId: 'st-b1' },
    { id: 'fp-gf', type: 'floor_plan', label: 'GF', storeyId: 'st-gf' },
    { id: 'fp-1f', type: 'floor_plan', label: '1F', storeyId: 'st-1f' },
    { id: 'sec-aa', type: 'section', label: 'Section A-A' },
    { id: 'sec-bb', type: 'section', label: 'Section B-B' },
    { id: 'elev-n', type: 'elevation', label: 'North', elevation: 'north' },
    { id: 'elev-s', type: 'elevation', label: 'South', elevation: 'south' },
    { id: 'elev-e', type: 'elevation', label: 'East', elevation: 'east' },
    { id: 'elev-w', type: 'elevation', label: 'West', elevation: 'west' },
    { id: 'ie-1', type: 'interior_elevation', label: 'Interior Elevation 1', storeyId: 'st-gf' },
    { id: '3d-persp', type: '3d', label: 'Perspective' },
    { id: '3d-axon', type: '3d', label: 'Axonometric' },
    { id: 'det-1', type: 'detail', label: 'Detail 1' },
    { id: 'lay-1', type: 'layout', label: 'Sheet A-101', sheetId: 'sheet-a101' },
  ],
  activeView: { type: 'floor_plan', id: 'fp-gf', storeyId: 'st-gf' },
};

const bimNavigatorSlice = createSlice({
  name: 'bimNavigator',
  initialState,
  reducers: {
    setActiveView(state, action: PayloadAction<BIMActiveView>) {
      state.activeView = action.payload;
    },

    setNavigatorData(state, action: PayloadAction<{ storeys: Storey[]; views: BIMView[] }>) {
      state.storeys = action.payload.storeys;
      state.views = action.payload.views;
      const stillValid =
        state.activeView && action.payload.views.some((v) => v.id === state.activeView!.id);
      if (!stillValid) {
        state.activeView = action.payload.views[0] ? toActive(action.payload.views[0]) : null;
      }
    },

    renameView(state, action: PayloadAction<{ id: string; label: string }>) {
      const label = action.payload.label.trim();
      if (!label) return;
      const view = state.views.find((v) => v.id === action.payload.id);
      if (!view) return;
      view.label = label;
      if (view.type === 'floor_plan' && view.storeyId) {
        const storey = state.storeys.find((s) => s.id === view.storeyId);
        if (storey) storey.label = label;
      }
    },

    duplicateView: {
      reducer(
        state,
        action: PayloadAction<{ id: string; newId: string; newStoreyId: string }>,
      ) {
        const { id, newId, newStoreyId } = action.payload;
        const idx = state.views.findIndex((v) => v.id === id);
        if (idx < 0) return;
        const src = state.views[idx];
        const label = `${src.label} Copy`;
        const copy: BIMView = { ...src, id: newId, label };
        if (src.type === 'floor_plan' && src.storeyId) {
          const storey = state.storeys.find((s) => s.id === src.storeyId);
          if (storey) {
            state.storeys.push({ ...storey, id: newStoreyId, label });
            copy.storeyId = newStoreyId;
          }
        }
        state.views.splice(idx + 1, 0, copy);
      },
      prepare: (id: string) => ({
        payload: { id, newId: nanoid(), newStoreyId: nanoid() },
      }),
    },

    deleteView(state, action: PayloadAction<string>) {
      const id = action.payload;
      const idx = state.views.findIndex((v) => v.id === id);
      if (idx < 0) return;
      const removed = state.views[idx];

      let fallback: BIMView | undefined;
      if (state.activeView?.id === id) {
        const siblings = state.views.filter((v) => v.type === removed.type);
        const sIdx = siblings.findIndex((v) => v.id === id);
        fallback = siblings[sIdx + 1] ?? siblings[sIdx - 1];
        if (!fallback) fallback = state.views.find((v) => v.id !== id);
      }

      state.views.splice(idx, 1);
      if (removed.type === 'floor_plan' && removed.storeyId) {
        state.storeys = state.storeys.filter((s) => s.id !== removed.storeyId);
      }
      if (state.activeView?.id === id) {
        state.activeView = fallback ? toActive(fallback) : null;
      }
    },

    /** Reorder within the same group only; ignored across groups. */
    reorderViews(state, action: PayloadAction<{ fromId: string; toId: string }>) {
      const { fromId, toId } = action.payload;
      if (fromId === toId) return;
      const from = state.views.findIndex((v) => v.id === fromId);
      const to = state.views.findIndex((v) => v.id === toId);
      if (from < 0 || to < 0) return;
      if (state.views[from].type !== state.views[to].type) return;
      const [moved] = state.views.splice(from, 1);
      state.views.splice(to, 0, moved);
    },
  },
});

export const {
  setActiveView,
  setNavigatorData,
  renameView,
  duplicateView,
  deleteView,
  reorderViews,
} = bimNavigatorSlice.actions;

export const selectNavigator = (state: BIMNavigatorRootState) => state.bimNavigator;

export const selectActiveView = (state: BIMNavigatorRootState) => state.bimNavigator.activeView;

/** e.g. ["Floors", "GF +0.000"] or ["Sections", "Section A-A"] */
export const selectBreadcrumb = createSelector([selectNavigator], (nav): string[] => {
  if (!nav.activeView) return [];
  const view = nav.views.find((v) => v.id === nav.activeView!.id);
  if (!view) return [];
  const group = NAVIGATOR_GROUPS.find((g) => g.type === view.type);
  const storey =
    view.type === 'floor_plan' ? nav.storeys.find((s) => s.id === view.storeyId) : undefined;
  return [
    group ? group.label : view.type,
    storey ? formatStoreyLabel(view.label, storey.elevation_mm) : view.label,
  ];
});

export const bimNavigatorReducer = bimNavigatorSlice.reducer;
export default bimNavigatorReducer;

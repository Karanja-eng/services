import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type AuthorToolId =
  | 'select'
  | 'wall'
  | 'door'
  | 'window'
  | 'column'
  | 'beam'
  | 'slab'
  | 'room'
  | 'dimension'
  | 'text';

/** Tool id -> MLightCAD draw mode string. */
export const TOOL_DRAW_MODES: Record<AuthorToolId, string> = {
  select: 'select',
  wall: 'wall',
  door: 'opening_door',
  window: 'opening_window',
  column: 'column',
  beam: 'beam',
  slab: 'slab',
  room: 'room',
  dimension: 'dimension',
  text: 'text',
};

export type SyncStatus = 'idle' | 'pending' | 'syncing' | 'error';

export interface BIMAuthorState {
  activeTool: AuthorToolId;
  syncStatus: SyncStatus;
  pendingCount: number;
  lastSyncedAt: number | null;
  lastError: string | null;
}

export const initialBIMAuthorState: BIMAuthorState = {
  activeTool: 'select',
  syncStatus: 'idle',
  pendingCount: 0,
  lastSyncedAt: null,
  lastError: null,
};

const bimAuthorSlice = createSlice({
  name: 'bimAuthor',
  initialState: initialBIMAuthorState,
  reducers: {
    setActiveTool(state, action: PayloadAction<AuthorToolId>) {
      state.activeTool = action.payload;
    },
    syncQueued(state, action: PayloadAction<number>) {
      state.pendingCount = action.payload;
      if (state.syncStatus !== 'syncing') {
        state.syncStatus = action.payload > 0 ? 'pending' : 'idle';
      }
    },
    syncStarted(state) {
      state.syncStatus = 'syncing';
      state.lastError = null;
    },
    syncSucceeded(state, action: PayloadAction<number>) {
      state.syncStatus = state.pendingCount > 0 ? 'pending' : 'idle';
      state.lastSyncedAt = action.payload;
      state.lastError = null;
    },
    syncFailed(state, action: PayloadAction<string>) {
      state.syncStatus = 'error';
      state.lastError = action.payload;
    },
  },
});

export const { setActiveTool, syncQueued, syncStarted, syncSucceeded, syncFailed } =
  bimAuthorSlice.actions;

export const selectActiveTool = (s: { bimAuthor: BIMAuthorState }) => s.bimAuthor.activeTool;
export const selectSyncStatus = (s: { bimAuthor: BIMAuthorState }) => s.bimAuthor.syncStatus;

export default bimAuthorSlice.reducer;

import { createAction } from '@reduxjs/toolkit';

export interface EngineeringModelSyncedPayload {
  projectId: string;
  storeyId: string;
  updatedViews: string[];
  bomDelta: Record<string, Record<string, number>>;
}

export interface ManifestRefreshRequestedPayload {
  projectId: string;
  viewIds: string[];
}

/** Handled by the engineeringModel slice (extraReducers). */
export const engineeringModelSynced = createAction<EngineeringModelSyncedPayload>(
  'engineeringModel/synced'
);

/** Handled by bimNavigatorSlice (extraReducers); re-fetches the view manifest so the Navigator tree re-renders. */
export const manifestRefreshRequested = createAction<ManifestRefreshRequestedPayload>(
  'bimNavigator/manifestRefreshRequested'
);

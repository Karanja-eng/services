import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type RenderMode = 'realistic' | 'wireframe' | 'xray';
export type Projection = 'Perspective' | 'Orthographic';

export interface BimViewState {
  ifcPath: string | null;
  isolatedStoreyId: string | null;
  renderMode: RenderMode;
  projection: Projection;
}

const initialState: BimViewState = {
  ifcPath: null,
  isolatedStoreyId: null,
  renderMode: 'realistic',
  projection: 'Perspective',
};

const slice = createSlice({
  name: 'bimView',
  initialState,
  reducers: {
    /** Dispatch with the ifc_path returned by bim_import. */
    setIfcPath(state, action: PayloadAction<string>) {
      if (state.ifcPath !== action.payload) state.isolatedStoreyId = null;
      state.ifcPath = action.payload;
    },
    /** storeyId is the IfcBuildingStorey GlobalId. */
    isolateStorey(state, action: PayloadAction<string>) {
      state.isolatedStoreyId = action.payload;
    },
    showAllStoreys(state) {
      state.isolatedStoreyId = null;
    },
    setRenderMode(state, action: PayloadAction<RenderMode>) {
      state.renderMode = action.payload;
    },
    setProjection(state, action: PayloadAction<Projection>) {
      state.projection = action.payload;
    },
  },
});

export const { setIfcPath, isolateStorey, showAllStoreys, setRenderMode, setProjection } = slice.actions;
export default slice.reducer;

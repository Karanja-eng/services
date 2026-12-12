import { configureStore } from '@reduxjs/toolkit';
import bimNavigatorReducer from './bimNavigatorSlice';
import bimAuthorReducer from './bimAuthorSlice';
import bimViewReducer from './bimViewSlice';
import layoutReducer from './layoutSlice';

export const store = configureStore({
  reducer: {
    bimNavigator: bimNavigatorReducer,
    bimAuthor: bimAuthorReducer,
    bimView: bimViewReducer,
    layout: layoutReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

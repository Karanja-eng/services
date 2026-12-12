import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import {
  Frame, SheetSize, ViewRef, defaultScale, placeRect, scaleForFrame, scalesFor, sizeAtScale, snap,
} from '../components/BIM/Layout/layoutGeometry';

export interface Sheet {
  id: string;
  number: number;
  size: SheetSize;
  title: string;
  date: string; // ISO yyyy-mm-dd, fixed at creation
  revision: string;
  frames: Frame[];
}
export interface LayoutState { sheets: Sheet[]; nextNumber: number; error: string | null }
const initialState: LayoutState = { sheets: [], nextNumber: 1, error: null };

const NO_ROOM = 'That view does not fit on this sheet. Use a larger sheet or a smaller scale.';

const slice = createSlice({
  name: 'layout',
  initialState,
  reducers: {
    addSheet(s, a: PayloadAction<{ id: string; size: SheetSize; date: string; title?: string }>) {
      const { id, size, date, title } = a.payload;
      // Numbers are never reused, so an issued drawing number stays unique.
      s.sheets.push({ id, size, date, number: s.nextNumber++, title: title ?? 'GENERAL ARRANGEMENT', revision: 'A', frames: [] });
    },
    updateSheet(s, a: PayloadAction<{ id: string; title?: string; revision?: string }>) {
      const sh = s.sheets.find((x) => x.id === a.payload.id);
      if (sh) Object.assign(sh, a.payload);
    },
    setSheetSize(s, a: PayloadAction<{ id: string; size: SheetSize }>) {
      const sh = s.sheets.find((x) => x.id === a.payload.id);
      if (!sh) return;
      const moved = sh.frames.map((f) => {
        const r = placeRect(a.payload.size, f);
        return r && { ...f, ...r };
      });
      if (moved.some((f) => !f)) { s.error = NO_ROOM; return; }
      sh.size = a.payload.size;
      sh.frames = moved as Frame[];
      s.error = null;
    },
    placeView(s, a: PayloadAction<{ sheetId: string; frameId: string; view: ViewRef; x: number; y: number }>) {
      const { sheetId, frameId, view, x, y } = a.payload;
      const sh = s.sheets.find((v) => v.id === sheetId);
      if (!sh) return;
      // Start at the default scale; step to a smaller drawing only if it cannot fit.
      for (const scale of scalesFor(view.viewType).filter((n) => n >= defaultScale(view.viewType))) {
        const r = placeRect(sh.size, { x, y, ...sizeAtScale(view.extent, scale) });
        if (r) { sh.frames.push({ ...view, ...r, id: frameId, scale }); s.error = null; return; }
      }
      s.error = NO_ROOM;
    },
    moveFrame(s, a: PayloadAction<{ sheetId: string; frameId: string; x: number; y: number }>) {
      const sh = s.sheets.find((v) => v.id === a.payload.sheetId);
      const f = sh?.frames.find((v) => v.id === a.payload.frameId);
      if (!sh || !f) return;
      const r = placeRect(sh.size, { x: a.payload.x, y: a.payload.y, w: f.w, h: f.h });
      if (r) Object.assign(f, r);
    },
    resizeFrame(s, a: PayloadAction<{ sheetId: string; frameId: string; w: number; h: number }>) {
      const sh = s.sheets.find((v) => v.id === a.payload.sheetId);
      const f = sh?.frames.find((v) => v.id === a.payload.frameId);
      if (!sh || !f) return;
      let w = snap(a.payload.w), h = snap(a.payload.h);
      let scale = scaleForFrame(f, w, h);
      if (scale === null) { // smaller than the smallest scale: stop there
        const all = scalesFor(f.viewType);
        scale = all[all.length - 1];
        const min = sizeAtScale(f.extent, scale);
        w = Math.max(w, min.w); h = Math.max(h, min.h);
      }
      const r = placeRect(sh.size, { x: f.x, y: f.y, w, h });
      if (r) { Object.assign(f, r, { scale }); s.error = null; } else s.error = NO_ROOM;
    },
    setFrameScale(s, a: PayloadAction<{ sheetId: string; frameId: string; scale: number }>) {
      const sh = s.sheets.find((v) => v.id === a.payload.sheetId);
      const f = sh?.frames.find((v) => v.id === a.payload.frameId);
      if (!sh || !f) return;
      const r = placeRect(sh.size, { x: f.x, y: f.y, ...sizeAtScale(f.extent, a.payload.scale) });
      if (r) { Object.assign(f, r, { scale: a.payload.scale }); s.error = null; } else s.error = NO_ROOM;
    },
    removeFrame(s, a: PayloadAction<{ sheetId: string; frameId: string }>) {
      const sh = s.sheets.find((v) => v.id === a.payload.sheetId);
      if (sh) sh.frames = sh.frames.filter((f) => f.id !== a.payload.frameId);
    },
  },
});

export const {
  addSheet, updateSheet, setSheetSize, placeView, moveFrame, resizeFrame, setFrameScale, removeFrame,
} = slice.actions;
export default slice.reducer;

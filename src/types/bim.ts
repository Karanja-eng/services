// ---- BIM Navigator types: append to existing src/types/bim.ts ----

export type BIMViewType =
  | 'floor_plan'
  | 'section'
  | 'elevation'
  | 'interior_elevation'
  | '3d'
  | 'detail'
  | 'layout';

export interface Storey {
  id: string;
  label: string;
  elevation_mm: number;
}

export interface BIMView {
  id: string;
  type: BIMViewType;
  label: string;
  storeyId?: string;
  elevation?: string;
  sheetId?: string;
}

export interface BIMActiveView {
  type: BIMViewType;
  id: string;
  storeyId: string | null;
}

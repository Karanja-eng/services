export type Face = 'N' | 'E' | 'S' | 'W';
export type Point = [number, number];

export interface RoomRef {
  id: string;
  name: string;
  storeyId: string;
  code?: string; // e.g. "BED1"; derived from the name when absent
}

export interface ElevationEntity {
  type: 'line' | 'polyline' | 'hatch';
  layer: string;
  points: Point[];
  closed: boolean;
  pattern: string | null;
  holes: Point[][];
  source_id: string | null;
}

export interface FinishAnnotation {
  text: string;
  finish_type: string;
  hatch_pattern: string | null;
  anchor: Point;
  text_position: Point;
}

export interface ElevationOpening {
  id: string;
  kind: 'door' | 'window';
  u_mm: number;
  sill_mm: number;
  width_mm: number;
  height_mm: number;
}

export interface InteriorElevation {
  entities: ElevationEntity[];
  finish_annotations: FinishAnnotation[];
  room_name: string;
  face_label: string;
  width_mm: number;
  ceiling_height_mm: number;
  openings: ElevationOpening[];
}

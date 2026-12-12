/** Model coordinates: millimetres in the source view's 2D plane, y up. */
export interface BoundingBox { minX: number; minY: number; maxX: number; maxY: number }
export type Point = [number, number];
export type DetailScale = 5 | 10 | 20 | 50; // denominator: 10 means 1:10
export const DETAIL_SCALES: DetailScale[] = [5, 10, 20, 50];
export type ViewType = 'plan' | 'section' | 'elevation';

export interface ViewEntity {
  id: string;
  kind: 'line' | 'polyline' | 'circle';
  points: Point[]; // circle: [centre]
  radius?: number;
  closed?: boolean;
  layer?: string;
  category?: string; // 'wall' | 'rebar' | ...
  material_type?: string | null;
  properties?: Record<string, unknown>; // always real-world values (mm)
}

export interface SourceView { id: string; name: string; type: ViewType; entities: ViewEntity[] }

/** All markup points are paper mm, y up, origin at the region's lower-left. */
export type Markup =
  | { id: string; type: 'text'; at: Point; text: string }
  | { id: string; type: 'annotation'; at: Point; labelAt: Point; text: string }
  | { id: string; type: 'dimension'; from: Point; to: Point }
  | { id: string; type: 'hatch'; from: Point; to: Point };

export interface Note { point: Point; text: string }
export interface AutoDimension { start: Point; end: Point; value_mm: number; cut_by_region: boolean }

export interface ServerDetail {
  detail_id: string;
  number: number;
  entities: ViewEntity[]; // paper mm
  dimensions: AutoDimension[];
  leader_notes: Note[];
  label_suggestions: string[];
}

export interface Detail {
  id: string; // client id, stable for the Navigator
  number: number;
  sourceViewId: string;
  region: BoundingBox;
  scale: DetailScale;
  markup: Markup[];
  server?: ServerDetail;
  ruleNotes: Note[];
  warnings: string[];
  error?: string;
}

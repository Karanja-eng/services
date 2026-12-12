export type MarkupType = 'pin' | 'cloud' | 'arrow' | 'stamp';
/** 'auto' = touch gestures (tap=pin, long-press=stamp picker, two-finger drag=cloud). 'none' = pass-through (pan/zoom the view). */
export type MarkupTool = 'none' | 'auto' | 'pin' | 'cloud' | 'arrow' | 'stamp' | 'erase';

export const STAMPS = ['APPROVED', 'REVISION REQUIRED', 'FOR INFORMATION'] as const;

export interface Markup {
  id: string;
  project_id: string;
  view_id: string;
  type: MarkupType;
  geometry: string; // SVG path `d`; pin/stamp = "M x y", arrow = "M x y L x y", cloud = scalloped arcs
  text?: string | null;
  colour: string;
  author: string;
  timestamp: string; // ISO
  resolved: boolean;
  resolved_by?: string | null;
  resolved_at?: string | null;
}

export type NewMarkup = Pick<Markup, 'type' | 'geometry' | 'colour'> & { text?: string };

/** World-space rectangle currently shown by the underlying view (drawing units). */
export interface ViewBox { x: number; y: number; w: number; h: number }

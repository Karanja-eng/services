export interface CutPlane {
  axis: 'x' | 'y';
  offset_mm: number;
  /** side of the plane the viewer looks towards (+1 = increasing x/y). Default 1. */
  direction?: 1 | -1;
  /** finite length of the section line along the plane, [min,max] in mm. Optional. */
  extent_mm?: [number, number];
}

export interface Section {
  id: string;
  /** Navigator label, e.g. "A-A". */
  label: string;
  cut_plane: CutPlane;
}

export interface SectionBounds {
  min_u: number;
  min_v: number;
  max_u: number;
  max_v: number;
}

export interface CutSectionResponse {
  cut_entities: Record<string, unknown>[];
  elevation_entities: Record<string, unknown>[];
  bounds: SectionBounds | null;
  skipped?: { id: unknown; reason: string }[];
  warnings?: string[];
}

export const SECTION_MARKER_LAYER = 'SECTION_MARKERS';
export const SECTION_PREVIEW_LAYER = 'SECTION_PREVIEW';
export const sectionLayerName = (sectionId: string) => `SECTION_CUT_${sectionId}`;

/** "A-A" -> "SECTION A-A" (tolerates labels that already carry the prefix). */
export function displayLabel(label: string): string {
  return `SECTION ${label.replace(/^\s*section\s+/i, '').trim()}`;
}

/** "A-A" -> "A" (the letter drawn at both ends of the section line). */
export function endLetter(label: string): string {
  return label.replace(/^\s*section\s+/i, '').split('-')[0].trim();
}

const letters = (n: number): string => {
  // 0->A ... 25->Z, 26->AA ...
  let s = '';
  let i = n;
  do {
    s = String.fromCharCode(65 + (i % 26)) + s;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return s;
};

/** Next unused label: A-A, B-B, ... Z-Z, AA-AA ... */
export function nextSectionLabel(existing: string[]): string {
  const used = new Set(existing.map((l) => endLetter(l).toUpperCase()));
  for (let n = 0; ; n++) {
    const l = letters(n);
    if (!used.has(l)) return `${l}-${l}`;
  }
}

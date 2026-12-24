export type Unit = 'nr' | 'm' | 'm2' | 'm3' | 'kg' | 't';
export type Actor = 'user' | 'agent';
/** A timesing factor; an array is a sum ("dotting on"). */
export type Factor = number | number[];

export interface Desc {
  bill: string;
  section: string;
  text: string;
  unit: Unit;
  /** kg per nr/m/m2/m3 of the squared dimension. Required for kg and t. */
  unitWeight?: number;
}

export type Source =
  | { kind: 'manual' }
  /** hash = BIM content the line is based on; seen = content at the last sync. */
  | { kind: 'bim'; elementIds: string[]; ruleVersion: string; hash?: string; seen?: string };

export interface LineContent {
  timesing: Factor[];
  /** 0 to 3 entries. A string is an expression over waste names. */
  dims: (number | string)[];
  /** More than one entry is an "&" line. 'ditto' repeats the line above. */
  descriptions: Desc[] | 'ditto';
  ddt?: boolean;
}

export interface DimLine extends LineContent {
  id: string;
  source: Source;
  edited: boolean;
  stale: boolean;
}

export interface BimLine extends LineContent {
  id: string;
  elementIds: string[];
  ruleVersion: string;
}

export interface State {
  lines: DimLine[];
  wastes: Record<string, string>;
  /** Item key to rate in integer cents. */
  rates: Record<string, number>;
  /** BIM line ids deleted by hand, so a re-sync cannot bring them back. */
  deletedBim: string[];
}

export type Command =
  | { type: 'addLine'; line: LineContent & { id: string; source?: Source }; afterId?: string }
  | { type: 'editLine'; id: string; patch: Partial<LineContent> }
  | { type: 'deleteLine'; id: string }
  | { type: 'confirmLine'; id: string }
  | { type: 'setWaste'; name: string; expr: string }
  | { type: 'setRate'; key: string; cents: number | null }
  /** `lines` must be the complete BIM take-off, not a delta. */
  | { type: 'syncBim'; lines: BimLine[] }
  | { type: 'undo' };

export interface Change<T> { id: string; before?: T; after?: T }

export interface Diff {
  lines: Change<DimLine>[];
  wastes: Change<string>[];
  rates: Change<number>[];
  quantities: Change<number>[];
}

export interface Proposal { id: string; commands: Command[]; diff: Diff }

export interface LogEntry { actor: Actor; commands: Command[]; proposalId?: string }

export interface Rounding {
  dimension: number;
  squaring: number;
  billed: Record<Unit, number>;
}

export const DEFAULT_ROUNDING: Rounding = {
  dimension: 2,
  squaring: 2,
  billed: { nr: 0, m: 2, m2: 2, m3: 2, kg: 2, t: 3 },
};

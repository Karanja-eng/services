import { abstract } from './abstract';
import { buildBoq, DEFAULT_BOQ } from './boq';
import type { Store } from './commands';
import type { Command, LineContent } from './types';

export interface Schema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: false;
  items?: Schema;
  enum?: string[];
  anyOf?: Schema[];
  maxItems?: number;
  minimum?: number;
}

const obj = (properties: Record<string, Schema>, required: string[] = []): Schema =>
  ({ type: 'object', properties, required, additionalProperties: false });
const str: Schema = { type: 'string' };
const num: Schema = { type: 'number', minimum: 0 };
const list = (items: Schema, maxItems?: number): Schema => ({ type: 'array', items, maxItems });

const desc = obj(
  { bill: str, section: str, text: str, unit: { type: 'string', enum: ['nr', 'm', 'm2', 'm3', 'kg', 't'] }, unitWeight: num },
  ['bill', 'section', 'text', 'unit'],
);
const content: Record<string, Schema> = {
  timesing: list({ anyOf: [num, list(num)] }),
  dims: list({ anyOf: [num, str] }, 3),
  descriptions: { anyOf: [list(desc), { type: 'string', enum: ['ditto'] }] },
  ddt: { type: 'boolean' },
};
const wastes = list(obj({ name: str, expr: str }, ['name', 'expr']));

export const TOOLS: { name: string; description: string; inputSchema: Schema }[] = [
  { name: 'add_dimension', description: 'Propose a dimension line, with optional waste calculations.',
    inputSchema: obj({ ...content, wastes, afterId: str }, ['timesing', 'dims', 'descriptions']) },
  { name: 'edit_dimension', description: 'Propose changes to an existing dimension line.',
    inputSchema: obj({ ...content, wastes, id: str }, ['id']) },
  { name: 'abstract', description: 'Abstract of approved lines, with line trace.', inputSchema: obj({}) },
  { name: 'build_boq', description: 'BOQ from approved lines; money in cents.', inputSchema: obj({}) },
  { name: 'set_rate', description: 'Propose a rate in integer cents (null clears) for an abstract item key.',
    inputSchema: obj({ key: str, cents: { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }] } }, ['key', 'cents']) },
  { name: 'get_diff', description: 'Pending proposals and their diffs.', inputSchema: obj({}) },
  { name: 'undo', description: 'Propose undoing the last applied batch.', inputSchema: obj({}) },
];

function matches(v: unknown, s: Schema): boolean {
  if (s.anyOf) return s.anyOf.some((o) => matches(v, o));
  if (s.enum && !s.enum.includes(v as string)) return false;
  switch (s.type) {
    case 'null': return v === null;
    case 'array':
      return Array.isArray(v) && v.length <= (s.maxItems ?? Infinity) && v.every((x) => matches(x, s.items!));
    case 'object': {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
      const props = s.properties ?? {};
      return (s.required ?? []).every((k) => k in v) && Object.entries(v).every(
        ([k, x]) => Object.prototype.hasOwnProperty.call(props, k) && matches(x, props[k]!));
    }
    case 'integer': return Number.isInteger(v) && (v as number) >= (s.minimum ?? -Infinity);
    case 'number': return Number.isFinite(v) && (v as number) >= (s.minimum ?? -Infinity);
    default: return typeof v === s.type;
  }
}

type Args = Partial<LineContent> & {
  id?: string; afterId?: string; key?: string; cents?: number | null;
  wastes?: { name: string; expr: string }[];
};

/** Every mutation made here is dispatched as 'agent', so it only creates a proposal. */
export function runTool(store: Store, name: string, input: unknown = {}): unknown {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  if (!matches(input, tool.inputSchema)) throw new Error(`Invalid arguments for ${name}`);
  const { id, afterId, key, cents, wastes: casts = [], ...line } = input as Args;
  const setWastes: Command[] = casts.map((w) => ({ type: 'setWaste', ...w }));
  const propose = (...commands: Command[]) => store.dispatch('agent', commands);

  switch (name) {
    case 'add_dimension':
      return propose(...setWastes, { type: 'addLine', afterId, line: { ...(line as LineContent), id: store.nextId('a') } });
    case 'edit_dimension':
      return propose(...setWastes, { type: 'editLine', id: id!, patch: line });
    case 'set_rate':
      if (!abstract(store.getState(), store.rounding).some((i) => i.key === key)) throw new Error(`No item ${key}`);
      return propose({ type: 'setRate', key: key!, cents: cents! });
    case 'undo':
      return propose({ type: 'undo' });
    case 'abstract':
      return abstract(store.getState(), store.rounding);
    case 'build_boq':
      return buildBoq(store.getState(), { ...DEFAULT_BOQ, rounding: store.rounding });
    default:
      return store.proposals();
  }
}

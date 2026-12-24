import type { Library } from "./libraryCore";
import type { Item } from "./types";
export const tools = [
  {
    name: "search_items",
    description: "Search civil BOQ item descriptions. A unit marked inferred is a guess, not from the source.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words or word prefixes, e.g. 'excav trench'" },
        category: { type: "string", description: "snake_case category" },
        unit: { type: "string", description: "e.g. m, m2, m3, kg, nr" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_item",
    description: "Get one BOQ item by id.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
] as const;
/** Drops null and empty fields to save tokens. */
export function compact({ code, qualifiers, unit, ...rest }: Item) {
  return {
    ...rest,
    ...(code && { code }),
    ...(unit && { unit }),
    ...(qualifiers.length && { qualifiers }),
  };
}
export async function callTool(library: Library, name: string, args: unknown) {
  const a = (args ?? {}) as Record<string, unknown>;
  const text = (field: string, required = false): string | undefined => {
    const value = a[field];
    if (value === undefined && !required) return undefined;
    if (typeof value !== "string" || !value.trim()) return fail(`${field} must be a non-empty string`);
    return value;
  };
  const fail = (message: string): never => { throw new Error(message); };
  if (name === "get_item") {
    const item = await library.getItem(text("id", true)!);
    return item ? compact(item) : { error: "not_found" };
  }
  if (name === "search_items") {
    const limit = a.limit ?? 10;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50)
      fail("limit must be an integer from 1 to 50");
    const items = await library.search(text("query", true)!, {
      category: text("category"), unit: text("unit"), limit: limit as number,
    });
    return { items: items.map(compact) };
  }
  return fail(`Unknown tool: ${name}`);
}

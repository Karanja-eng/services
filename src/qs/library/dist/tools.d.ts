import type { Library } from "./library.js";
import type { Item } from "./types.js";
export declare const tools: readonly [{
    readonly name: "search_items";
    readonly description: "Search civil BOQ item descriptions. A unit marked inferred is a guess, not from the source.";
    readonly input_schema: {
        readonly type: "object";
        readonly properties: {
            readonly query: {
                readonly type: "string";
                readonly description: "Words or word prefixes, e.g. 'excav trench'";
            };
            readonly category: {
                readonly type: "string";
                readonly description: "snake_case category";
            };
            readonly unit: {
                readonly type: "string";
                readonly description: "e.g. m, m2, m3, kg, nr";
            };
            readonly limit: {
                readonly type: "integer";
                readonly minimum: 1;
                readonly maximum: 50;
                readonly default: 10;
            };
        };
        readonly required: readonly ["query"];
        readonly additionalProperties: false;
    };
}, {
    readonly name: "get_item";
    readonly description: "Get one BOQ item by id.";
    readonly input_schema: {
        readonly type: "object";
        readonly properties: {
            readonly id: {
                readonly type: "string";
            };
        };
        readonly required: readonly ["id"];
        readonly additionalProperties: false;
    };
}];
/** Drops null and empty fields to save tokens. */
export declare function compact({ code, qualifiers, unit, ...rest }: Item): {
    qualifiers?: string[] | undefined;
    unit?: string | undefined;
    code?: string | undefined;
    id: string;
    category: string;
    description: string;
    unitStatus: import("./types.js").UnitStatus;
};
export declare function callTool(library: Library, name: string, args: unknown): Promise<{
    qualifiers?: string[] | undefined;
    unit?: string | undefined;
    code?: string | undefined;
    id: string;
    category: string;
    description: string;
    unitStatus: import("./types.js").UnitStatus;
} | {
    error: string;
    items?: undefined;
} | {
    items: {
        qualifiers?: string[] | undefined;
        unit?: string | undefined;
        code?: string | undefined;
        id: string;
        category: string;
        description: string;
        unitStatus: import("./types.js").UnitStatus;
    }[];
    error?: undefined;
}>;

export type UnitStatus = "stated" | "inferred" | "unknown";
export interface Item {
    id: string;
    code: string | null;
    category: string;
    description: string;
    unit: string | null;
    unitStatus: UnitStatus;
    qualifiers: string[];
}
export interface SearchIndex {
    v: 1;
    categories: string[];
    /** [id, category position, unit, token count] */
    docs: [string, number, string | null, number][];
    /** Sorted, so prefixes can be found by binary search. */
    terms: string[];
    /** postings[i] lists the doc positions containing terms[i]. */
    postings: number[][];
}

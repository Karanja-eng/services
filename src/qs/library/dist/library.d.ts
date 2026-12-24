import type { Item } from "./types.js";
export interface SearchOptions {
    category?: string;
    unit?: string;
    limit?: number;
}
/** Reads a JSON file by relative path, e.g. "index.json" or "chunks/earthworks.json". */
export type Loader = (path: string) => Promise<unknown>;
export declare const fsLoader: (dir: string) => Loader;
export declare class Library {
    private readonly load;
    private cache;
    private ids?;
    constructor(load: Loader);
    private cached;
    private index;
    private fetch;
    getItem(id: string): Promise<Item | null>;
    /** Ranks by query tokens matched, then by rarity-weighted score (exact beats prefix). */
    search(query: string, { category, unit, limit }?: SearchOptions): Promise<Item[]>;
}
export declare const openLibrary: (dir: string) => Library;

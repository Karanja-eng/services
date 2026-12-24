#!/usr/bin/env node
import type { Item, SearchIndex } from "./types.js";
export declare function convert(input: unknown): {
    chunks: Map<string, Item[]>;
    index: SearchIndex;
    report: {
        categories: number;
        inputLines: number;
        items: number;
        duplicatesMerged: number;
        skippedLines: number;
        withCode: number;
        possibleCodesNotExtracted: number;
        crossCategoryRepeats: number;
        units: {
            stated: number;
            inferred: number;
            unknown: number;
        };
        invalidCategories: string[];
        emptyCategories: string[];
        conflictingVariants: string[];
    };
};
export declare function loadModule(path: string): Promise<unknown>;
export declare function run(inputPath: string, outDir?: string): Promise<{
    categories: number;
    inputLines: number;
    items: number;
    duplicatesMerged: number;
    skippedLines: number;
    withCode: number;
    possibleCodesNotExtracted: number;
    crossCategoryRepeats: number;
    units: {
        stated: number;
        inferred: number;
        unknown: number;
    };
    invalidCategories: string[];
    emptyCategories: string[];
    conflictingVariants: string[];
}>;

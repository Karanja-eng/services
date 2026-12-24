export declare function inferUnit(description: string): string | null;
export declare function parseLine(raw: string): {
    code: string | null;
    unit: string | null;
    description: string;
    qualifiers: string[];
    possibleCode: boolean;
};

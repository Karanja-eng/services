import { normalizeUnit } from "./text.js";
// Only unmistakable codes: labelled, letter-prefixed dotted (E10.1), or 3+ part numeric (2.3.1).
// Grades such as C25 or Y12 and measurements such as 1.5 m are deliberately not matched.
const CODE = /^(?:(?:[Ii]tem\s+)?[Cc]ode\s*[:#]\s*([A-Z0-9][A-Z0-9./-]*\d[A-Z0-9./-]*)|\[?((?:[A-Z]{1,3}\d+(?:\.\d+)+)|(?:[A-Z](?:\.\d+)+)|(?:\d{1,3}(?:\.\d{1,3}){2,}))\]?)(?=\.?(?:[\s:,)\]–—]|-\s))[\s.:,)\]–—-]*/;
const U = "(?:m[23²³]?|lm|sq\\.?\\s?m|cu\\.?\\s?m|kg|tonnes?|t|nr|nos?\\.?|each|item|sum|ls|litres?|l|hrs?|hours?|days?|weeks?|months?|ha|sets?|pairs?)";
// Without brackets, words like "set" or "item" are too ambiguous to be read as units.
const BARE = "(?:m[23²³]?|lm|sqm|cum|kg|tonnes?|nr|nos\\.?|each|sum|ha)";
const UNIT_PATTERNS = [
    new RegExp(`[\\s,;(\\[-]+unit\\s*[:=]\\s*(${U})\\s*[)\\]]?\\.?$`, "i"),
    new RegExp(`\\s*[(\\[]\\s*(?:per\\s+)?(${U})\\s*[)\\]]\\.?$`, "i"),
    new RegExp(`[\\s,]+per\\s+(${U})\\.?$`, "i"),
    new RegExp(`(?:\\s+[-–—|]\\s*|,\\s*)(${BARE})\\.?$`, "i"),
];
// Anchored to the start of the description so that "formwork to concrete" is not read as concrete.
const INFER = [
    [/^excavation support\b/, "m2"],
    [/^excavat(e|ion)\b/, "m3"],
    [/^formwork\b/, "m2"],
    [/^(steel )?(mesh|fabric) reinforcement\b/, "m2"],
    [/^((high yield|mild)( steel)? )?(bar reinforcement|reinforcement bars?|rebar)\b/, "kg"],
    [/^((mass|plain|reinforced|in[- ]?situ) )*concrete (in|to) /, "m3"],
    [/^(paint(ing)?|plaster(ing)?|render(ing)?|screed(ing)?|tiling|damp[- ]proof membrane)\b/, "m2"],
    [/^(pipe(work)?|kerb(ing)?|cable|drain pipe)s?\b(?! (fitting|support|bracket|gland|joint|bedding|surround))/, "m"],
];
export function inferUnit(description) {
    const head = description.toLowerCase()
        .replace(/^((supply|provide|install|fix|lay|place|and|&|,)\s+)+/, "");
    return INFER.find(([re]) => re.test(head))?.[1] ?? null;
}
const QUALIFIERS = [
    /\b(?:not exceeding|exceeding|up to|maximum depth|depth)\s+\d+(?:\.\d+)?\s*(?:mm|m)\b/gi,
    /\b\d+(?:\.\d+)?(?:\s*(?:-|x|×|to)\s*\d+(?:\.\d+)?)*\s*(?:mm|m)\b(?:\s*(?:thick|dia(?:meter)?|deep|wide|high))?/gi,
    /\b(?:C\d{2}\/\d{2}|C\d{2}|M\d{2}|[Gg]rade\s+[A-Z0-9/]+)\b/g,
    /\b(?:BS(?:\s+EN)?|EN|ASTM|ISO|KS)\s?\d+(?:[-:]\d+)*\b/g,
    /\b1\s?:\s?\d+(?:\.\d+)?(?:\s?:\s?\d+(?:\.\d+)?)?/g,
];
export function parseLine(raw) {
    let description = raw.replace(/\s+/g, " ").trim();
    let code = null;
    const c = CODE.exec(description);
    if (c) {
        code = (c[1] ?? c[2]).replace(/[./-]+$/, "");
        description = description.slice(c[0].length);
    }
    let unit = null;
    for (const re of UNIT_PATTERNS) {
        const m = re.exec(description);
        const found = m && normalizeUnit(m[1]);
        if (m && found) {
            unit = found;
            description = description.slice(0, m.index);
            break;
        }
    }
    description = description.replace(/[\s,;:|–—-]+$/, "").replace(/\.$/, "");
    const qualifiers = [...new Set(QUALIFIERS.flatMap((re) => description.match(re) ?? []))];
    const possibleCode = !code && /^\[?(?:[A-Z]{1,2}\d{2,}|\d+\.\d+)\]?[\s:)-]/.test(description);
    return { code, unit, description, qualifiers, possibleCode };
}

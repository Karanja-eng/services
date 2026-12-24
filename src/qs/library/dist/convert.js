#!/usr/bin/env node
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inferUnit, parseLine } from "./parse.js";
import { tokenize } from "./text.js";
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const key = (s) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
export function convert(input) {
    if (!input || typeof input !== "object" || Array.isArray(input))
        throw new Error("Default export must be an object of {category: string[]}");
    const report = {
        categories: 0, inputLines: 0, items: 0, duplicatesMerged: 0, skippedLines: 0,
        withCode: 0, possibleCodesNotExtracted: 0, crossCategoryRepeats: 0,
        units: { stated: 0, inferred: 0, unknown: 0 },
        invalidCategories: [], emptyCategories: [],
        conflictingVariants: [],
    };
    const chunks = new Map();
    const seenIn = new Map();
    for (const [category, lines] of Object.entries(input).sort(([a], [b]) => (a < b ? -1 : 1))) {
        // Category names become filenames, so anything but snake_case is rejected.
        if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(category) || !Array.isArray(lines)) {
            report.invalidCategories.push(category);
            continue;
        }
        const groups = new Map();
        for (const line of lines) {
            report.inputLines++;
            const p = typeof line === "string" ? parseLine(line) : null;
            if (!p?.description) {
                report.skippedLines++;
                continue;
            }
            const k = key(p.description);
            const group = groups.get(k);
            if (group)
                group.push(p);
            else
                groups.set(k, [p]);
        }
        const items = [];
        for (const [k, group] of groups) {
            seenIn.set(k, (seenIn.get(k) ?? 0) + 1);
            const units = [...new Set(group.flatMap((p) => p.unit ?? []))].sort();
            const codes = [...new Set(group.flatMap((p) => p.code ?? []))].sort();
            // A missing unit or code merges into the only known one; disagreements stay separate.
            const variants = new Map();
            for (const p of group) {
                const unit = p.unit ?? (units.length === 1 ? units[0] : null);
                const code = p.code ?? (codes.length === 1 ? codes[0] : null);
                const v = JSON.stringify([unit, code]);
                variants.set(v, [...(variants.get(v) ?? []), p]);
            }
            if (variants.size > 1)
                report.conflictingVariants.push(`${category}: ${k}`);
            for (const [v, same] of variants) {
                const [stated, code] = JSON.parse(v);
                const { description, qualifiers } = same[0];
                const inferred = stated ? null : inferUnit(description);
                const item = {
                    id: hash(`${category}\0${k}${variants.size > 1 ? `\0${v}` : ""}`),
                    code, category, description,
                    unit: stated ?? inferred,
                    unitStatus: stated ? "stated" : inferred ? "inferred" : "unknown",
                    qualifiers,
                };
                items.push(item);
                report.units[item.unitStatus]++;
                if (code)
                    report.withCode++;
                else if (same.some((p) => p.possibleCode))
                    report.possibleCodesNotExtracted++;
                report.duplicatesMerged += same.length - 1;
            }
        }
        if (items.length)
            chunks.set(category, items.sort((a, b) => (a.id < b.id ? -1 : 1)));
        else
            report.emptyCategories.push(category);
    }
    report.categories = chunks.size;
    report.crossCategoryRepeats = [...seenIn.values()].filter((n) => n > 1).length;
    const index = { v: 1, categories: [...chunks.keys()], docs: [], terms: [], postings: [] };
    const postings = new Map();
    [...chunks.values()].forEach((items, c) => {
        for (const item of items) {
            const tokens = new Set(tokenize(`${item.code ?? ""} ${item.description}`));
            const doc = index.docs.push([item.id, c, item.unit, tokens.size]) - 1;
            for (const t of tokens) {
                const list = postings.get(t);
                if (list)
                    list.push(doc);
                else
                    postings.set(t, [doc]);
            }
        }
    });
    index.terms = [...postings.keys()].sort();
    index.postings = index.terms.map((t) => postings.get(t));
    report.items = index.docs.length;
    return { chunks, index, report };
}
export async function loadModule(path) {
    const file = resolve(path);
    try {
        const mod = await import(pathToFileURL(file).href);
        // A CommonJS wrapper can nest the real export one level down.
        return mod.default?.default ?? mod.default;
    }
    catch (err) {
        if (!(err instanceof SyntaxError))
            throw err;
        // ESM syntax in a .js file outside a "type": "module" package.
        const source = await readFile(file, "utf8");
        return (await import(`data:text/javascript,${encodeURIComponent(source)}`)).default;
    }
}
export async function run(inputPath, outDir = "out") {
    const { chunks, index, report } = convert(await loadModule(inputPath));
    const chunkDir = join(outDir, "chunks");
    await rm(chunkDir, { recursive: true, force: true });
    await mkdir(chunkDir, { recursive: true });
    for (const [category, items] of chunks)
        await writeFile(join(chunkDir, `${category}.json`), JSON.stringify(items));
    await writeFile(join(outDir, "index.json"), JSON.stringify(index));
    await writeFile(join(outDir, "report.json"), JSON.stringify(report, null, 2));
    return report;
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [input, out] = process.argv.slice(2);
    if (!input) {
        console.error("Usage: boq-convert <input.js> [outDir]");
        process.exit(1);
    }
    const { conflictingVariants, ...summary } = await run(input, out);
    console.log("Quality report");
    console.log(JSON.stringify({ ...summary, conflictingVariants: conflictingVariants.length }, null, 2));
}

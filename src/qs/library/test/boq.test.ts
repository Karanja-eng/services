import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { convert, run } from "../src/convert.js";
import { Library, openLibrary } from "../src/library.js";
import { parseLine } from "../src/parse.js";
import { callTool } from "../src/tools.js";
const data = {
  earthworks: [
    "E10.1 Excavate trench not exceeding 1.5 m deep (m3)",
    "Excavate  trench not exceeding 1.5 m deep",
    "Disposal of surplus material off site",
    "",
  ],
  concrete_works: ["Formwork to concrete beams", "Concrete in foundations grade C25/30"],
};
function memory() {
  const { chunks, index } = convert(data);
  const reads: string[] = [];
  const library = new Library(async (path) => {
    reads.push(path);
    return path === "index.json" ? index : chunks.get(path.slice(7, -5));
  });
  return { library, reads };
}
describe("parse", () => {
  it("never treats grades or measurements as codes", () => {
    for (const s of ["C25 concrete", "Y12 bars", "1.5 m deep pit", "M25: mortar"])
      expect(parseLine(s).code).toBeNull();
    expect(parseLine("2.3.1 Backfill, m3")).toMatchObject({ code: "2.3.1", unit: "m3" });
  });
  it("never truncates a suffixed code", () => {
    expect(parseLine("E10.1-A Excavate").code).toBeNull();
    expect(parseLine("Code: A-12-B Excavate").code).toBe("A-12-B");
  });
});
describe("convert", () => {
  it("dedupes, labels units and reports", () => {
    const { chunks, report } = convert(data);
    expect(report).toMatchObject({ items: 4, duplicatesMerged: 1, skippedLines: 1, withCode: 1 });
    expect(report.units).toEqual({ stated: 1, inferred: 2, unknown: 1 });
    expect(chunks.get("earthworks")!.find((i) => i.code)).toMatchObject({ code: "E10.1", unit: "m3" });
  });
  it("gives stable ids regardless of order", () => {
    const ids = (d: object) => convert(d).index.docs.map((x) => x[0]);
    const reversed = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, [...v].reverse()]));
    expect(ids(reversed)).toEqual(ids(data));
  });
  it("keeps conflicting units apart and rejects unsafe categories", () => {
    const { report } = convert({ a: ["Fence (m)", "Fence (nr)"], "../x": ["y"] });
    expect(report).toMatchObject({ items: 2, invalidCategories: ["../x"] });
  });
});
describe("library and tools", () => {
  it("loads lazily and ranks prefix matches", async () => {
    const { library, reads } = memory();
    expect(reads).toEqual([]);
    const [top] = await library.search("excav tren");
    expect(top.description).toMatch(/^Excavate/);
    expect(reads).toEqual(["index.json", "chunks/earthworks.json"]);
  });
  it("filters by category, unit and limit", async () => {
    const { library } = memory();
    expect(await library.search("concrete", { unit: "sqm" })).toHaveLength(1);
    expect(await library.search("concrete", { limit: 1 })).toHaveLength(1);
    expect(await library.search("concrete", { category: "earthworks" })).toEqual([]);
    expect(await library.search("   ")).toEqual([]);
  });
  it("serves compact tool results", async () => {
    const { library } = memory();
    const found = (await callTool(library, "search_items", { query: "disposal" })) as { items: { id: string }[] };
    expect(found.items[0]).not.toHaveProperty("code");
    expect(await callTool(library, "get_item", { id: found.items[0].id })).toEqual(found.items[0]);
    expect(await callTool(library, "get_item", { id: "nope" })).toEqual({ error: "not_found" });
    await expect(callTool(library, "search_items", { query: "x", limit: 99 })).rejects.toThrow("limit");
  });
  it("round-trips through files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "boq-"));
    const input = join(dir, "input.js");
    await writeFile(input, `export default ${JSON.stringify(data)};`);
    await run(input, join(dir, "out"));
    expect(await openLibrary(join(dir, "out")).search("formwork")).toHaveLength(1);
    await rm(dir, { recursive: true, force: true });
  });
});

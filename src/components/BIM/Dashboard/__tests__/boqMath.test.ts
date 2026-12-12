import { describe, expect, it } from "vitest";
import { filterBoq, formatCompact, niceTicks, toCents } from "../boqMath";
import type { Boq, BoqItem } from "./boqTypes";

const item = (section: string, key: string, storey: string, amount: number): BoqItem => ({
  ref: "", section, rate_key: key, description: key, unit: "m³", quantity: 1, rate_KES: amount, amount_KES: amount, storey, entity_ids: [],
});

const sec = (code: string, items: BoqItem[]) => ({ code, title: code, sheet_name: code, items, total_KES: 0 });

const base = {
  project: { id: "p", name: "P" },
  preliminaries_pct: 10,
  storeys: ["Ground", "First"],
  sections: [
    sec("A", [item("A", "preliminaries_general", "All", 1000)]),
    sec("C", [item("C", "x", "Ground", 4000)]),
    sec("D", [item("D", "y", "Ground", 3000), item("D", "y", "First", 3000)]),
  ],
} as unknown as Boq;

describe("filterBoq", () => {
  it("no filter: prelims are the percentage of all works", () => {
    const v = filterBoq(base, [], []);
    expect(v.sections[0].items[0].amount_KES).toBe(1000);
    expect(v.grand_total_KES).toBe(11000);
  });

  it("storey filter recomputes preliminaries and renumbers items", () => {
    const v = filterBoq(base, ["First"], []);
    expect(v.sections[0].items[0].amount_KES).toBe(300);
    expect(v.sections[2].items.map((i) => i.ref)).toEqual(["D001"]);
    expect(v.grand_total_KES).toBe(3300);
    expect(v.sections[1].items).toHaveLength(0);
  });

  it("section filter hides sections but keeps the preliminaries basis", () => {
    const v = filterBoq(base, [], ["D"]);
    expect(v.sections.map((s) => s.items.length)).toEqual([0, 0, 2]);
    expect(v.grand_total_KES).toBe(6000);
    const withA = filterBoq(base, [], ["A", "D"]);
    expect(withA.sections[0].items[0].amount_KES).toBe(1000);
  });

  it("drops preliminaries when nothing is measured in the selection", () => {
    expect(filterBoq(base, ["Nowhere"], []).grand_total_KES).toBe(0);
  });
});

describe("helpers", () => {
  it("rounds cents half up", () => {
    expect(toCents(34003.125)).toBe(3400313);
    expect(toCents(0.1 + 0.2)).toBe(30);
  });
  it("formats compact money", () => {
    expect(formatCompact(1_250_000)).toBe("1.25M");
    expect(formatCompact(450_000)).toBe("450K");
    expect(formatCompact(950)).toBe("950");
  });
  it("makes nice ticks covering the max", () => {
    const t = niceTicks(2_730_000);
    expect(t[0]).toBe(0);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(2_730_000);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});

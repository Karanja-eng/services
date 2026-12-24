const UNITS: Record<string, string> = {
  m: "m", lm: "m", m2: "m2", sqm: "m2", sqmm: "mm2", cum: "m3", m3: "m3", kg: "kg",
  t: "t", tonne: "t", tonnes: "t", nr: "nr", no: "nr", nos: "nr", each: "nr",
  item: "item", sum: "sum", ls: "sum", l: "l", litre: "l", litres: "l",
  hr: "h", hrs: "h", hour: "h", hours: "h", day: "day", days: "day",
  week: "week", weeks: "week", month: "month", months: "month", ha: "ha",
  set: "set", sets: "set", pair: "pair", pairs: "pair",
};

export function normalizeUnit(raw: string): string | null {
  let key = raw.normalize("NFKC").toLowerCase().replace(/[\s.]/g, "");
  key = key.replace(/^sqm$/, "m2").replace(/^cum$/, "m3");
  return UNITS[key] ?? null;
}

const STOP = new Set(["a", "an", "and", "the", "of", "to", "in", "for", "with"]);

export function tokenize(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d)(mm|kg|kn|mpa)\b/g, "$1 $2")
    .split(/[^a-z0-9./]+/)
    .map((t) => t.replace(/^[./]+|[./]+$/g, ""))
    .map((t) => (t.length > 3 && /[a-z]s$/.test(t) && !t.endsWith("ss") ? t.slice(0, -1) : t))
    .filter((t) => t && !STOP.has(t));
}

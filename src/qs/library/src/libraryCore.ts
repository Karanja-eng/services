import { normalizeUnit, tokenize } from "./text";
import type { Item, SearchIndex } from "./types";

export interface SearchOptions {
  category?: string;
  unit?: string;
  limit?: number;
}

/** Reads a JSON file by relative path, e.g. "index.json" or "chunks/earthworks.json". */
export type Loader = (path: string) => Promise<unknown>;

export class Library {
  private cache = new Map<string, Promise<unknown>>();
  private ids?: Map<string, number>;

  constructor(private readonly load: Loader) {}

  private cached<T>(path: string): Promise<T> {
    let hit = this.cache.get(path);
    if (!hit) {
      hit = this.load(path).catch((err) => {
        this.cache.delete(path); // allow a retry after a failed read
        throw err;
      });
      this.cache.set(path, hit);
    }
    return hit as Promise<T>;
  }

  private index() {
    return this.cached<SearchIndex>("index.json");
  }

  private async fetch(index: SearchIndex, doc: number): Promise<Item> {
    const [id, c] = index.docs[doc];
    const items = await this.cached<Item[]>(`chunks/${index.categories[c]}.json`);
    const item = items.find((i) => i.id === id);
    if (!item) throw new Error(`Index and chunk out of sync for item ${id}`);
    return item;
  }

  async getItem(id: string): Promise<Item | null> {
    const index = await this.index();
    this.ids ??= new Map(index.docs.map((d, i) => [d[0], i]));
    const doc = this.ids.get(id);
    return doc === undefined ? null : this.fetch(index, doc);
  }

  /** Ranks by query tokens matched, then by rarity-weighted score (exact beats prefix). */
  async search(query: string, { category, unit, limit = 10 }: SearchOptions = {}): Promise<Item[]> {
    const tokens = [...new Set(tokenize(query))];
    if (!tokens.length || limit < 1) return [];
    const index = await this.index();
    const wantUnit = unit === undefined ? undefined : normalizeUnit(unit) ?? unit;
    const wantCategory = category === undefined ? undefined : index.categories.indexOf(category);
    const hits = new Map<number, { matched: number; score: number }>();
    for (const token of tokens) {
      const best = new Map<number, number>();
      let lo = 0;
      let hi = index.terms.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (index.terms[mid] < token) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; index.terms[i]?.startsWith(token); i++) {
        const exact = index.terms[i] === token;
        if (!exact && token.length < 2) continue;
        const idf = Math.log(1 + index.docs.length / index.postings[i].length);
        const score = exact ? idf * 2 : idf * (token.length / index.terms[i].length);
        for (const doc of index.postings[i]) best.set(doc, Math.max(best.get(doc) ?? 0, score));
      }
      for (const [doc, score] of best) {
        const [, c, u] = index.docs[doc];
        if (wantCategory !== undefined && c !== wantCategory) continue;
        if (wantUnit !== undefined && u !== wantUnit) continue;
        const hit = hits.get(doc) ?? { matched: 0, score: 0 };
        hit.matched++;
        hit.score += score;
        hits.set(doc, hit);
      }
    }
    const ranked = [...hits].sort(
      ([a, x], [b, y]) =>
        y.matched - x.matched || y.score - x.score || index.docs[a][3] - index.docs[b][3] || a - b
    );
    return Promise.all(ranked.slice(0, limit).map(([doc]) => this.fetch(index, doc)));
  }
}

import { Library, type SearchOptions } from './library/src/libraryCore';
import type { Item } from './library/src/types';

let browserLib: Library | null = null;

function getBaseUrl(): string {
  try {
    const pub = (typeof process !== 'undefined' && process.env?.PUBLIC_URL) || '';
    return `${pub.replace(/\/$/, '')}/qs-library`;
  } catch {
    return '/qs-library';
  }
}

export function getBrowserQsLibrary(): Library {
  if (!browserLib) {
    const base = getBaseUrl();
    browserLib = new Library(async (relPath: string) => {
      const res = await fetch(`${base}/${relPath}`);
      if (!res.ok) throw new Error(`QS library fetch failed (${res.status}): ${relPath}`);
      return res.json();
    });
  }
  return browserLib;
}

export async function searchQsDescriptions(query: string, opts: SearchOptions = {}): Promise<Item[]> {
  const q = query.trim();
  if (!q) return [];
  return getBrowserQsLibrary().search(q, { limit: 10, ...opts });
}

export async function getQsItemById(id: string): Promise<Item | null> {
  return getBrowserQsLibrary().getItem(id);
}

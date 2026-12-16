import type { ParsedFile } from "../types.js";

export interface ParseCache {
  get(key: string): Promise<ParsedFile | undefined>;
  set(key: string, value: ParsedFile): Promise<void>;
}

export function memoryCache(maxEntries = 400): ParseCache {
  const entries = new Map<string, ParsedFile>();
  return {
    async get(key) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      entries.delete(key);
      entries.set(key, hit);
      return structuredClone(hit);
    },
    async set(key, value) {
      if (entries.has(key)) entries.delete(key);
      entries.set(key, structuredClone(value));
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
  };
}

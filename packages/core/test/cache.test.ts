import { describe, expect, it } from "vitest";
import { memoryCache } from "@ctxpack/core";
import { parseSource } from "../src/parse/extract.js";
import { ensureGrammars } from "./grammars.js";

describe("memory parse cache", () => {
  it("clones hits and drops the oldest entry past the cap", async () => {
    await ensureGrammars();
    const cache = memoryCache(2);
    const first = parseSource("a.ts", "typescript", "export const a = 1;\n");
    const second = parseSource("b.ts", "typescript", "export const b = 2;\n");
    const third = parseSource("c.ts", "typescript", "export const c = 3;\n");
    await cache.set("a", first);
    await cache.set("b", second);
    await cache.set("c", third);
    expect(await cache.get("a")).toBeUndefined();
    const hit = await cache.get("b");
    expect(hit?.path).toBe("b.ts");
    if (hit) hit.path = "mutated";
    expect((await cache.get("b"))?.path).toBe("b.ts");
  });
});

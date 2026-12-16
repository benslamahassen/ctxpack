import { describe, expect, it } from "vitest";
import { Bm25Index } from "../src/rank/bm25.js";
import { HashingEmbedder, cosine } from "../src/rank/embed.js";
import { graphProximity } from "../src/rank/proximity.js";
import { tokenize } from "../src/rank/tokenize.js";
import type { SymbolGraph } from "../src/graph/build.js";
import { estimateTokens, parseBudget } from "@ctxpack/core";

describe("ranking primitives", () => {
  it("splits camel case and drops stopwords", () => {
    expect(tokenize("add retry to HttpClient")).toEqual(["add", "retry", "http", "client"]);
  });

  it("ranks a lexical match above an unrelated document", () => {
    const index = new Bm25Index([
      { id: "cat", tokens: ["cat", "sat", "mat"] },
      { id: "dog", tokens: ["dog", "sat", "log"] },
      { id: "both", tokens: ["cats", "dogs"] },
    ]);
    expect(index.score(["cat"], "cat")).toBeGreaterThan(index.score(["cat"], "dog"));
    expect(index.score(["cat"], "dog")).toBe(0);
  });

  it("decays graph proximity and ignores the seed itself", () => {
    const graph: SymbolGraph = {
      neighbors: new Map([
        ["a", [{ to: "b", relation: "references" }]],
        [
          "b",
          [
            { to: "a", relation: "references" },
            { to: "c", relation: "imports" },
          ],
        ],
        ["c", [{ to: "b", relation: "imports" }]],
      ]),
    };
    const hits = graphProximity(graph, [{ id: "a", weight: 1, label: "src/a.ts:run" }]);
    expect(hits.has("a")).toBe(false);
    expect(hits.get("b")?.depth).toBe(1);
    expect(hits.get("c")?.depth).toBe(2);
    expect(hits.get("b")?.score ?? 0).toBeGreaterThan(hits.get("c")?.score ?? 0);
    expect(hits.get("b")?.via).toContain("src/a.ts:run");
  });

  it("gives a higher cosine to related hashing embeddings", () => {
    const embedder = new HashingEmbedder();
    const retry = embedder.embed("retry the http client request");
    const again = embedder.embed("http client retry");
    const unrelated = embedder.embed("render invoice pdf template");
    expect(cosine(retry, again)).toBeGreaterThan(cosine(retry, unrelated));
  });

  it("parses token budgets and estimates text", () => {
    expect(parseBudget("32k")).toBe(32000);
    expect(parseBudget("1.5k")).toBe(1500);
    expect(parseBudget(800)).toBe(800);
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("hello")).toBeGreaterThan(0);
    expect(() => parseBudget("0")).toThrow(/Budget/);
    expect(() => parseBudget("-4")).toThrow(/parse budget/);
  });
});

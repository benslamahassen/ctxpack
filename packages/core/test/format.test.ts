import { describe, expect, it } from "vitest";
import { renderPack } from "@ctxpack/core";
import type { PackResult } from "@ctxpack/core";

describe("renderers", () => {
  it("escapes XML and lengthens markdown fences that appear in source", () => {
    const result = sample('const fence = "```";\nconst tag = "<script>";\n');
    const markdown = renderPack(result, "markdown");
    expect(markdown).toContain("````ts");
    expect(markdown).toContain("const fence");
    const xml = renderPack(result, "xml");
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).not.toContain("<script>");
    const json = JSON.parse(renderPack(result, "json")) as PackResult;
    expect(json.files[0]?.symbols[0]?.text).toContain("<script>");
    expect(json.used).toBe(result.used);
  });
});

function sample(text: string): PackResult {
  return {
    version: 1,
    query: 'add <retry> & "quotes"',
    budget: 1000,
    used: 10,
    tokenCounter: "estimate-v1",
    truncated: false,
    warnings: [],
    stats: {
      filesDiscovered: 1,
      filesParsed: 1,
      symbols: 1,
      includedFull: 1,
      includedSignature: 0,
      skippedIgnored: 0,
    },
    files: [
      {
        path: "src/app.ts",
        language: "typescript",
        score: 1,
        reason: "matched retry",
        symbols: [
          {
            name: "run",
            kind: "function",
            inclusion: "full",
            tokens: 8,
            score: 1,
            reason: "matched retry",
            factors: [{ name: "bm25", score: 1, detail: "matched retry" }],
            text,
            truncated: false,
            startLine: 1,
            endLine: 2,
            anchor: true,
          },
        ],
      },
    ],
  };
}

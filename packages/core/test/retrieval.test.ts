import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { estimateTokens, packSources, type SourceFile } from "@ctxpack/core";
import { ensureGrammars } from "./grammars.js";

describe("retrieval against a path-order baseline", () => {
  it("keeps the retry symbols inside a budget the baseline spends on billing", async () => {
    await ensureGrammars();
    const files = await readShop();
    const budget = 400;
    const query = "add retry to the http client";
    const packed = await packSources(files, { query, budget, format: "markdown" });
    const naive = naivePack(files, budget);
    expect(packed.result.used).toBeLessThanOrEqual(budget);
    expect(packed.result.used).toBe(366);
    expect(packed.rendered).toContain("withRetry");
    expect(packed.rendered).toContain("HttpClient");
    expect(naive.used).toBeLessThanOrEqual(budget);
    expect(naive.used).toBe(399);
    expect(naive.text).not.toContain("withRetry");
    expect(naive.text).not.toContain("HttpClient");
    expect(naive.paths).toEqual(["src/billing.ts"]);
  });
});

async function readShop(): Promise<SourceFile[]> {
  const root = join(import.meta.dirname, "../../../fixtures/shop");
  const out: SourceFile[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith(".ts")) {
        out.push({
          path: path.slice(root.length + 1).replaceAll("\\", "/"),
          text: await readFile(path, "utf8"),
        });
      }
    }
  }
  await walk(root);
  return out;
}

function naivePack(
  sources: readonly SourceFile[],
  tokenBudget: number,
): {
  text: string;
  used: number;
  paths: string[];
} {
  const ordered = [...sources].sort((a, b) => a.path.localeCompare(b.path));
  const chunks: string[] = [];
  const paths: string[] = [];
  for (const file of ordered) {
    const piece = `# ${file.path}\n${file.text}`;
    const room = [...chunks, piece].join("\n");
    if (estimateTokens(room) <= tokenBudget) {
      chunks.push(piece);
      paths.push(file.path);
      continue;
    }
    if (chunks.length > 0) break;
    const kept: string[] = [];
    for (const line of piece.split("\n")) {
      const trial = [...kept, line].join("\n");
      if (kept.length > 0 && estimateTokens(trial) > tokenBudget) break;
      kept.push(line);
    }
    chunks.push(kept.join("\n"));
    paths.push(file.path);
    break;
  }
  const text = chunks.join("\n");
  return { text, used: estimateTokens(text), paths };
}

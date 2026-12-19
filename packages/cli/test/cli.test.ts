import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../src/main.js";

const originalWrite = process.stdout.write.bind(process.stdout);
let captured = "";

describe("ctxpack CLI", () => {
  afterEach(() => {
    process.stdout.write = originalWrite;
    captured = "";
  });

  it("prints help and rejects a missing query", async () => {
    capture();
    expect(await main(["--help"])).toBe(0);
    expect(captured).toContain("--query");
    expect(await main(["."])).toBe(1);
  });

  it("packs a directory to a file", async () => {
    const root = await mkdtemp(join(tmpdir(), "ctxpack-cli-"));
    await mkdir(join(root, "src"));
    await writeFile(
      join(root, "src", "client.ts"),
      "export class HttpClient {\n  get(path: string) { return path; }\n}\n",
    );
    const out = join(root, "pack.md");
    capture();
    const code = await main([
      root,
      "--query",
      "http client",
      "--budget",
      "4k",
      "--out",
      out,
      "--no-cache",
      "--quiet",
    ]);
    expect(code).toBe(0);
    expect(await readFile(out, "utf8")).toContain("HttpClient");
  });

  it("accepts the pnpm argument separator before the directory", async () => {
    capture();
    const code = await main([
      "--",
      "fixtures/shop",
      "--query",
      "add retry to the http client",
      "--budget",
      "400",
      "--no-cache",
      "--quiet",
    ]);
    expect(code).toBe(0);
    expect(captured).toContain("withRetry");
  });

  it("packs the shop fixture inside 400 tokens", async () => {
    capture();
    const code = await main([
      "fixtures/shop",
      "--query",
      "add retry to the http client",
      "--budget",
      "400",
      "--no-cache",
      "--quiet",
    ]);
    expect(code).toBe(0);
    expect(captured).toContain("used: 366");
    expect(captured).toContain("withRetry");
    expect(captured).toContain("HttpClient");
    expect(captured).not.toContain("invoiceTotal");
  });

  it("packs the migration fixture and leaves billing out", async () => {
    capture();
    const code = await main([
      "fixtures/migration",
      "--query",
      "resume backfill from a stale checkpoint",
      "--budget",
      "500",
      "--no-cache",
      "--quiet",
    ]);
    expect(code).toBe(0);
    expect(captured).toContain("used: 475");
    expect(captured).toContain("backfill");
    expect(captured).toContain("isStale");
    expect(captured).not.toContain("invoiceTotal");
  });

  it("warns when JSON cannot fit a matched symbol", async () => {
    capture();
    const code = await main([
      "fixtures/migration",
      "--query",
      "resume backfill from a stale checkpoint",
      "--budget",
      "500",
      "--format",
      "json",
      "--no-cache",
      "--quiet",
    ]);
    expect(code).toBe(0);
    const packed = JSON.parse(captured) as {
      files: unknown[];
      warnings: string[];
      used: number;
    };
    expect(packed.files).toEqual([]);
    expect(packed.warnings).toContain("No symbol fit the budget in this format.");
    expect(packed.used).toBeLessThanOrEqual(500);
    expect(packed.used).toBeGreaterThan(154);
  });
});

function capture(): void {
  captured = "";
  process.stdout.write = ((chunk: string | Uint8Array) => {
    captured += String(chunk);
    return true;
  }) as typeof process.stdout.write;
}

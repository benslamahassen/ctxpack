import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = dirname(fileURLToPath(import.meta.url));

describe("worker wasm loading", () => {
  it("imports compiled wasm modules and does not request a paid CPU limit", () => {
    const config = readFileSync(join(root, "../wrangler.jsonc"), "utf8");
    expect(config).toMatch(/"type":\s*"CompiledWasm"/);
    expect(config).not.toMatch(/"type":\s*"Data"/);
    expect(config).not.toMatch(/"cpu_ms"\s*:/);
    const worker = readFileSync(join(root, "../src/index.ts"), "utf8");
    expect(worker).toContain("initGrammars");
    expect(worker).not.toContain("Uint8Array");
    expect(worker).not.toContain("wasmBinary");
    const runtime = readFileSync(join(root, "../../../packages/core/src/runtime.ts"), "utf8");
    expect(runtime).toContain("instantiateWasm");
    expect(runtime).toContain("Language.loadSync");
    expect(runtime).toContain("instanceof WebAssembly.Module");
  });
});

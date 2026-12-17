import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { initGrammars, type LanguageId } from "@ctxpack/core";
import { parseSource } from "../src/parse/extract.js";

const wasmDir = join(dirname(fileURLToPath(import.meta.url)), "../wasm");
const grammarFiles: Record<LanguageId, string> = {
  javascript: "tree-sitter-javascript.wasm",
  typescript: "tree-sitter-typescript.wasm",
  tsx: "tree-sitter-tsx.wasm",
  python: "tree-sitter-python.wasm",
  go: "tree-sitter-go.wasm",
  rust: "tree-sitter-rust.wasm",
};

describe("precompiled wasm modules", () => {
  it("parses from WebAssembly.Module without compiling bytes", async () => {
    const runtime = await WebAssembly.compile(
      await readFile(join(wasmDir, "web-tree-sitter.wasm")),
    );
    const languages: Partial<Record<LanguageId, WebAssembly.Module>> = {};
    for (const language of Object.keys(grammarFiles) as LanguageId[]) {
      languages[language] = await WebAssembly.compile(
        await readFile(join(wasmDir, grammarFiles[language])),
      );
    }
    const instantiate = WebAssembly.instantiate;
    const compile = WebAssembly.compile;
    const compileStreaming = WebAssembly.compileStreaming;
    const compileBytes = () => {
      throw new Error("WebAssembly byte compilation is disallowed");
    };
    WebAssembly.instantiate = compileBytes as typeof WebAssembly.instantiate;
    WebAssembly.compile = compileBytes as typeof WebAssembly.compile;
    WebAssembly.compileStreaming = compileBytes as typeof WebAssembly.compileStreaming;
    try {
      await initGrammars({ runtime, languages });
      const parsed = parseSource(
        "src/retry.js",
        "javascript",
        "export function retry(path) { return path; }\n",
      );
      expect(parsed.hasError).toBe(false);
      expect(parsed.symbols.map((symbol) => symbol.name)).toContain("retry");
    } finally {
      WebAssembly.instantiate = instantiate;
      WebAssembly.compile = compile;
      WebAssembly.compileStreaming = compileStreaming;
    }
  });
});

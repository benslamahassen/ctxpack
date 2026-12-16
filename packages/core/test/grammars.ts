import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initGrammars, type GrammarBytes, type LanguageId } from "@ctxpack/core";

let ready: Promise<void> | undefined;

export function ensureGrammars(): Promise<void> {
  ready ??= load();
  return ready;
}

async function load(): Promise<void> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "../wasm");
  const names: Record<LanguageId, string> = {
    javascript: "tree-sitter-javascript.wasm",
    typescript: "tree-sitter-typescript.wasm",
    tsx: "tree-sitter-tsx.wasm",
    python: "tree-sitter-python.wasm",
    go: "tree-sitter-go.wasm",
    rust: "tree-sitter-rust.wasm",
  };
  const languages: GrammarBytes["languages"] = {};
  for (const language of Object.keys(names) as LanguageId[]) {
    const file = names[language];
    languages[language] = new Uint8Array(await readFile(join(dir, file)));
  }
  await initGrammars({
    runtime: new Uint8Array(await readFile(join(dir, "web-tree-sitter.wasm"))),
    languages,
  });
}

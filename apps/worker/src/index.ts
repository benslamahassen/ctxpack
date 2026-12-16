import { initGrammars, packSources, type GrammarBytes, type LanguageId } from "@ctxpack/core";
import { handle, type HandlerDeps } from "./handler.js";
import goWasm from "../../../packages/core/wasm/tree-sitter-go.wasm";
import javascriptWasm from "../../../packages/core/wasm/tree-sitter-javascript.wasm";
import pythonWasm from "../../../packages/core/wasm/tree-sitter-python.wasm";
import rustWasm from "../../../packages/core/wasm/tree-sitter-rust.wasm";
import tsxWasm from "../../../packages/core/wasm/tree-sitter-tsx.wasm";
import typescriptWasm from "../../../packages/core/wasm/tree-sitter-typescript.wasm";
import runtimeWasm from "../../../packages/core/wasm/web-tree-sitter.wasm";

let ready: Promise<void> | undefined;

function ensureInit(): Promise<void> {
  ready ??= initGrammars(grammarBytes()).catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

function grammarBytes(): GrammarBytes {
  const languages: GrammarBytes["languages"] = {
    javascript: bytes(javascriptWasm),
    typescript: bytes(typescriptWasm),
    tsx: bytes(tsxWasm),
    python: bytes(pythonWasm),
    go: bytes(goWasm),
    rust: bytes(rustWasm),
  };
  const missing = (Object.keys(languages) as LanguageId[]).filter(
    (language) => !languages[language],
  );
  if (missing.length > 0) throw new Error(`Missing grammar bytes: ${missing.join(", ")}`);
  return { runtime: bytes(runtimeWasm), languages };
}

function bytes(value: ArrayBuffer | Uint8Array): Uint8Array {
  return value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
}

const deps: HandlerDeps = {
  ensureInit,
  pack: packSources,
  fetch: globalThis.fetch.bind(globalThis),
  now: () => Date.now(),
};

export default {
  async fetch(request, env): Promise<Response> {
    return handle(request, env, deps);
  },
} satisfies ExportedHandler<Env>;

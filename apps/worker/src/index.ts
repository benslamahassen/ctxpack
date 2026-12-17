import { initGrammars, packSources, type GrammarBytes } from "@ctxpack/core";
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
  ready ??= initGrammars(grammarModules()).catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

function grammarModules(): GrammarBytes {
  return {
    runtime: runtimeWasm,
    languages: {
      javascript: javascriptWasm,
      typescript: typescriptWasm,
      tsx: tsxWasm,
      python: pythonWasm,
      go: goWasm,
      rust: rustWasm,
    },
  };
}

function livePackEnabled(value: string): boolean {
  return value === "true";
}

const deps = (livePack: boolean): HandlerDeps => ({
  ensureInit,
  pack: packSources,
  fetch: globalThis.fetch.bind(globalThis),
  now: () => Date.now(),
  livePack,
});

export default {
  async fetch(request, env): Promise<Response> {
    return handle(request, env, deps(livePackEnabled(env.CTXPACK_LIVE_PACK)));
  },
} satisfies ExportedHandler<Env>;

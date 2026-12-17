import { Language, Parser, type Language as LanguageHandle } from "web-tree-sitter";
import { CtxpackError } from "./errors.js";
import type { LanguageId } from "./types.js";

export type WasmSource = Uint8Array | WebAssembly.Module;

export interface GrammarBytes {
  runtime: WasmSource;
  languages: Partial<Record<LanguageId, WasmSource>>;
}

const REQUIRED: LanguageId[] = ["javascript", "typescript", "tsx", "python", "go", "rust"];

let loaded: Map<LanguageId, LanguageHandle> | undefined;
let loading: Promise<void> | undefined;

export function languageHandle(language: LanguageId): LanguageHandle {
  const handle = loaded?.get(language);
  if (!handle) throw new CtxpackError("INTERNAL", `Grammar for ${language} is not loaded`);
  return handle;
}

export function createParser(language: LanguageId): Parser {
  const parser = new Parser();
  parser.setLanguage(languageHandle(language));
  return parser;
}

export function initGrammars(bytes: GrammarBytes): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = loadAll(bytes).catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  }
  return loading;
}

export function grammarsReady(): boolean {
  return loaded !== undefined;
}

async function loadAll(bytes: GrammarBytes): Promise<void> {
  if (bytes.runtime instanceof WebAssembly.Module) {
    const runtime = bytes.runtime;
    await Parser.init({
      instantiateWasm(
        imports: WebAssembly.Imports,
        receiveInstance: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
      ) {
        const instance = new WebAssembly.Instance(runtime, imports);
        receiveInstance(instance, runtime);
        return instance.exports;
      },
    });
  } else {
    await Parser.init({ wasmBinary: bytes.runtime });
  }
  const map = new Map<LanguageId, LanguageHandle>();
  for (const language of REQUIRED) {
    const wasm = bytes.languages[language];
    if (!wasm) throw new CtxpackError("INTERNAL", `Missing WASM grammar for ${language}`);
    map.set(
      language,
      wasm instanceof WebAssembly.Module ? Language.loadSync(wasm) : await Language.load(wasm),
    );
  }
  loaded = map;
}

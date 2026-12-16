import { Language, Parser, type Language as LanguageHandle } from "web-tree-sitter";
import { CtxpackError } from "./errors.js";
import type { LanguageId } from "./types.js";

export interface GrammarBytes {
  runtime: Uint8Array;
  languages: Partial<Record<LanguageId, Uint8Array>>;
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
  await Parser.init({ wasmBinary: bytes.runtime });
  const map = new Map<LanguageId, LanguageHandle>();
  for (const language of REQUIRED) {
    const wasm = bytes.languages[language];
    if (!wasm) throw new CtxpackError("INTERNAL", `Missing WASM grammar for ${language}`);
    map.set(language, await Language.load(wasm));
  }
  loaded = map;
}

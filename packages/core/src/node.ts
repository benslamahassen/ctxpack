import { mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ParseCache } from "./cache/memory.js";
import { CtxpackError } from "./errors.js";
import { sha256Hex } from "./hash.js";
import {
  compileIgnore,
  forcedIgnore,
  isIgnored,
  noiseIgnore,
  secretIgnore,
  type IgnoreLayer,
} from "./ignore-rules.js";
import { EXTRACT_VERSION, LIMITS, PACK_VERSION, RANK_VERSION, TOKEN_COUNTER } from "./limits.js";
import { isSideFile, languageFromPath } from "./parse/languages.js";
import { packSources } from "./pack/pack.js";
import { HashingEmbedder } from "./rank/embed.js";
import { initGrammars, type GrammarBytes } from "./runtime.js";
import { isSafeRelativePath, sanitizeText } from "./text.js";
import type { LanguageId, PackFormat, PackOutput, PackResult, SourceFile } from "./types.js";

export interface DiscoverOptions {
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

export interface DirectoryPackOptions extends DiscoverOptions {
  query: string;
  budget: number;
  format?: PackFormat;
  embed?: "none" | "hash";
  cache?: boolean;
  cacheDir?: string;
}

let grammarBytes: GrammarBytes | undefined;

export async function loadGrammarBytes(): Promise<GrammarBytes> {
  if (grammarBytes) return grammarBytes;
  const dir = join(dirname(fileURLToPath(import.meta.url)), "../wasm");
  const languages: GrammarBytes["languages"] = {};
  const names: Record<LanguageId, string> = {
    javascript: "tree-sitter-javascript.wasm",
    typescript: "tree-sitter-typescript.wasm",
    tsx: "tree-sitter-tsx.wasm",
    python: "tree-sitter-python.wasm",
    go: "tree-sitter-go.wasm",
    rust: "tree-sitter-rust.wasm",
  };
  for (const language of Object.keys(names) as LanguageId[]) {
    const file = names[language];
    languages[language] = new Uint8Array(await readFile(join(dir, file)));
  }
  grammarBytes = {
    runtime: new Uint8Array(await readFile(join(dir, "web-tree-sitter.wasm"))),
    languages,
  };
  return grammarBytes;
}

export async function discoverFiles(
  rootInput: string,
  options: DiscoverOptions = {},
): Promise<SourceFile[]> {
  const root = await realpath(rootInput);
  const maxFiles = options.maxFiles ?? LIMITS.cliMaxFiles;
  const maxFileBytes = options.maxFileBytes ?? LIMITS.cliMaxFileBytes;
  const maxTotalBytes = options.maxTotalBytes ?? LIMITS.cliMaxTotalBytes;
  const files: SourceFile[] = [];
  const seen = new Set<string>();
  let sourceCount = 0;
  let total = 0;
  const forced = forcedIgnore();
  const secrets = secretIgnore();

  async function walk(dir: string, layers: IgnoreLayer[]): Promise<void> {
    let nextLayers = layers;
    try {
      const ignoreText = sanitizeText(await readFile(join(dir, ".gitignore"), "utf8"));
      const ig = compileIgnore(ignoreText);
      if (ig) {
        const dirRel = toPosix(relative(root, dir));
        nextLayers = [...layers, { dir: dirRel === "" ? "" : dirRel, ig }];
        files.push({
          path: dirRel === "" ? ".gitignore" : `${dirRel}/.gitignore`,
          text: ignoreText,
        });
      }
    } catch {
      // directory has no .gitignore
    }
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === ".gitignore") continue;
      const abs = join(dir, entry.name);
      const rel = toPosix(relative(root, abs));
      if (!isSafeRelativePath(rel)) continue;
      if (isIgnored(nextLayers, secrets, rel, forced)) continue;
      let real: string;
      try {
        real = await realpath(abs);
      } catch {
        continue;
      }
      if (real !== root && !real.startsWith(root + sep)) continue;
      if (seen.has(real)) continue;
      seen.add(real);
      const info = await stat(real);
      if (info.isDirectory()) {
        await walk(abs, nextLayers);
        continue;
      }
      if (!info.isFile()) continue;
      const language = languageFromPath(rel);
      if (!language && !isSideFile(rel)) continue;
      if (info.size > maxFileBytes) continue;
      total += info.size;
      if (total > maxTotalBytes)
        throw new CtxpackError("LIMIT", "Repository exceeds the total size cap");
      if (language) {
        sourceCount += 1;
        if (sourceCount > maxFiles) {
          throw new CtxpackError(
            "LIMIT",
            `More than ${maxFiles} source files. Narrow the directory and pack again.`,
          );
        }
      }
      const text = sanitizeText(await readFile(real, "utf8"));
      if (text.includes("\u0000")) continue;
      files.push({ path: rel, text });
    }
  }

  await walk(root, [{ dir: "", ig: noiseIgnore() }]);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

export async function packDirectory(
  rootInput: string,
  options: DirectoryPackOptions,
): Promise<PackOutput> {
  const started = performance.now();
  await initGrammars(await loadGrammarBytes());
  const files = await discoverFiles(rootInput, options);
  const format = options.format ?? "markdown";
  const embedder = options.embed === "hash" ? new HashingEmbedder() : undefined;
  const cacheDir = options.cacheDir ?? join(await realpath(rootInput), ".ctxpack", "cache");
  const useCache = options.cache !== false;
  if (useCache) {
    const hit = await readPackCache(cacheDir, files, options, format, embedder?.id ?? "none");
    if (hit) {
      hit.result.timings = {
        parseMs: 0,
        rankMs: 0,
        totalMs: Math.round((performance.now() - started) * 10) / 10,
      };
      return hit;
    }
  }
  const output = await packSources(files, {
    query: options.query,
    budget: options.budget,
    format,
    ...(embedder ? { embedder } : {}),
    ...(useCache ? { cache: directoryCache(join(cacheDir, "parse")) } : {}),
    ...(options.maxFiles !== undefined ? { maxFiles: options.maxFiles } : {}),
    ...(options.maxFileBytes !== undefined ? { maxFileBytes: options.maxFileBytes } : {}),
    ...(options.maxTotalBytes !== undefined ? { maxTotalBytes: options.maxTotalBytes } : {}),
  });
  if (useCache)
    await writePackCache(cacheDir, files, options, format, embedder?.id ?? "none", output);
  return output;
}

export function directoryCache(dir: string): ParseCache {
  return {
    async get(key) {
      try {
        const parsed: unknown = JSON.parse(await readFile(cacheFile(dir, key), "utf8"));
        if (!isParsedFile(parsed)) return undefined;
        parsed.imports = parsed.imports.map((item) => ({ ...item, resolved: [] }));
        return parsed;
      } catch {
        return undefined;
      }
    },
    async set(key, value) {
      const file = cacheFile(dir, key);
      await mkdir(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, JSON.stringify(value));
      await rename(tmp, file);
    },
  };
}

async function readPackCache(
  dir: string,
  files: readonly SourceFile[],
  options: DirectoryPackOptions,
  format: PackFormat,
  embed: string,
): Promise<PackOutput | undefined> {
  try {
    const key = await packKey(files, options, format, embed);
    const parsed: unknown = JSON.parse(await readFile(packFile(dir, key), "utf8"));
    if (!parsed || typeof parsed !== "object") return undefined;
    const record = parsed as { rendered?: unknown; result?: PackResult };
    if (
      typeof record.rendered !== "string" ||
      !record.result ||
      record.result.version !== PACK_VERSION
    ) {
      return undefined;
    }
    return { rendered: record.rendered, result: record.result };
  } catch {
    return undefined;
  }
}

async function writePackCache(
  dir: string,
  files: readonly SourceFile[],
  options: DirectoryPackOptions,
  format: PackFormat,
  embed: string,
  output: PackOutput,
): Promise<void> {
  const key = await packKey(files, options, format, embed);
  const file = packFile(dir, key);
  await mkdir(dirname(file), { recursive: true });
  const { timings, ...result } = output.result;
  void timings;
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify({ rendered: output.rendered, result }));
  await rename(tmp, file);
}

async function packKey(
  files: readonly SourceFile[],
  options: DirectoryPackOptions,
  format: PackFormat,
  embed: string,
): Promise<string> {
  const parts = [
    String(PACK_VERSION),
    String(EXTRACT_VERSION),
    String(RANK_VERSION),
    TOKEN_COUNTER,
    options.query,
    String(options.budget),
    format,
    embed,
  ];
  for (const file of files) parts.push(`${file.path}\0${await sha256Hex(file.text)}`);
  return sha256Hex(parts.join("\n"));
}

function cacheFile(dir: string, key: string): string {
  return join(dir, "parse", key.slice(0, 2), `${key}.json`);
}

function packFile(dir: string, key: string): string {
  return join(dir, "pack", key.slice(0, 2), `${key}.json`);
}

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function isParsedFile(value: unknown): value is import("./types.js").ParsedFile {
  if (!value || typeof value !== "object") return false;
  const record = value as {
    path?: unknown;
    symbols?: unknown;
    imports?: unknown;
    references?: unknown;
  };
  return (
    typeof record.path === "string" &&
    Array.isArray(record.symbols) &&
    Array.isArray(record.imports)
  );
}

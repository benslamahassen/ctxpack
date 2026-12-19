import type { ParseCache } from "../cache/memory.js";
import { CtxpackError } from "../errors.js";
import { emittedText, renderPack, textTokens } from "../format/render.js";
import { buildGraph } from "../graph/build.js";
import { sha256Hex } from "../hash.js";
import { isIgnored, rulesFromGitignores, secretIgnore } from "../ignore-rules.js";
import { EXTRACT_VERSION, LIMITS, PACK_VERSION, RANK_PARAMS, TOKEN_COUNTER } from "../limits.js";
import { isSideFile, languageFromPath } from "../parse/languages.js";
import { parseSource } from "../parse/extract.js";
import { readGoModule, readRustPackage, resolveImports } from "../parse/resolve.js";
import { type Embedder } from "../rank/embed.js";
import { scoreCorpus, type ScoredSymbol } from "../rank/score.js";
import { isSafeRelativePath, sanitizeText } from "../text.js";
import { assertQuery, estimateTokens } from "../tokens.js";
import type {
  Inclusion,
  LanguageId,
  PackFormat,
  PackOutput,
  PackResult,
  PackedFile,
  PackedSymbol,
  ParsedFile,
  ScoreFactor,
  SourceFile,
} from "../types.js";

export interface PackSourcesOptions {
  query: string;
  budget: number;
  format?: PackFormat;
  embedder?: Embedder;
  cache?: ParseCache;
  subpath?: string;
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

interface Candidate {
  scored: ScoredSymbol;
  inclusion: Inclusion;
  anchor: boolean;
  textOverride?: string;
  truncated: boolean;
}

export async function packSources(
  input: readonly SourceFile[],
  options: PackSourcesOptions,
): Promise<PackOutput> {
  const query = assertQuery(options.query);
  if (
    !Number.isInteger(options.budget) ||
    options.budget < LIMITS.minBudget ||
    options.budget > LIMITS.maxBudget
  ) {
    throw new CtxpackError("INVALID_ARGUMENT", "Budget is outside the supported range");
  }
  const format = options.format ?? "markdown";
  const started = performance.now();
  const prepared = prepareFiles(input, options);
  const parsed = await parseFiles(prepared.files, options.cache);
  const parseMs = performance.now() - started;
  const goModule = readGoModule(prepared.files.find((file) => file.path === "go.mod")?.text ?? "");
  const rustPackage = readRustPackage(
    prepared.files.find((file) => file.path === "Cargo.toml")?.text ?? "",
  );
  resolveImports(parsed.files, {
    ...(goModule ? { goModule } : {}),
    ...(rustPackage ? { rustPackage } : {}),
  });
  const graph = buildGraph(parsed.files);
  const rankStarted = performance.now();
  const scored = scoreCorpus(parsed.files, graph, query, options.embedder);
  const rankMs = performance.now() - rankStarted;
  const warnings = [...prepared.warnings, ...parsed.warnings];
  if (scored.every((item) => item.score <= 0)) warnings.push("No symbols matched the query.");
  const output = fitBudget({
    scored,
    parsed: parsed.files,
    query,
    budget: options.budget,
    format,
    warnings: warnings.slice(0, LIMITS.maxWarnings),
    stats: {
      filesDiscovered: prepared.discovered,
      filesParsed: parsed.files.length,
      symbols: parsed.files.reduce((sum, file) => sum + file.symbols.length, 0),
      includedFull: 0,
      includedSignature: 0,
      skippedIgnored: prepared.skippedIgnored,
    },
  });
  const matched = scored.some((item) => item.score > 0);
  const emptyWarning = "No symbol fit the budget in this format.";
  if (
    matched &&
    output.result.files.length === 0 &&
    !output.result.warnings.includes(emptyWarning) &&
    output.result.warnings.length < LIMITS.maxWarnings
  ) {
    output.result.warnings = [...output.result.warnings, emptyWarning];
    output.rendered = renderPack(output.result, format);
    for (let pass = 0; pass < 4; pass++) {
      const next = estimateTokens(output.rendered);
      if (next === output.result.used) break;
      output.result.used = next;
      output.rendered = renderPack(output.result, format);
    }
  }
  output.result.timings = {
    parseMs: roundMs(parseMs),
    rankMs: roundMs(rankMs),
    totalMs: roundMs(performance.now() - started),
  };
  return output;
}

function prepareFiles(
  input: readonly SourceFile[],
  options: PackSourcesOptions,
): {
  files: SourceFile[];
  warnings: string[];
  skippedIgnored: number;
  discovered: number;
} {
  const maxFiles = options.maxFiles ?? LIMITS.cliMaxFiles;
  const maxFileBytes = options.maxFileBytes ?? LIMITS.cliMaxFileBytes;
  const maxTotalBytes = options.maxTotalBytes ?? LIMITS.cliMaxTotalBytes;
  const sanitized: SourceFile[] = [];
  for (const file of input) {
    if (!isSafeRelativePath(file.path)) continue;
    sanitized.push({ path: file.path, text: sanitizeText(file.text) });
  }
  sanitized.sort((a, b) => a.path.localeCompare(b.path));
  const rules = rulesFromGitignores(sanitized);
  const secrets = secretIgnore();
  const warnings: string[] = [];
  const files: SourceFile[] = [];
  let skippedIgnored = 0;
  let total = 0;
  let sourceFiles = 0;
  for (const file of sanitized) {
    if (isIgnored(rules, secrets, file.path)) {
      skippedIgnored += 1;
      continue;
    }
    if (
      options.subpath &&
      file.path !== options.subpath &&
      !file.path.startsWith(`${options.subpath}/`)
    )
      continue;
    const language = languageFromPath(file.path);
    if (!language && !isSideFile(file.path)) continue;
    if (file.text.includes("\u0000")) {
      warnings.push(`Skipped ${file.path}: binary content`);
      continue;
    }
    if (file.text.length > maxFileBytes) {
      warnings.push(`Skipped ${file.path}: file exceeds ${maxFileBytes} bytes`);
      continue;
    }
    total += file.text.length;
    if (total > maxTotalBytes) throw new CtxpackError("LIMIT", "Input exceeds the total size cap");
    if (language) {
      sourceFiles += 1;
      if (sourceFiles > maxFiles) {
        throw new CtxpackError(
          "LIMIT",
          `More than ${maxFiles} source files. Narrow the path and pack again.`,
        );
      }
    }
    files.push(file);
  }
  return { files, warnings, skippedIgnored, discovered: sourceFiles };
}

async function parseFiles(
  files: readonly SourceFile[],
  cache: ParseCache | undefined,
): Promise<{
  files: ParsedFile[];
  warnings: string[];
}> {
  const warnings: string[] = [];
  const parsed: ParsedFile[] = [];
  for (const file of files) {
    const language = languageFromPath(file.path);
    if (!language) continue;
    const key = await sha256Hex(`${EXTRACT_VERSION}\0${language}\0${file.path}\0${file.text}`);
    let item = cache ? await cache.get(key) : undefined;
    if (!item) {
      try {
        item = parseSource(file.path, language, file.text);
      } catch (error) {
        const message = error instanceof Error ? error.message : "parse failed";
        warnings.push(`Failed to parse ${file.path}: ${message}`);
        continue;
      }
      if (cache) await cache.set(key, item);
    }
    item.imports = item.imports.map((imported) => ({ ...imported, resolved: [] }));
    if (item.hasError)
      warnings.push(`Parse error in ${file.path}; recovered the symbols that parsed`);
    parsed.push(item);
  }
  return { files: parsed, warnings };
}

function fitBudget(input: {
  scored: ScoredSymbol[];
  parsed: ParsedFile[];
  query: string;
  budget: number;
  format: PackFormat;
  warnings: string[];
  stats: PackResult["stats"];
}): PackOutput {
  const anchors = input.scored.filter((item) => item.score > 0).sort(compareScore);
  let keep = anchors.length;
  let outlines = true;
  let echo = input.query.length;
  for (let attempt = 0; attempt < 64; attempt++) {
    const kept = anchors.slice(0, keep);
    const chosen = selectCandidates(kept, input.parsed, outlines);
    const truncated = keep < anchors.length || !outlines || echo < input.query.length;
    const fitted = shrinkFullBodies(input, chosen, truncated, echo);
    if (fitted.result.used <= input.budget) return fitted;
    if (outlines) {
      outlines = false;
      continue;
    }
    if (keep > 1) {
      const ratio = input.budget / Math.max(1, fitted.result.used);
      const next = Math.floor(keep * ratio);
      keep = next >= keep ? keep - 1 : Math.max(1, next);
      continue;
    }
    if (keep === 1) {
      keep = 0;
      continue;
    }
    if (echo > 0) {
      echo = echo > 48 ? Math.floor(echo * 0.5) : 0;
      continue;
    }
    break;
  }
  throw new CtxpackError("LIMIT", "Budget is too small for a pack header");
}

function selectCandidates(
  anchors: readonly ScoredSymbol[],
  parsed: readonly ParsedFile[],
  outlines: boolean,
): Map<string, Candidate> {
  const top = anchors[0]?.score ?? 0;
  const chosen = new Map<string, Candidate>();
  let fulls = 0;
  for (const [index, item] of anchors.entries()) {
    const wantFull =
      fulls < RANK_PARAMS.maxFullBodies &&
      (index < RANK_PARAMS.eagerFull ||
        (top > 0 && item.score >= top * RANK_PARAMS.fullScoreRatio));
    if (wantFull) fulls += 1;
    chosen.set(item.symbol.id, {
      scored: item,
      inclusion: wantFull ? "full" : "signature",
      anchor: true,
      truncated: false,
    });
  }
  if (outlines) addOutlines(chosen, parsed, anchors);
  return chosen;
}

function shrinkFullBodies(
  input: {
    query: string;
    budget: number;
    format: PackFormat;
    warnings: string[];
    stats: PackResult["stats"];
    parsed: ParsedFile[];
  },
  chosen: Map<string, Candidate>,
  truncated: boolean,
  echo: number,
): PackOutput {
  let used = 0;
  let over = truncated;
  const limit = Math.max(8, fullBodyCount(chosen) * 2 + 4);
  for (let pass = 0; pass < limit; pass++) {
    const result = materialize(input, chosen, used, over, echo);
    const rendered = renderPack(result, input.format);
    const next = estimateTokens(rendered);
    if (next <= input.budget && next === used) return { result, rendered };
    if (next <= input.budget) {
      used = next;
      continue;
    }
    over = true;
    if (demoteFullBody(chosen)) continue;
    used = next;
    break;
  }
  const result = materialize(input, chosen, used, true, echo);
  const rendered = renderPack(result, input.format);
  result.used = estimateTokens(rendered);
  return { result, rendered: renderPack(result, input.format) };
}

function fullBodyCount(chosen: Map<string, Candidate>): number {
  let count = 0;
  for (const item of chosen.values()) if (item.inclusion === "full") count += 1;
  return count;
}

function demoteFullBody(chosen: Map<string, Candidate>): boolean {
  const fulls = [...chosen.values()]
    .filter((item) => item.inclusion === "full")
    .sort(
      (a, b) =>
        a.scored.score - b.scored.score || b.scored.symbol.id.localeCompare(a.scored.symbol.id),
    );
  const victim = fulls[0];
  if (!victim) return false;
  if (fulls.length > 1 && victim.textOverride === undefined) {
    victim.inclusion = "signature";
    return true;
  }
  const current = victim.textOverride ?? victim.scored.symbol.body;
  const chopped = chopLines(current, Math.max(24, Math.floor(estimateTokens(current) / 2)));
  if (chopped.length < current.length && estimateTokens(chopped) < estimateTokens(current)) {
    victim.textOverride = chopped;
    victim.truncated = true;
    return true;
  }
  victim.inclusion = "signature";
  delete victim.textOverride;
  return true;
}

function addOutlines(
  chosen: Map<string, Candidate>,
  files: readonly ParsedFile[],
  anchors: readonly ScoredSymbol[],
): void {
  const byFile = new Map<string, ScoredSymbol>();
  for (const anchor of anchors) {
    const current = byFile.get(anchor.symbol.file);
    if (!current || anchor.score > current.score) byFile.set(anchor.symbol.file, anchor);
  }
  for (const file of files) {
    const anchor = byFile.get(file.path);
    if (!anchor) continue;
    let added = 0;
    for (const symbol of file.symbols) {
      if (chosen.has(symbol.id)) continue;
      if (added >= RANK_PARAMS.maxOutlinesPerFile) break;
      chosen.set(symbol.id, {
        scored: {
          symbol,
          bm25: 0,
          graph: 0,
          embedding: 0,
          score: 0,
          factors: [{ name: "graph", score: 0, detail: `outline beside ${anchor.symbol.name}` }],
          reason: `outline beside ${anchor.symbol.name}`,
        },
        inclusion: "signature",
        anchor: false,
        truncated: false,
      });
      added += 1;
    }
  }
}

function chopLines(body: string, tokenBudget: number): string {
  const lines = body.split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const next = [...kept, line].join("\n");
    if (kept.length > 0 && estimateTokens(next) > tokenBudget) break;
    kept.push(line);
  }
  const text = kept.join("\n");
  if (text.length >= body.length) return body;
  return `${text}\n…`;
}

function materialize(
  input: {
    query: string;
    budget: number;
    warnings: string[];
    stats: PackResult["stats"];
    parsed: ParsedFile[];
  },
  chosen: Map<string, Candidate>,
  used: number,
  truncated: boolean,
  echoChars: number,
): PackResult {
  const languages = new Map<string, LanguageId>(
    input.parsed.map((file) => [file.path, file.language]),
  );
  const byFile = new Map<string, Candidate[]>();
  for (const candidate of chosen.values()) {
    const list = byFile.get(candidate.scored.symbol.file) ?? [];
    list.push(candidate);
    byFile.set(candidate.scored.symbol.file, list);
  }
  const files: PackedFile[] = [...byFile.entries()]
    .map(([path, candidates]) => packFile(path, languages.get(path) ?? "typescript", candidates))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  let includedFull = 0;
  let includedSignature = 0;
  for (const file of files) {
    for (const symbol of file.symbols) {
      if (symbol.inclusion === "full") includedFull += 1;
      else includedSignature += 1;
    }
  }
  const query =
    echoChars < input.query.length ? `${input.query.slice(0, echoChars)}…` : input.query;
  return {
    version: PACK_VERSION,
    query,
    budget: input.budget,
    used,
    tokenCounter: TOKEN_COUNTER,
    truncated: truncated || echoChars < input.query.length,
    warnings: input.warnings,
    stats: { ...input.stats, includedFull, includedSignature },
    files,
  };
}

function packFile(path: string, language: LanguageId, candidates: Candidate[]): PackedFile {
  const ordered = [...candidates].sort(
    (a, b) =>
      a.scored.symbol.startLine - b.scored.symbol.startLine ||
      a.scored.symbol.name.localeCompare(b.scored.symbol.name),
  );
  const symbols = ordered.map((candidate) => packSymbol(candidate));
  const best = [...candidates].sort(
    (a, b) =>
      b.scored.score - a.scored.score || a.scored.symbol.id.localeCompare(b.scored.symbol.id),
  )[0];
  return {
    path,
    language,
    score: round4(best?.scored.score ?? 0),
    reason: best?.scored.reason ?? "included",
    symbols,
  };
}

function packSymbol(candidate: Candidate): PackedSymbol {
  const text = emittedText(
    candidate.inclusion,
    candidate.scored.symbol.body,
    candidate.scored.symbol.signature,
    candidate.textOverride,
  );
  const bodyClipped =
    candidate.scored.symbol.body.endsWith("…") &&
    candidate.scored.symbol.body.length >= LIMITS.maxBodyChars - 1;
  return {
    name: candidate.scored.symbol.name,
    kind: candidate.scored.symbol.kind,
    inclusion: candidate.inclusion,
    tokens: textTokens(text),
    score: round4(candidate.scored.score),
    reason: candidate.scored.reason,
    factors: candidate.scored.factors.map(roundFactor),
    text,
    truncated: candidate.truncated || bodyClipped,
    startLine: candidate.scored.symbol.startLine,
    endLine: candidate.scored.symbol.endLine,
    anchor: candidate.anchor,
  };
}

function roundFactor(factor: ScoreFactor): ScoreFactor {
  return { name: factor.name, score: round4(factor.score), detail: factor.detail };
}

function compareScore(a: ScoredSymbol, b: ScoredSymbol): number {
  return (
    b.score - a.score ||
    a.symbol.file.localeCompare(b.symbol.file) ||
    a.symbol.startLine - b.symbol.startLine ||
    a.symbol.name.localeCompare(b.symbol.name) ||
    a.symbol.kind.localeCompare(b.symbol.kind)
  );
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function roundMs(value: number): number {
  return Math.round(value * 10) / 10;
}

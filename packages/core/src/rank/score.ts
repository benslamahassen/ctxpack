import { fileNode, type SymbolGraph } from "../graph/build.js";
import { RANK_PARAMS } from "../limits.js";
import type { ParsedFile, ScoreFactor, SymbolRecord } from "../types.js";
import { Bm25Index } from "./bm25.js";
import { cosine, type Embedder } from "./embed.js";
import { graphProximity } from "./proximity.js";
import { repeatTokens, tokenize } from "./tokenize.js";

export interface ScoredSymbol {
  symbol: SymbolRecord;
  bm25: number;
  graph: number;
  embedding: number;
  score: number;
  factors: ScoreFactor[];
  reason: string;
}

export function scoreCorpus(
  files: readonly ParsedFile[],
  graph: SymbolGraph,
  query: string,
  embedder?: Embedder,
): ScoredSymbol[] {
  const symbols = files.flatMap((file) => file.symbols);
  const queryTokens = tokenize(query);
  const symbolDocs = symbols.map((symbol) => ({
    id: symbol.id,
    tokens: symbolTokens(symbol),
  }));
  const fileDocs = files.map((file) => ({
    id: fileNode(file.path),
    tokens: fileTokens(file),
  }));
  const symbolIndex = new Bm25Index(symbolDocs);
  const fileIndex = new Bm25Index(fileDocs);
  const rawBm25 = new Map<string, number>();
  let maxBm25 = 0;
  for (const symbol of symbols) {
    const combined =
      symbolIndex.score(queryTokens, symbol.id) +
      RANK_PARAMS.fileBm25Mix * fileIndex.score(queryTokens, fileNode(symbol.file));
    rawBm25.set(symbol.id, combined);
    if (combined > maxBm25) maxBm25 = combined;
  }

  const seeds = symbols
    .filter((symbol) => (rawBm25.get(symbol.id) ?? 0) > 0)
    .sort((a, b) => (rawBm25.get(b.id) ?? 0) - (rawBm25.get(a.id) ?? 0) || a.id.localeCompare(b.id))
    .slice(0, RANK_PARAMS.graphSeeds)
    .map((symbol) => ({
      id: symbol.id,
      weight: maxBm25 === 0 ? 0 : (rawBm25.get(symbol.id) ?? 0) / maxBm25,
      label: `${symbol.file}:${symbol.name}`,
    }));
  const proximity = graphProximity(graph, seeds);

  const queryVector = embedder ? embedder.embed(query) : undefined;
  const embedScores = symbols.map((symbol) => {
    if (!embedder || !queryVector) return 0;
    return cosine(
      queryVector,
      embedder.embed(`${symbol.name}\n${symbol.signature}\n${symbol.doc}`),
    );
  });

  const bm25Values = symbols.map((symbol) => rawBm25.get(symbol.id) ?? 0);
  const graphValues = symbols.map((symbol) => proximity.get(symbol.id)?.score ?? 0);
  const bm25Norm = normalize(bm25Values);
  const graphNorm = normalize(graphValues);
  const embedNorm = normalize(embedScores);
  const weightBm25 = embedder ? RANK_PARAMS.weightBm25WithEmbed : RANK_PARAMS.weightBm25;
  const weightGraph = embedder ? RANK_PARAMS.weightGraphWithEmbed : RANK_PARAMS.weightGraph;
  const weightEmbed = embedder ? RANK_PARAMS.weightEmbed : 0;

  return symbols.map((symbol, index) => {
    const bm25 = bm25Norm[index] ?? 0;
    const graphScore = graphNorm[index] ?? 0;
    const embedding = embedNorm[index] ?? 0;
    const exported = symbol.exported ? RANK_PARAMS.exportBoost : 0;
    const score = weightBm25 * bm25 + weightGraph * graphScore + weightEmbed * embedding + exported;
    const factors: ScoreFactor[] = [];
    if (bm25 > 0) {
      const matched = matchedTerms(symbol, queryTokens);
      factors.push({
        name: "bm25",
        score: round4(bm25),
        detail: matched.length > 0 ? `matched ${matched.join(", ")}` : "lexical match",
      });
    }
    const hit = proximity.get(symbol.id);
    if (graphScore > 0 && hit) {
      factors.push({ name: "graph", score: round4(graphScore), detail: hit.via });
    }
    if (embedding > 0) {
      factors.push({
        name: "embedding",
        score: round4(embedding),
        detail: `${embedder?.id ?? "embed"} cosine`,
      });
    }
    if (exported > 0)
      factors.push({ name: "export", score: round4(exported), detail: "exported symbol" });
    return {
      symbol,
      bm25,
      graph: graphScore,
      embedding,
      score,
      factors,
      reason: factors.map((factor) => factor.detail).join("; ") || "included",
    };
  });
}

function symbolTokens(symbol: SymbolRecord): string[] {
  return [
    ...repeatTokens(tokenize(symbol.name), 4),
    ...repeatTokens(tokenize(symbol.file), 2),
    ...repeatTokens(tokenize(symbol.signature), 2),
    ...repeatTokens(tokenize(symbol.doc), 2),
    ...tokenize(symbol.body),
  ];
}

function fileTokens(file: ParsedFile): string[] {
  return [
    ...repeatTokens(tokenize(file.path), 3),
    ...file.symbols.flatMap((symbol) => [
      ...repeatTokens(tokenize(symbol.name), 2),
      ...tokenize(symbol.signature),
    ]),
  ];
}

function matchedTerms(symbol: SymbolRecord, query: readonly string[]): string[] {
  const haystack = new Set(
    tokenize(`${symbol.name} ${symbol.file} ${symbol.signature} ${symbol.doc} ${symbol.body}`),
  );
  const seen = new Set<string>();
  const matched: string[] = [];
  for (const token of query) {
    if (haystack.has(token) && !seen.has(token)) {
      seen.add(token);
      matched.push(token);
    }
  }
  return matched;
}

function normalize(values: readonly number[]): number[] {
  let max = 0;
  for (const value of values) if (value > max) max = value;
  if (max === 0) return values.map(() => 0);
  return values.map((value) => value / max);
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

import { RANK_PARAMS } from "../limits.js";

export interface Bm25Document {
  id: string;
  tokens: readonly string[];
}

export class Bm25Index {
  private readonly k1 = RANK_PARAMS.bm25K1;
  private readonly b = RANK_PARAMS.bm25B;
  private readonly averageLength: number;
  private readonly documentFrequency = new Map<string, number>();
  private readonly termFrequency = new Map<string, Map<string, number>>();
  private readonly lengths = new Map<string, number>();
  private readonly size: number;

  constructor(documents: readonly Bm25Document[]) {
    this.size = documents.length;
    let total = 0;
    for (const document of documents) {
      total += document.tokens.length;
      this.lengths.set(document.id, document.tokens.length);
      const counts = new Map<string, number>();
      const seen = new Set<string>();
      for (const token of document.tokens) {
        counts.set(token, (counts.get(token) ?? 0) + 1);
        if (!seen.has(token)) {
          seen.add(token);
          this.documentFrequency.set(token, (this.documentFrequency.get(token) ?? 0) + 1);
        }
      }
      this.termFrequency.set(document.id, counts);
    }
    this.averageLength = this.size === 0 ? 0 : total / this.size;
  }

  score(query: readonly string[], documentId: string): number {
    const counts = this.termFrequency.get(documentId);
    const length = this.lengths.get(documentId) ?? 0;
    if (!counts || this.size === 0 || this.averageLength === 0 || length === 0) return 0;
    let score = 0;
    for (const term of new Set(query)) {
      const frequency = counts.get(term) ?? 0;
      if (frequency === 0) continue;
      const df = this.documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (this.size - df + 0.5) / (df + 0.5));
      const denominator =
        frequency + this.k1 * (1 - this.b + this.b * (length / this.averageLength));
      score += idf * ((frequency * (this.k1 + 1)) / denominator);
    }
    return score;
  }
}

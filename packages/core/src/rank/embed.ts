import { fnv1a } from "../hash.js";
import { tokenize } from "./tokenize.js";

export interface Embedder {
  readonly id: string;
  embed(text: string): Float64Array;
}

export class HashingEmbedder implements Embedder {
  readonly id = "hash-v1";

  constructor(private readonly dimensions = 256) {}

  embed(text: string): Float64Array {
    const vector = new Float64Array(this.dimensions);
    for (const token of tokenize(text)) {
      const hash = fnv1a(token);
      const index = hash % this.dimensions;
      const sign = (hash & 1) === 0 ? 1 : -1;
      vector[index] = (vector[index] ?? 0) + sign;
    }
    let norm = 0;
    for (const value of vector) norm += value * value;
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < vector.length; i++) vector[i] = (vector[i] ?? 0) / norm;
    }
    return vector;
  }
}

export function cosine(left: Float64Array, right: Float64Array): number {
  const length = Math.min(left.length, right.length);
  let dot = 0;
  for (let i = 0; i < length; i++) dot += (left[i] ?? 0) * (right[i] ?? 0);
  return dot > 0 ? dot : 0;
}

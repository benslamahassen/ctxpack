import { RANK_PARAMS } from "../limits.js";
import type { SymbolGraph } from "../graph/build.js";

export interface ProximityHit {
  score: number;
  depth: number;
  via: string;
}

export function graphProximity(
  graph: SymbolGraph,
  seeds: readonly { id: string; weight: number; label: string }[],
): Map<string, ProximityHit> {
  const best = new Map<string, ProximityHit>();
  const decay = RANK_PARAMS.graphDecay;
  const maxDepth = RANK_PARAMS.graphMaxDepth;
  for (const seed of seeds) {
    if (seed.weight <= 0) continue;
    const queue: { id: string; depth: number }[] = [{ id: seed.id, depth: 0 }];
    const seen = new Set<string>([seed.id]);
    let cursor = 0;
    while (cursor < queue.length) {
      const current = queue[cursor];
      cursor += 1;
      if (!current || current.depth >= maxDepth) continue;
      for (const edge of graph.neighbors.get(current.id) ?? []) {
        if (seen.has(edge.to)) continue;
        seen.add(edge.to);
        const depth = current.depth + 1;
        const score = seed.weight * decay ** depth;
        const previous = best.get(edge.to);
        if (!previous || score > previous.score) {
          best.set(edge.to, {
            score,
            depth,
            via: `${depth} hop from ${seed.label} via ${edge.relation}`,
          });
        }
        queue.push({ id: edge.to, depth });
      }
    }
  }
  return best;
}

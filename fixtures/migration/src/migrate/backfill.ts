import { isStale, type Checkpoint } from "./checkpoint.js";

export type Row = { id: number; legacy: string; next: string | null };

export function backfill(rows: Row[], checkpoint: Checkpoint, generation: number): Row[] {
  if (isStale(checkpoint, generation)) {
    throw new Error("checkpoint is stale");
  }
  return rows.map((row) =>
    row.id <= checkpoint.throughId ? { ...row, next: row.legacy } : row,
  );
}

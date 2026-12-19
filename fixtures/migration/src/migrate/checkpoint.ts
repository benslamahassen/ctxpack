export type Checkpoint = {
  throughId: number;
  generation: number;
};

export function isStale(checkpoint: Checkpoint, generation: number): boolean {
  return checkpoint.generation !== generation;
}

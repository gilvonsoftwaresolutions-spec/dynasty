/** Fakes take a clock and an id counter so tests never depend on the real time. */
export type Clock = () => Date;

export function sequence(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

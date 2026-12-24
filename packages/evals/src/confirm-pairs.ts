/**
 * A pair the judge scores close to the review threshold is flagged in one run and not in the next,
 * and with a handful of predicted pairs one such flag moves precision past its tolerance. So a
 * false pair that was only flagged for review is judged again several times and counted when the
 * median score still reaches the threshold. A merged pair changed the store and always counts, as
 * does every true pair, so recall is unchanged.
 */
export const CONFIRM_SAMPLES = 5;

export interface FalsePair {
  key: string;
  band: string;
  /** Fresh scores, apart from the one that flagged the pair; empty for a merged pair. */
  scores: number[];
  counted: boolean;
}

export async function confirmPairs(
  predicted: Map<string, string>,
  truth: Set<string>,
  reviewAt: number,
  rejudge: (key: string) => Promise<number>
): Promise<{ counted: Set<string>; falsePairs: FalsePair[] }> {
  const counted = new Set<string>();
  const falsePairs: FalsePair[] = [];
  for (const [key, band] of predicted) {
    if (truth.has(key)) {
      counted.add(key);
      continue;
    }
    const scores: number[] = [];
    if (band === "review")
      for (let i = 0; i < CONFIRM_SAMPLES; i++) scores.push(await rejudge(key));
    const median = [...scores].sort((a, b) => a - b)[Math.floor(scores.length / 2)];
    const confirmed = median === undefined || median >= reviewAt;
    if (confirmed) counted.add(key);
    falsePairs.push({ key, band, scores, counted: confirmed });
  }
  return { counted, falsePairs };
}

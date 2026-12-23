import { recencyScore } from "@ynm/index";
import type { MemoryType } from "@ynm/model";

/**
 * Each memory with the recency score recall would give it now, so a client can show how far a
 * memory has faded without knowing the half-lives.
 */
export function withRecency<M extends { type: MemoryType; updatedAt: string }>(
  memories: M[],
  now = new Date()
): (M & { recency: number })[] {
  return memories.map((m) => ({ ...m, recency: recencyScore(m.type, m.updatedAt, now) }));
}

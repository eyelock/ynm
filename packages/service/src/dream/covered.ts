import type { MemoryWithMount, Ynm } from "../ynm.js";

/**
 * A test for the memories no shared memory covers. A covering memory counts unless it is known to
 * be forgotten: its store may not be open here, as with another repository's.
 */
export async function notCovered(
  ynm: Ynm,
  memories: MemoryWithMount[]
): Promise<(m: MemoryWithMount) => boolean> {
  if (!memories.some((m) => m.coveredBy)) return () => true;
  const all = await ynm.list({ includeTombstoned: true });
  const forgotten = new Set(all.filter((m) => m.tombstoned).map((m) => m.memoryId));
  return (m) => !m.coveredBy || forgotten.has(m.coveredBy);
}

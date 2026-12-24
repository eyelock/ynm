import { createHash } from "node:crypto";
import type { IndexedMemory, Packable } from "@ynm/index";
import { BriefSchema } from "@ynm/model";
import type { LastStarts } from "./last-start.js";

export interface BriefSection {
  namespace: string;
  /** What changed since the last start, if anything did, then the items, best first. */
  entries: Packable[];
}

/** An item is remembered by a hash, so its text is never kept outside the store. */
const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/**
 * The briefs of the named namespaces as lines of the block, in the order named. An item past its
 * end date is left out. With the last start of a namespace, new items are marked and a line says
 * how many are new and how many are gone.
 */
export function briefSections(
  namespaces: string[],
  briefs: IndexedMemory[],
  last: LastStarts,
  now: string
): {
  sections: BriefSection[];
  /** When each namespace's newest brief was written. */
  writtenAt: Map<string, string>;
  /** The hashes of each namespace's standing items. */
  hashes: Map<string, string[]>;
  /** The brief each item's entry comes from; the line about what changed comes from none. */
  sources: Map<string, IndexedMemory>;
} {
  const sections: BriefSection[] = [];
  const writtenAt = new Map<string, string>();
  const hashes = new Map<string, string[]>();
  const sources = new Map<string, IndexedMemory>();
  for (const namespace of namespaces) {
    const mine = briefs.filter((b) => b.namespace === namespace);
    for (const b of mine)
      if (b.updatedAt > (writtenAt.get(namespace) ?? "")) writtenAt.set(namespace, b.updatedAt);
    const items = mine
      .flatMap((from) =>
        (BriefSchema.safeParse(from.state?.current.data).data?.items ?? []).map((i) => ({
          ...i,
          from,
        }))
      )
      .filter((i) => !i.validTo || Date.parse(i.validTo) > Date.parse(now))
      .sort((a, b) => a.rank - b.rank);
    const current = new Set(items.map((i) => hash(i.text)));
    hashes.set(namespace, [...current]);
    const before = last[namespace] && new Set(last[namespace].items);
    const added = before ? [...current].filter((h) => !before.has(h)).length : 0;
    const removed = before ? [...before].filter((h) => !current.has(h)).length : 0;
    const template = mine[0];
    const entry = (id: string, line: string): Packable => ({
      ...(template as IndexedMemory),
      memoryId: `brief:${namespace}#${id}`,
      namespace,
      tags: [],
      line,
    });
    const entries: Packable[] = items.map((i, n) => {
      const isNew = before && !before.has(hash(i.text)) ? "new, " : "";
      const e = entry(String(n), `- (${isNew}${i.kind}) ${i.text.replace(/\s*[\r\n]+\s*/g, " ")}`);
      sources.set(e.memoryId, i.from);
      return e;
    });
    if (added || removed) {
      const line = `- Brief of ${namespace} since the last start here: ${added} new, ${removed} removed.`;
      // A brief that is gone altogether leaves no memory to stand on.
      entries.unshift({ ...entry("changes", line), type: "reflective", pinned: false });
    }
    if (entries.length || mine.length) sections.push({ namespace, entries });
  }
  return { sections, writtenAt, hashes, sources };
}

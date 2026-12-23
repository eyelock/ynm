import { OCCURRENCE_TAG } from "@ynm/model";
import { estimateTokens } from "./tokens.js";
import type { IndexedMemory, Ranked } from "./types.js";

export interface ContextBlock {
  markdown: string;
  included: string[];
  tokens: number;
  truncated: boolean;
}

/**
 * Token allowances for namespaces held to a share of the budget. Bucket 0 is what is left for
 * the namespaces with no share; each shared one has its own.
 */
export interface Allowances {
  bucket(namespace: string): number;
  left: number[];
}

export function allowances(
  namespaces: ReadonlyArray<{ namespace: string; share?: number }>,
  budgetTokens: number,
  title = "Memory"
): Allowances {
  const room = Math.max(0, budgetTokens - estimateTokens(`## ${title}\n`));
  const shared = namespaces.filter((n) => n.share !== undefined);
  const own = shared.map((n) => Math.floor((room * (n.share as number)) / 100));
  return {
    bucket: (namespace) =>
      shared.findIndex((n) => `${namespace}/`.startsWith(`${n.namespace}/`)) + 1,
    left: [room - own.reduce((a, b) => a + b, 0), ...own],
  };
}

function line(m: IndexedMemory): string {
  const tags = m.tags.length ? ` [${m.tags.join(", ")}]` : "";
  return `- (${m.type}${m.pinned ? ", pinned" : ""}) ${m.summary || m.content.split("\n")[0] || ""}${tags}`;
}

/**
 * The always-in-context tier (ADR-005): pinned memories first, then ranked ones, packed to a
 * token budget. One line per memory so the block stays cheap; full content is a recall away.
 * Occurrences (the reserved occurrence tag) are left out, pinned or not: one event among many
 * repeats is not standing context, and reflection writes the memory that is.
 * A line that does not fit is passed over, and later ones that do are still packed. With
 * `held`, a line must also fit its namespace's allowance.
 * When nothing fits the markdown is empty, not a bare heading: each surface says "no memory" in
 * its own words.
 */
export function buildContext(
  pinned: IndexedMemory[],
  ranked: Ranked[],
  byId: Map<string, IndexedMemory>,
  budgetTokens: number,
  title = "Memory",
  held?: Allowances
): ContextBlock {
  const header = `## ${title}\n`;
  let tokens = estimateTokens(header);
  const lines: string[] = [];
  const included: string[] = [];
  let truncated = false;
  const push = (m: IndexedMemory): void => {
    if (m.tags.includes(OCCURRENCE_TAG)) return;
    const l = line(m);
    const t = estimateTokens(l);
    const bucket = held?.bucket(m.namespace) ?? 0;
    if (tokens + t > budgetTokens || (held && t > (held.left[bucket] ?? 0))) {
      truncated = true;
      return;
    }
    if (held) held.left[bucket] = (held.left[bucket] ?? 0) - t;
    tokens += t;
    lines.push(l);
    included.push(m.memoryId);
  };
  for (const m of pinned) push(m);
  for (const r of ranked) {
    if (included.includes(r.memoryId)) continue;
    const m = byId.get(r.memoryId);
    if (m) push(m);
  }
  if (!lines.length) return { markdown: "", included, tokens: 0, truncated };
  return { markdown: `${header}${lines.join("\n")}\n`, included, tokens, truncated };
}

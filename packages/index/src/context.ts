import { OCCURRENCE_TAG, summarize } from "@ynm/model";
import { estimateTokens } from "./tokens.js";
import type { IndexedMemory, Ranked } from "./types.js";

export interface ContextBlock {
  markdown: string;
  included: string[];
  tokens: number;
  truncated: boolean;
  /** How many memories of those asked for did not make it in; sized blocks only. */
  leftOut?: number;
}

/** What a block of text costs against the budget: estimated tokens, or characters. */
export type Cost = (text: string) => number;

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
  title = "Memory",
  cost: Cost = estimateTokens
): Allowances {
  const room = Math.max(0, budgetTokens - cost(`## ${title}\n`));
  const shared = namespaces.filter((n) => n.share !== undefined);
  const own = shared.map((n) => Math.floor((room * (n.share as number)) / 100));
  return {
    bucket: (namespace) =>
      shared.findIndex((n) => `${namespace}/`.startsWith(`${n.namespace}/`)) + 1,
    left: [room - own.reduce((a, b) => a + b, 0), ...own],
  };
}

/**
 * A summary derived from long content ends in "..."; a block that prints items in full shows the
 * whole first line instead.
 */
function fullText(m: IndexedMemory): string {
  const first = m.content.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "";
  if (!m.summary || m.summary === summarize(m.content)) return first.replace(/^#+\s*/, "").trim();
  return m.summary;
}

function line(m: IndexedMemory, full: boolean): string {
  const tags = m.tags.length ? ` [${m.tags.join(", ")}]` : "";
  const text = full ? fullText(m) : m.summary || m.content.split("\n")[0] || "";
  return `- (${m.type}${m.pinned ? ", pinned" : ""}) ${text}${tags}`;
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
  held?: Allowances,
  opts: { cost?: Cost; full?: boolean } = {}
): ContextBlock {
  const cost = opts.cost ?? estimateTokens;
  const header = `## ${title}\n`;
  let spent = cost(header);
  const lines: string[] = [];
  const included: string[] = [];
  let truncated = false;
  const push = (m: IndexedMemory): void => {
    if (m.tags.includes(OCCURRENCE_TAG)) return;
    const l = line(m, !!opts.full);
    // A character budget counts the newline too; the token estimate never has.
    const t = opts.cost ? cost(`${l}\n`) : cost(l);
    const bucket = held?.bucket(m.namespace) ?? 0;
    if (spent + t > budgetTokens || (held && t > (held.left[bucket] ?? 0))) {
      truncated = true;
      return;
    }
    if (held) held.left[bucket] = (held.left[bucket] ?? 0) - t;
    spent += t;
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
  const markdown = `${header}${lines.join("\n")}\n`;
  return { markdown, included, tokens: opts.cost ? estimateTokens(markdown) : spent, truncated };
}

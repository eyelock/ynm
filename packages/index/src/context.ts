import { OCCURRENCE_TAG, summarize } from "@ynm/model";
import { estimateTokens } from "./tokens.js";
import type { IndexedMemory, Ranked } from "./types.js";

/** An entry of a block: a memory, or a line already written (a brief's item) that stands as it is. */
export type Packable = IndexedMemory & { line?: string };

/**
 * Why a memory is in a block: it is pinned, a brief's items are printed from it, it is among the
 * newest of a configured tag, it is `newest`, or it ranked high enough. `newest` means one of the
 * two newest semantic or procedural memories of the first named namespace or of `@me`, or one
 * written with an end date since its namespace's brief.
 */
export type ContextReason = "pinned" | "brief" | "tag" | "newest" | "rank";

export interface Included {
  id: string;
  reason: ContextReason;
  /** The configured tag, when the reason is `tag`. */
  tag?: string;
}

export interface ContextBlock {
  markdown: string;
  included: string[];
  tokens: number;
  truncated: boolean;
  /**
   * Each memory in the block and why, in the order printed. Unlike `included` it names a brief,
   * whose items are lines and not memories.
   */
  reasons?: Included[];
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
 * The text of an item in a block that prints items in full: all of the content, or the summary its
 * writer gave, which stands for it (a summary derived from the content does not). Leading and
 * trailing blank lines go, as does a heading's `#` on the first line.
 */
function fullText(m: IndexedMemory): string[] {
  const own = m.summary && m.summary !== summarize(m.content);
  const lines = (own ? m.summary : m.content).split(/\r\n|[\n\r\u2028\u2029]/);
  const start = lines.findIndex((l) => l.trim().length > 0);
  if (start < 0) return [""];
  const [first = "", ...rest] = lines.slice(start);
  const out = [first.replace(/^#+\s*/, "").trim(), ...rest.map((l) => l.trimEnd())];
  while (out.length > 1 && !out[out.length - 1]) out.pop();
  return out;
}

/**
 * One item of a block. Lines after the first are indented under it, so none of them can be read as
 * an item or a heading of the block.
 */
function item(m: Packable, full: boolean): string {
  if (m.line !== undefined) return m.line;
  const tags = m.tags.length ? ` [${m.tags.join(", ")}]` : "";
  const [first = "", ...rest] = full ? fullText(m) : [m.summary || m.content.split("\n")[0] || ""];
  const head = `- (${m.type}${m.pinned ? ", pinned" : ""}) ${first}${tags}`;
  return [head, ...rest.map((l) => (l ? `  ${l}` : ""))].join("\n");
}

/**
 * The always-in-context tier (ADR-005): pinned memories first, then ranked ones, packed to a
 * token budget. With `full`, an item is all of its memory, on as many lines as that takes;
 * without, it is one line so the block stays cheap, and full content is a recall away.
 * Occurrences (the reserved occurrence tag) are left out, pinned or not: one event among many
 * repeats is not standing context, and reflection writes the memory that is.
 * An item that does not fit is passed over, and later ones that do are still packed. With
 * `held`, an item must also fit its namespace's allowance.
 * When nothing fits the markdown is empty, not a bare heading: each surface says "no memory" in
 * its own words.
 */
export function buildContext(
  pinned: Packable[],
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
  const push = (m: Packable): void => {
    if (m.tags.includes(OCCURRENCE_TAG)) return;
    const l = item(m, !!opts.full);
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

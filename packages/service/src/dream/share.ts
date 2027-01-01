import {
  COMMON_NAMESPACE,
  isBrief,
  isShareCandidate,
  OCCURRENCE_TAG,
  SHARE_CANDIDATE_SCHEMA,
  SHARE_CANDIDATE_TAG,
  ShareCandidateSchema,
  summarize,
} from "@ynm/model";
import { z } from "zod";
import { APPROVED, settle } from "../consent.js";
import { findRedactions } from "../redaction.js";
import type { MemoryWithMount } from "../ynm.js";
import { notCovered } from "./covered.js";
import { addUsage, type DreamContext, emptyReport, noteJudge, type PassReport } from "./types.js";

/** Groups of similar memories the writer is given in one call. */
export const SHARE_BATCH = 20;
/** Other namespaces one group reaches into, at most (or the threshold less one, if more). */
const GROUP_NAMESPACES = 7;
/** Characters of each memory the writer sees. */
const MEMORY_CHARS = 400;
/** This many words in a row from a source make a candidate a quotation. */
const QUOTE_WORDS = 5;
/** Namespace segments that are ordinary words, so a candidate may use them. */
const PLAIN_SEGMENTS = new Set(["user", "common", "session", "project", "repo", "team", "org"]);

export const SHARE_INSTRUCTIONS = [
  "You look for one idea that an agent's memory holds separately in several places.",
  "The input has `groups` of memories that use similar words. Each memory has an `id` and a `place`; memories with the same `place` come from the same place.",
  "For each group, report an idea (a rule, preference, procedure or lesson) only if memories from at least `minPlaces` different places each state that same idea. Similar topics are not the same idea. Most groups have none.",
  "For each idea give `group`, `members` (the ids of the memories that state it) and `text`: the idea in one or two sentences of neutral, general words.",
  "`text` must not quote or closely copy any memory, and must not name a place, project, repository, person, path or anything else that shows where it came from.",
].join("\n");

const DraftSchema = z.object({
  ideas: z.array(
    z.object({
      group: z.string(),
      members: z.array(z.string()),
      text: z.string().min(1).max(500),
    })
  ),
});

const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Patterns for the names that would tell a reader which namespace a text came from: the full path
 * and each segment, a hyphenated or underscored name also in its spaced form.
 */
function namesOf(namespaces: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const namespace of namespaces) {
    const segments = namespace.split("/");
    if (segments.length > 1) out.add(literal(namespace));
    for (const segment of segments) {
      if (segment.length < 3 || PLAIN_SEGMENTS.has(segment)) continue;
      out.add(literal(segment));
      const parts = segment.split(/[-_.]+/).filter(Boolean);
      if (parts.length > 1) out.add(parts.map(literal).join("[-_.\\s]+"));
    }
  }
  return [...out];
}

/** Why a candidate's wording may not be kept, or undefined when it may. */
export function wordingProblem(
  text: string,
  sources: string[],
  namespaces: Iterable<string>
): "namespace" | "quotation" | undefined {
  for (const name of namesOf(namespaces))
    if (new RegExp(`(?<![\\p{L}\\p{N}])(?:${name})(?![\\p{L}\\p{N}])`, "iu").test(text))
      return "namespace";
  if (/["“”«»]/.test(text)) return "quotation";
  const said = words(text);
  for (const source of sources) {
    const from = ` ${words(source).join(" ")} `;
    for (let i = 0; i + QUOTE_WORDS <= said.length; i++)
      if (from.includes(` ${said.slice(i, i + QUOTE_WORDS).join(" ")} `)) return "quotation";
  }
  return undefined;
}

/** Why the pass itself drops a waiting candidate, which is not a reviewer's decision. */
const SOURCE_GONE = "a memory it was drawn from is gone";

/** A candidate already written, pending or decided. */
interface Earlier {
  sources: string[];
  pending: boolean;
}

/**
 * Whether an idea drawn from `sources` was proposed before: it shares two or more sources with a
 * candidate that is still waiting, or with a decided one and brings no memory that one lacked.
 */
function proposed(sources: string[], earlier: Earlier[]): boolean {
  return earlier.some((c) => {
    const shared = sources.filter((id) => c.sources.includes(id)).length;
    return shared >= 2 && (c.pending || shared === sources.length);
  });
}

function textOf(m: MemoryWithMount): string {
  return (m.current.content ?? "").slice(0, MEMORY_CHARS);
}

/**
 * The share pass: the same idea held in several namespaces of one store is proposed, in neutral
 * words, as a candidate in the review queue. Similar memories are grouped with the local index;
 * only the Writer reads them to find ideas, never a judge. The candidate is personal, says in how many
 * namespaces the idea was found and never which. Off unless `dream.share.enabled`.
 */
export async function share(ctx: DreamContext): Promise<PassReport> {
  const r = emptyReport();
  const { enabled, minNamespaces } = ctx.config.share;
  if (!enabled) return r;
  // Candidates are compared across every namespace, whatever this run is restricted to.
  const all = await ctx.ynm.list({ includeTombstoned: true });
  const live = new Map(all.filter((m) => !m.tombstoned).map((m) => [m.memoryId, m]));
  const earlier: Earlier[] = [];
  for (const m of all.filter(isShareCandidate)) {
    const data = ShareCandidateSchema.safeParse(m.current.data).data;
    if (!data || m.tombstoneReason === SOURCE_GONE) continue;
    const pending = !m.tombstoned && m.needsReview;
    // A decided candidate still counts when a source is gone: its other sources are not new.
    if (!pending || data.sources.every((id) => live.has(id))) {
      // A source that changed before or after an approval is new again, so it may be proposed.
      const counted = m.tombstoneReason?.startsWith(APPROVED)
        ? data.sources.filter((id) => live.get(id)?.current.id === data.versions?.[id])
        : data.sources;
      earlier.push({ sources: counted, pending });
      if (pending && ctx.config.share.consent && !ctx.dryRun) await tidy(ctx, r, m, live);
    } else if (!ctx.dryRun) {
      // Its text may hold what a forgotten memory said, so it goes, and what is left is read again.
      await ctx.ynm.forget({ memoryId: m.memoryId, reason: SOURCE_GONE });
      r.changed.push(m.memoryId);
      for (const id of data.sources) {
        const source = live.get(id);
        if (!source?.shareRead) continue;
        await ctx.ynm.annotate({ memoryId: id, data: { shareRead: "" } });
        source.shareRead = "";
      }
    }
  }
  // An endpoint off this machine is not asked about personal memories.
  const personalAllowed = !ctx.writer.hosted;
  const uncovered = await notCovered(ctx.ynm, [...live.values()]);
  const eligible = [...live.values()].filter(
    (m) =>
      uncovered(m) &&
      (!ctx.namespace ||
        m.namespace === ctx.namespace ||
        m.namespace.startsWith(`${ctx.namespace}/`)) &&
      m.namespace !== COMMON_NAMESPACE &&
      !m.namespace.startsWith("session/") &&
      m.type !== "working" &&
      (personalAllowed || m.level === "distributed") &&
      !m.tags.includes(OCCURRENCE_TAG) &&
      !isBrief(m) &&
      !isShareCandidate(m)
  );
  const names = new Set([...live.values()].map((m) => m.namespace));
  for (const mount of [...new Set(eligible.map((m) => m.mount))].sort()) {
    const store = eligible.filter((m) => m.mount === mount);
    if (new Set(store.map((m) => m.namespace)).size < minNamespaces) continue;
    await shareStore(ctx, r, store, { names, earlier });
  }
  return r;
}

/** Starts the time to answer a waiting candidate, and applies the answers so far. */
async function tidy(
  ctx: DreamContext,
  r: PassReport,
  candidate: MemoryWithMount,
  live: Map<string, MemoryWithMount>
): Promise<void> {
  const { ynm, config } = ctx;
  const now = ctx.now();
  if (!candidate.consentAsked) {
    await ynm.annotate({
      memoryId: candidate.memoryId,
      data: { consentAsked: now.toISOString() },
    });
    candidate.consentAsked = now.toISOString();
  }
  try {
    const { outcome, judged } = await settle(
      { ynm, config, now, models: { judge: ctx.judge, writer: ctx.writer } },
      candidate,
      live
    );
    if (judged) {
      r.judged += 1;
      addUsage(r.usage, judged.judgment.usage);
      noteJudge(r, judged.judge, judged.judgment);
    }
    if (outcome === "dropped") r.changed.push(candidate.memoryId);
    if (outcome === "unchecked") {
      r.skipped += 1;
      r.notes.push("share: a candidate waits for a source check, which needs a Writer");
    }
  } catch (e) {
    r.notes.push(`share: a source check failed: ${(e as Error).message}`);
    r.skipped += 1;
  }
}

interface Known {
  names: Set<string>;
  earlier: Earlier[];
}

/** A seed memory's nearest neighbour in each other namespace, when there are enough of those. */
async function groupOf(
  ctx: DreamContext,
  seed: MemoryWithMount,
  byId: Map<string, MemoryWithMount>
): Promise<MemoryWithMount[] | undefined> {
  const { minNamespaces } = ctx.config.share;
  const hits = await ctx.ynm.recall(
    {
      text: `${seed.current.summary ?? ""} ${textOf(seed)}`.slice(0, 2000),
      mount: seed.mount,
      rerank: false,
      limit: 200,
    },
    { everywhere: true }
  );
  const nearest = new Map([[seed.namespace, seed]]);
  for (const h of hits) {
    const m = byId.get(h.memoryId);
    if (m && !nearest.has(m.namespace)) nearest.set(m.namespace, m);
    if (nearest.size > Math.max(GROUP_NAMESPACES, minNamespaces - 1)) break;
  }
  return nearest.size >= minNamespaces ? [...nearest.values()] : undefined;
}

async function shareStore(
  ctx: DreamContext,
  r: PassReport,
  store: MemoryWithMount[],
  { names, earlier }: Known
): Promise<void> {
  const byId = new Map(store.map((m) => [m.memoryId, m]));
  const unread = store.filter((m) => m.shareRead !== m.current.id);
  if (!unread.length) return;
  const groups: MemoryWithMount[][] = [];
  const grouped = new Set<string>();
  const seeded = new Map<MemoryWithMount[], MemoryWithMount[]>();
  const alone: MemoryWithMount[] = [];
  for (const seed of unread) {
    if (grouped.has(seed.memoryId)) continue;
    const group = await groupOf(ctx, seed, byId);
    if (!group) {
      alone.push(seed);
      continue;
    }
    groups.push(group);
    for (const m of group) grouped.add(m.memoryId);
    seeded.set(group, []);
  }
  // A memory is read once the call holding the first group it is in has answered.
  const placed = new Set<string>();
  for (const group of groups)
    for (const m of group) {
      if (placed.has(m.memoryId) || m.shareRead === m.current.id) continue;
      placed.add(m.memoryId);
      seeded.get(group)?.push(m);
    }
  r.candidates += groups.length;
  if (!ctx.judging) return;
  if (ctx.writer.name === "none") {
    if (groups.length) {
      r.skipped += groups.length;
      r.fallback = true;
      r.notes.push("share needs a Writer to compare memories; none is configured");
    }
    return;
  }
  const read = [...alone];
  let refused = 0;
  for (let at = 0; at < groups.length; at += SHARE_BATCH) {
    const batch = groups.slice(at, at + SHARE_BATCH);
    try {
      refused += await propose(ctx, r, batch, { names, earlier });
      read.push(...batch.flatMap((g) => seeded.get(g) ?? []));
    } catch (e) {
      r.notes.push(`share: a batch of groups was not read: ${(e as Error).message}`);
      r.skipped += batch.length;
      r.fallback = true;
    }
  }
  if (refused)
    r.notes.push(
      `share: ${refused} drafts left out for quoting, naming a namespace or holding a secret`
    );
  if (ctx.dryRun) return;
  for (const m of read)
    await ctx.ynm.annotate({ memoryId: m.memoryId, data: { shareRead: m.current.id } });
}

/** One writer call, and a candidate for each idea that passes; returns the drafts refused. */
async function propose(
  ctx: DreamContext,
  r: PassReport,
  groups: MemoryWithMount[][],
  { names, earlier }: Known
): Promise<number> {
  const { minNamespaces } = ctx.config.share;
  const ids = new Map<string, MemoryWithMount>();
  const places = new Map<string, string>();
  const state = {
    minPlaces: minNamespaces,
    groups: groups.map((group, g) => ({
      group: `g${g + 1}`,
      memories: group.map((m) => {
        const id = `m${ids.size + 1}`;
        ids.set(id, m);
        const place = places.get(m.namespace) ?? `p${places.size + 1}`;
        places.set(m.namespace, place);
        return { id, place, content: textOf(m) };
      }),
    })),
  };
  const written = await ctx.writer.write({
    instructions: SHARE_INSTRUCTIONS,
    state,
    schema: DraftSchema,
    schemaName: "share",
  });
  addUsage(r.usage, written.usage);
  let refused = 0;
  // Any memory in the call can be copied from, not only the ones a draft lists.
  const seen = [...ids.values()].flatMap((m) => [m.current.content ?? "", m.current.summary ?? ""]);
  for (const idea of written.value.ideas) {
    const group = groups[Number(idea.group.slice(1)) - 1];
    if (!group) continue;
    const found = [...new Set(idea.members)].flatMap((id) => {
      const m = ids.get(id);
      return m && group.includes(m) ? [m] : [];
    });
    const namespaces = new Set(found.map((m) => m.namespace)).size;
    if (namespaces < minNamespaces) continue;
    r.judged += 1;
    const text = idea.text.trim();
    const sources = found.map((m) => m.memoryId);
    if (wordingProblem(text, seen, names) || findRedactions(text, ctx.ynm.redactionRules).length) {
      refused += 1;
      continue;
    }
    if (proposed(sources, earlier)) continue;
    earlier.push({ sources, pending: true });
    if (ctx.dryRun) continue;
    const { memoryId } = await ctx.ynm.remember(
      {
        type: "reflective",
        level: "personal",
        // Named, so the session's save setting does not file it.
        namespace: ctx.ynm.defaultNamespace("personal"),
        content: text,
        summary: summarize(text),
        tags: [SHARE_CANDIDATE_TAG],
        data: {
          namespaces,
          sources,
          versions: Object.fromEntries(found.map((m) => [m.memoryId, m.current.id])),
        },
        dataSchema: SHARE_CANDIDATE_SCHEMA,
      },
      undefined,
      { personalStaysLocal: true }
    );
    await ctx.ynm.annotate({
      memoryId,
      ...(ctx.config.share.consent ? { data: { consentAsked: ctx.now().toISOString() } } : {}),
      needsReview: true,
      reason: `proposed as shared: found in ${namespaces} namespaces`,
    });
    r.changed.push(memoryId);
    r.flagged.push(memoryId);
  }
  return refused;
}

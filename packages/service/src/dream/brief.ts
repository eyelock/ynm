import {
  BRIEF_DATA_SCHEMA,
  type Brief,
  type BriefItem,
  BriefSchema,
  briefSubject,
  isBrief,
  type Level,
} from "@ynm/model";
import { z } from "zod";
import { judgeFor } from "../judge-gate.js";
import type { MemoryWithMount } from "../ynm.js";
import { BRIEF_QUESTIONS } from "./questions.js";
import {
  addUsage,
  type DreamContext,
  emptyReport,
  noteJudge,
  type PassReport,
  storedJudgment,
} from "./types.js";

/** New memories the writer is given in one call. */
export const BRIEF_BATCH = 40;

export const BRIEF_INSTRUCTIONS = [
  "You maintain the brief of one namespace of an agent's memory: a short ranked list of the rules and current facts a new session needs.",
  "The input has `items`, the brief as it stands, best first, and `memories`, written since it was last made.",
  "Answer with the whole new brief, most important first. For an item that stays as it is, give only `keep` with its id.",
  "For a new or changed item give `text`, `kind` and `sources`, the ids of the memories it is drawn from; to merge or rewrite items, also list their ids in `replaces`.",
  "A `rule` says what to do, or what keeps happening. Draw one from two or more memories that show the same thing, or from a single memory marked `standsAlone`. A `fact` says what is true now.",
  "State only what the memories support, in one or two sentences, with absolute dates. Leave out one-off detail that will not matter to a later session.",
].join("\n");

const DraftSchema = z.object({
  items: z.array(
    z.object({
      keep: z.string().optional(),
      text: z.string().min(1).max(500).optional(),
      kind: z.enum(["rule", "fact"]).optional(),
      sources: z.array(z.string()).default([]),
      replaces: z.array(z.string()).default([]),
    })
  ),
});

/** An item while the pass works on it; rank is its place in the list. */
type Item = Omit<BriefItem, "rank">;

/** The brief's text: what a person or a search reads. */
export function renderBrief(items: ReadonlyArray<{ text: string }>): string {
  return items.length
    ? items.map((i, n) => `${n + 1}. ${i.text.replace(/\s*\n\s*/g, " ")}`).join("\n")
    : "No items.";
}

/**
 * The items of several briefs as one list, by rank, the first brief ahead on a tie. The same text
 * twice is one item, resting on both sets of sources.
 */
function carryOver(briefs: MemoryWithMount[]): Item[] {
  const ranked = briefs
    .flatMap((b) => BriefSchema.safeParse(b.current.data).data?.items ?? [])
    .sort((a, b) => a.rank - b.rank);
  const byText = new Map<string, Item>();
  for (const { rank: _, ...item } of ranked) {
    const same = byText.get(item.text);
    if (!same) {
      byText.set(item.text, item);
      continue;
    }
    const ends = [same.validTo, item.validTo];
    byText.set(item.text, {
      ...same,
      sources: [...new Set([...same.sources, ...item.sources])],
      validTo: ends.every((e) => !!e) ? (ends as string[]).sort().at(-1) : undefined,
    });
  }
  return [...byText.values()];
}

/** The best-ranked items that fit; from the first that does not, the rest give way. */
function trim(items: Item[], maxChars: number): Item[] {
  let n = items.length;
  while (n > 0 && renderBrief(items.slice(0, n)).length > maxChars) n -= 1;
  return items.slice(0, n);
}

function ended(at: string | null | undefined, now: number): boolean {
  return !!at && Date.parse(at) <= now;
}

/** An item ends when the last of its sources does, and only if every one of them says when. */
function endOf(sources: string[], byId: Map<string, MemoryWithMount>): string | undefined {
  const ends = sources.map((id) => byId.get(id)?.current.validTo);
  if (!ends.length || ends.some((e) => !e)) return undefined;
  return (ends as string[]).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
}

/**
 * The items still standing: not past their end, and with every source still there. A source merged
 * or promoted away is followed to the memory that absorbed it. An item that lost a source, forgotten
 * say, is dropped whole, since its text may hold what that source said; the sources it has left are
 * `orphaned`, to be read again. `byId` and `heirs` hold only what the brief may be made from, so a
 * shared store's brief never follows a source out of that store.
 */
function standing(
  items: Item[],
  byId: Map<string, MemoryWithMount>,
  heirs: Map<string, string[]>,
  now: number
): { items: Item[]; orphaned: Set<string>; lost: number } {
  const orphaned = new Set<string>();
  let lost = 0;
  const live = (id: string, seen = new Set<string>()): string | undefined => {
    if (byId.has(id)) return id;
    if (seen.has(id)) return undefined;
    seen.add(id);
    for (const heir of heirs.get(id) ?? []) {
      const found = live(heir, seen);
      if (found) return found;
    }
    return undefined;
  };
  const kept = items.flatMap((i) => {
    if (ended(i.validTo, now)) return [];
    const found = i.sources.map((id) => live(id));
    const sources = [...new Set(found.flatMap((id) => id ?? []))];
    if (found.every((id) => !!id)) return [{ ...i, sources }];
    lost += 1;
    for (const id of sources) orphaned.add(id);
    return [];
  });
  return { items: kept, orphaned, lost };
}

/**
 * The brief pass: reflective memories for each namespace, each a ranked list of rules and current
 * facts (`BriefSchema`), made from the current brief and the memories it has not read yet. Shared
 * memory is briefed one store at a time, each brief made from and kept in its own store (`plan`);
 * only a personal brief is made from more than one. Every new or changed item is checked against
 * its sources. A namespace whose writer, judge or write fails keeps its last
 * brief, less any item that lost a source, and its memories stay unread. The pass forgets no memory; the only thing it retires is a
 * brief that another brief has replaced.
 */
export async function brief(ctx: DreamContext): Promise<PassReport> {
  const r = emptyReport();
  const all = await ctx.ynm.list({ namespace: ctx.namespace, includeTombstoned: false });
  // Sources can have been absorbed by a memory in any namespace (promotion moves it).
  const everything = ctx.namespace ? await ctx.ynm.list({ includeTombstoned: false }) : all;
  const anywhere = sourceIndex(everything);
  const stores = new Map<string, Sources>();
  const namespaces = new Map<string, MemoryWithMount[]>();
  for (const m of all) {
    if (m.namespace.startsWith("session/")) continue;
    if (ctx.exact && m.namespace !== ctx.namespace) continue;
    namespaces.set(m.namespace, [...(namespaces.get(m.namespace) ?? []), m]);
  }
  for (const [namespace, memories] of [...namespaces].sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const target of plan(namespace, memories)) {
      const { store } = target;
      let sources = anywhere;
      if (store) {
        sources = stores.get(store) ?? sourceIndex(everything.filter((m) => m.mount === store));
        stores.set(store, sources);
      }
      await briefNamespace(ctx, r, namespace, target, sources);
    }
  }
  return r;
}

/**
 * The memories of one namespace the next brief pass would read as new: those a brief is made from
 * (`plan`) that have not been read in their current version.
 */
export function unreadForBrief(
  namespace: string,
  memories: MemoryWithMount[],
  now: number
): MemoryWithMount[] {
  return plan(namespace, memories).flatMap(({ store, memories: from, briefs }) => {
    const briefed = store ? briefs.some((b) => b.level === "distributed") : briefs.length > 0;
    return from.filter(
      (m) =>
        !isBrief(m) && (!briefed || m.briefed !== m.current.id) && !ended(m.current.validTo, now)
    );
  });
}

/** What a brief's sources are looked up in: the memories by id, and what absorbed each. */
interface Sources {
  byId: Map<string, MemoryWithMount>;
  heirs: Map<string, string[]>;
}

function sourceIndex(memories: MemoryWithMount[]): Sources {
  const byId = new Map(memories.filter((m) => !isBrief(m)).map((m) => [m.memoryId, m]));
  const heirs = new Map<string, string[]>();
  for (const m of byId.values())
    for (const l of m.links)
      if (l.rel === "derives-from") heirs.set(l.to, [...(heirs.get(l.to) ?? []), m.memoryId]);
  return { byId, heirs };
}

/** One brief to make. */
interface Target {
  /** The shared store it is made from and kept in; absent for a personal brief. */
  store?: string;
  /** The memories it is made from. */
  memories: MemoryWithMount[];
  /** The briefs it replaces, newest first. */
  briefs: MemoryWithMount[];
}

/**
 * The briefs a namespace gets. A namespace other than someone's own `user/<id>` that holds shared
 * memory, and any namespace holding nothing personal, gets one for each shared store, so one
 * store's text never reaches another. Otherwise it gets one personal brief, made from everything.
 */
function plan(namespace: string, memories: MemoryWithMount[]): Target[] {
  const shared =
    !namespace.startsWith("user/") &&
    memories.some((m) => !isBrief(m) && m.level === "distributed");
  if (!shared && memories.some((m) => m.level === "personal"))
    return [{ memories, briefs: memories.filter(isBrief) }];
  const inStores = memories.filter((m) => m.level === "distributed");
  return [...new Set(inStores.map((m) => m.mount))].sort().map((store) => ({
    store,
    memories: inStores.filter((m) => m.mount === store),
    // A personal brief left in a namespace that is now shared is replaced too.
    briefs: memories.filter((m) => isBrief(m) && (m.level === "personal" || m.mount === store)),
  }));
}

async function briefNamespace(
  ctx: DreamContext,
  r: PassReport,
  namespace: string,
  { store, memories, briefs }: Target,
  { byId, heirs }: Sources
): Promise<void> {
  const config = ctx.config.brief;
  const now = ctx.now().getTime();
  const level: Level = store ? "distributed" : "personal";
  // The live briefs this one starts from, all carried over before any is retired. A shared brief
  // starts only from its store's: the text of a personal one stays personal.
  const live = store ? briefs.filter((m) => m.level === level) : briefs;
  // `list` is newest first.
  const current = live.find((m) => m.level === level) ?? live[0];
  const before = current ? carryOver([current, ...live.filter((m) => m !== current)]) : [];
  const stood = standing(before, byId, heirs, now);
  const { orphaned, lost } = stood;
  let items = stood.items;
  // A memory's mark says it was read, not that a brief still holds what came of it: with no live
  // brief, everything is read again, and so is what is left of a dropped item.
  const unread = memories
    .filter(
      (m) =>
        !isBrief(m) &&
        (!current || orphaned.has(m.memoryId) || m.briefed !== m.current.id) &&
        !ended(m.current.validTo, now)
    )
    .reverse();
  // Two live briefs (first made on two clones, then synced) are made one without waiting.
  const stale = live.length > 1 || JSON.stringify(items) !== JSON.stringify(before);
  if (!unread.length && !stale) return;
  if (!ctx.judging) {
    r.candidates += 1;
    return;
  }
  let reading = unread;
  if (unread.length && ctx.writer.name === "none") {
    reading = [];
    // Reported when something is new to the run as a whole, not again on every quiet one.
    if (!stale && !unread.some((m) => ctx.fresh.has(m.memoryId))) return;
    r.skipped += 1;
    r.fallback = true;
    r.candidates += 1;
    if (!stale) return;
  } else r.candidates += 1;
  // The marks go before the item does, so a run that stops here cannot leave them unread for good.
  if (!ctx.dryRun)
    for (const m of memories)
      if (orphaned.has(m.memoryId) && m.briefed)
        await ctx.ynm.annotate({ memoryId: m.memoryId, data: { briefed: "" } });
  const rejected: Array<{ sources: string[]; data: Record<string, unknown> }> = [];
  let changes = false;
  try {
    for (let at = 0; at < reading.length; at += BRIEF_BATCH) {
      items = await revise(ctx, r, items, reading.slice(at, at + BRIEF_BATCH), {
        namespace,
        level,
        byId,
        rejected,
      });
    }
    items = trim(items, config.maxChars);
    changes = briefChanges(level, items, current, briefs, reading);
    if (changes && !ctx.dryRun)
      await writeBrief(ctx, namespace, { level, store }, items, current, briefs, reading);
  } catch (e) {
    r.notes.push(
      `brief for ${namespace}${store ? ` in ${store}` : ""} not written: ${(e as Error).message}`
    );
    r.skipped += 1;
    r.fallback = true;
    for (const m of unread) ctx.deferred.add(m.memoryId);
    // What was forgotten does not stay in the brief until the next run that works.
    if (lost && !ctx.dryRun) {
      await writeBrief(ctx, namespace, { level, store }, stood.items, current, briefs, []);
      if (!r.changed.includes(namespace)) r.changed.push(namespace);
    }
    return;
  }
  const texts = new Set(before.map((i) => i.text));
  const kept = new Set(items.map((i) => i.text));
  r.notes.push(
    `brief ${namespace}${store ? ` in ${store}` : ""}: ${items.length} items, ${items.filter((i) => !texts.has(i.text)).length} added, ${before.filter((i) => !kept.has(i.text)).length} dropped`
  );
  if (changes && !r.changed.includes(namespace)) r.changed.push(namespace);
  r.flagged.push(...new Set(rejected.flatMap((x) => x.sources)));
  if (ctx.dryRun) return;
  for (const { sources, data } of rejected)
    for (const memoryId of sources)
      await ctx.ynm.annotate({
        memoryId,
        needsReview: true,
        reason: "brief item failed its check",
        data,
      });
  for (const m of reading)
    await ctx.ynm.annotate({ memoryId: m.memoryId, data: { briefed: m.current.id } });
}

interface Revision {
  namespace: string;
  /** The level of the brief being made. */
  level: Level;
  byId: Map<string, MemoryWithMount>;
  rejected: Array<{ sources: string[]; data: Record<string, unknown> }>;
}

/** One writer call: the items after `batch`, with each new or changed one checked. */
async function revise(
  ctx: DreamContext,
  r: PassReport,
  items: Item[],
  batch: MemoryWithMount[],
  { namespace, level, byId, rejected }: Revision
): Promise<Item[]> {
  const config = ctx.config.brief;
  const standsAlone = (m: MemoryWithMount) =>
    m.pinned ||
    m.importance >= config.qualifyImportance ||
    m.tags.some((t) => config.qualifyTags.includes(t));
  const written = await ctx.writer.write({
    instructions: BRIEF_INSTRUCTIONS,
    state: {
      namespace,
      items: items.map((i, n) => ({ id: `i${n + 1}`, kind: i.kind, text: i.text })),
      memories: batch.map((m, n) => ({
        id: `m${n + 1}`,
        type: m.type,
        date: m.updatedAt.slice(0, 10),
        subject: m.subject ?? null,
        tags: m.tags,
        standsAlone: standsAlone(m),
        until: m.current.validTo ?? null,
        content: (m.current.content ?? "").slice(0, 1500),
      })),
    },
    schema: DraftSchema,
    schemaName: "brief",
  });
  addUsage(r.usage, written.usage);

  const itemById = new Map(items.map((i, n) => [`i${n + 1}`, i]));
  const memoryIds = new Map(batch.map((m, n) => [`m${n + 1}`, m.memoryId]));
  const placed = new Set<Item>();
  const out: Item[] = [];
  const keep = (i: Item) => {
    if (!placed.has(i)) out.push(i);
    placed.add(i);
  };
  for (const draft of written.value.items) {
    const kept = itemById.get(draft.keep ?? "");
    if (kept) {
      keep(kept);
      continue;
    }
    if (!draft.text || !draft.kind) continue;
    const replaced = draft.replaces.flatMap((id) => {
      const i = itemById.get(id);
      return i && !placed.has(i) ? [i] : [];
    });
    const sources = [
      ...new Set([
        ...replaced.flatMap((i) => i.sources),
        ...draft.sources.flatMap((id) => memoryIds.get(id) ?? []),
      ]),
    ];
    const found = sources.flatMap((id) => byId.get(id) ?? []);
    // A rule needs two sources, or one that stands alone; anything needs one.
    const enough =
      draft.kind === "fact" ? found.length > 0 : found.length > 1 || found.some(standsAlone);
    if (!enough) continue;

    // Everything sent: the draft (made from all the writer saw) and the sources' text.
    const judge = judgeFor(ctx, undefined, [level, ...found.map((m) => m.level)]);
    const j = await judge.judge(
      {
        summary: draft.text,
        sources: found
          .map((m) => `[${m.updatedAt.slice(0, 10)}] ${(m.current.content ?? "").slice(0, 800)}`)
          .join("\n"),
      },
      BRIEF_QUESTIONS
    );
    if (judge !== ctx.judge) ctx.unbilled.inputTokens += j.usage?.inputTokens ?? 0;
    r.judged += 1;
    addUsage(r.usage, j.usage);
    noteJudge(r, judge, j);
    const failed = Object.values(j.answers).some(
      (a) => (a as { noul: number }).noul >= config.flagAt
    );
    if (failed) {
      rejected.push({
        sources,
        data: {
          judgments: [
            storedJudgment("brief", j, BRIEF_QUESTIONS, ctx.now().toISOString(), "review"),
          ],
        },
      });
      continue;
    }
    for (const i of replaced) placed.add(i);
    out.push({
      text: draft.text,
      kind: draft.kind,
      sources,
      validTo: endOf(sources, byId),
    });
  }
  // What the writer did not mention stays, below what it ranked: an omission forgets nothing.
  for (const i of items) keep(i);
  return trim(out, config.maxChars);
}

const briefData = (items: Item[]): Brief => ({
  items: items.map((i, n) => ({ ...i, rank: n + 1 })),
});

/** Whether writing `items` would add, supersede or retire a brief. */
function briefChanges(
  level: Level,
  items: Item[],
  current: MemoryWithMount | undefined,
  briefs: MemoryWithMount[],
  read: MemoryWithMount[]
): boolean {
  if (!current) return read.length > 0;
  if (current.level !== level || briefs.some((b) => b.memoryId !== current.memoryId)) return true;
  // Both sides go through the schema, so they list their keys in the same order.
  const text = (data: unknown) => JSON.stringify(BriefSchema.safeParse(data).data);
  return text(current.current.data) !== text(briefData(items));
}

async function writeBrief(
  ctx: DreamContext,
  namespace: string,
  { level, store }: { level: Level; store?: string },
  items: Item[],
  current: MemoryWithMount | undefined,
  briefs: MemoryWithMount[],
  read: MemoryWithMount[]
): Promise<void> {
  // Written even with no items once memories were read, so the next dream does not read them again.
  if (!current && !read.length) return;
  const data = briefData(items);
  const fields = {
    content: renderBrief(items),
    summary: `Brief of ${namespace}`.slice(0, 280),
    subject: briefSubject(namespace),
    data,
    dataSchema: BRIEF_DATA_SCHEMA,
  };
  let written: string;
  if (current && current.level === level) {
    written = current.memoryId;
    if (briefChanges(level, items, current, [], read))
      await ctx.ynm.supersede({ memoryId: written, ...fields });
  } else {
    // A personal brief goes where the newest personal memory it was made from lives.
    const source = [...read, ...(current ? [current] : [])]
      .reverse()
      .find((m) => m.level === level);
    written = (
      await ctx.ynm.remember(
        { type: "reflective", level, namespace, ...fields },
        store ?? source?.mount,
        {
          personalStaysLocal: true,
        }
      )
    ).memoryId;
  }
  for (const old of briefs)
    if (old.memoryId !== written)
      await ctx.ynm.forget({ memoryId: old.memoryId, reason: `replaced by ${written}` });
}

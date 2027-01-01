import {
  BRIEF_DATA_SCHEMA,
  type Brief,
  type BriefCorrection,
  type BriefItem,
  BriefSchema,
  briefSubject,
  briefSummary,
  isBrief,
  isShareCandidate,
  type Level,
} from "@ynm/model";
import { z } from "zod";
import { judgeFor } from "../judge-gate.js";
import type { MemoryWithMount } from "../ynm.js";
import { notCovered } from "./covered.js";
import { BRIEF_QUESTIONS, RESTATES_QUESTION } from "./questions.js";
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

/** Added when the owner has removed or rewritten items. */
const CORRECTED_INSTRUCTIONS =
  "`corrected` lists what the owner removed (`was`) or rewrote (`was` to `now`). Do not write a `was` again unless a memory dated after it shows it.";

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

/** Text on one line. Split, not matched: an owner's text must not slow a pattern down. */
function oneLine(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

/** The brief's text: what a person or a search reads. */
export function renderBrief(items: ReadonlyArray<{ text: string }>): string {
  return items.length
    ? items.map((i, n) => `${n + 1}. ${oneLine(i.text)}`).join("\n")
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

/** The corrections of several briefs, each once, oldest first. */
export function correctionsOf(briefs: MemoryWithMount[]): BriefCorrection[] {
  const all = new Map<string, BriefCorrection>();
  for (const b of briefs)
    for (const c of BriefSchema.safeParse(b.current.data).data?.corrections ?? [])
      all.set(JSON.stringify([c.at, c.action, c.was, c.sources]), c);
  return [...all.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** Follows a source to the memory that holds it now, if there is one. */
function follow(
  byId: Map<string, MemoryWithMount>,
  heirs: Map<string, string[]>
): (id: string) => string | undefined {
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
  return (id) => live(id);
}

/**
 * Corrections as they stand: sources followed to where they are now. One that lost a source keeps
 * the others and its date, but none of its words, which may hold what that source said.
 */
function standingCorrections(
  corrections: BriefCorrection[],
  live: (id: string) => string | undefined
): BriefCorrection[] {
  return corrections.flatMap((c) => {
    const found = c.sources.map(live);
    const sources = [...new Set(found.flatMap((id) => id ?? []))];
    if (!sources.length) return [];
    if (found.every((id) => !!id)) return [{ ...c, sources }];
    return [{ action: c.action, sources, at: c.at }];
  });
}

/** The corrections whose old words are still out: a later rewrite can put them back. */
function barred(corrections: BriefCorrection[]): BriefCorrection[] {
  return corrections.filter(
    (c, n) => c.was && !corrections.slice(n + 1).some((later) => later.now === c.was)
  );
}

/**
 * Items without what a correction took out: the same text, from no more than its sources. Two
 * briefs made one would otherwise bring it back.
 */
function uncorrected(items: Item[], corrections: BriefCorrection[]): Item[] {
  const out = barred(corrections);
  return items.filter(
    (i) => !out.some((c) => c.was === i.text && i.sources.every((s) => c.sources.includes(s)))
  );
}

/** Written after the correction, so it is new support; a shared copy of an old memory is not. */
function isNewSince(m: MemoryWithMount, c: BriefCorrection): boolean {
  return m.createdAt > c.at && !m.current.provenance.source?.startsWith("promoted:");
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
  const live = follow(byId, heirs);
  const kept = items.flatMap((i) => {
    if (ended(i.validTo, now)) return [];
    const found = i.sources.map(live);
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
 * only a personal brief is made from more than one. A shared namespace's personal memories get a
 * personal brief of their own. Every new or changed item is checked against
 * its sources. A namespace whose writer, judge or write fails keeps its last
 * brief, less any item that lost a source, and its memories stay unread. The pass forgets no memory; the only thing it retires is a
 * brief that another brief has replaced.
 */
export async function brief(ctx: DreamContext): Promise<PassReport> {
  const r = emptyReport();
  const listed = await ctx.ynm.list({ namespace: ctx.namespace, includeTombstoned: false });
  // Sources can have been absorbed by a memory in any namespace (promotion moves it).
  const whole = ctx.namespace ? await ctx.ynm.list({ includeTombstoned: false }) : listed;
  // What a shared memory covers is no source of a brief, so an item drawn from it goes.
  const uncovered = await notCovered(ctx.ynm, whole);
  const everything = whole.filter(uncovered);
  const all = listed.filter(uncovered);
  const anywhere = sourceIndex(everything);
  const stores = new Map<string, Sources>();
  const namespaces = new Map<string, MemoryWithMount[]>();
  // A forgotten brief is rebuilt, but what its owner corrected stays corrected.
  const forgotten = (
    await ctx.ynm.list({ namespace: ctx.namespace, includeTombstoned: true })
  ).filter((m) => m.tombstoned && isBrief(m));
  for (const m of all) {
    if (m.namespace.startsWith("session/") || isShareCandidate(m)) continue;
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
      const gone = forgotten.filter((m) => m.namespace === namespace);
      await briefNamespace(ctx, r, namespace, target, sources, gone);
    }
  }
  return r;
}

/**
 * The memories of one namespace the next brief pass would read as new: those a brief is made from
 * (`plan`) that have not been read in their current version. `uncovered` is `notCovered`'s test.
 */
export function unreadForBrief(
  namespace: string,
  memories: MemoryWithMount[],
  now: number,
  uncovered: (m: MemoryWithMount) => boolean
): MemoryWithMount[] {
  return plan(namespace, memories.filter(uncovered)).flatMap(({ memories: from, briefs }) => {
    const briefed = briefs.length > 0;
    return from.filter(
      (m) =>
        !isBrief(m) &&
        !isShareCandidate(m) &&
        (!briefed || m.briefed !== m.current.id) &&
        !ended(m.current.validTo, now)
    );
  });
}

/** What a brief's sources are looked up in: the memories by id, and what absorbed each. */
interface Sources {
  byId: Map<string, MemoryWithMount>;
  heirs: Map<string, string[]>;
}

function sourceIndex(memories: MemoryWithMount[]): Sources {
  const byId = new Map(
    memories.filter((m) => !isBrief(m) && !isShareCandidate(m)).map((m) => [m.memoryId, m])
  );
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
  /** The namespace's other briefs: not replaced, read only for what their owner corrected. */
  others: MemoryWithMount[];
  /** The personal brief of a shared namespace, holding only what rests on personal memory. */
  beside?: boolean;
}

/**
 * The briefs a namespace gets. A namespace other than someone's own `user/<id>` that holds shared
 * memory, and any namespace holding nothing personal, gets one for each shared store, so one
 * store's text never reaches another; the shared one also gets a personal brief beside them, made
 * from its personal memories alone, so no memory is read for two briefs. Otherwise it gets one
 * personal brief, made from everything.
 */
function plan(namespace: string, memories: MemoryWithMount[]): Target[] {
  const shared =
    !namespace.startsWith("user/") &&
    memories.some((m) => !isBrief(m) && m.level === "distributed");
  const personal = memories.filter((m) => m.level === "personal");
  const all = memories.filter(isBrief);
  const target = (of: Omit<Target, "others">): Target => ({
    ...of,
    others: all.filter((b) => !of.briefs.includes(b)),
  });
  if (!shared && personal.length) return [target({ memories, briefs: all })];
  const inStores = memories.filter((m) => m.level === "distributed");
  const targets = [...new Set(inStores.map((m) => m.mount))].sort().map((store) => {
    const mine = inStores.filter((m) => m.mount === store);
    return target({ store, memories: mine, briefs: mine.filter(isBrief) });
  });
  if (personal.length)
    targets.push(target({ memories: personal, briefs: personal.filter(isBrief), beside: true }));
  return targets;
}

/**
 * What a dream of one brief starts from: the items of its live versions that still stand, less what
 * the owner corrected, and the corrections to carry.
 */
function startingPoint(
  briefs: MemoryWithMount[],
  { others, beside }: Pick<Target, "others" | "beside">,
  forgotten: MemoryWithMount[],
  { byId, heirs }: Sources,
  { store, now }: { store?: string; now: number }
) {
  const level: Level = store ? "distributed" : "personal";
  // The live briefs this one starts from, all carried over before any is retired. A shared brief
  // starts only from its store's: the text of a personal one stays personal.
  const live = store ? briefs.filter((m) => m.level === level) : briefs;
  // `list` is newest first.
  const current = live.find((m) => m.level === level) ?? live[0];
  const before = current ? carryOver([current, ...live.filter((m) => m !== current)]) : [];
  const stood = standing(before, byId, heirs, now);
  // A personal brief's corrections reach a shared one as ids and dates only: no words.
  const every = [...briefs, ...others, ...forgotten];
  const mine = every.filter((m) => !store || m.mount === store);
  const theirs = store ? every.filter((m) => m.level === "personal") : [];
  const recorded = [
    ...correctionsOf(mine.filter((m) => m.level === level || !store)),
    ...correctionsOf(theirs).map(({ action, sources, at }) => ({ action, sources, at })),
  ];
  // Stripped of its words, one correction can look the same from two briefs.
  const corrections = [
    ...new Map(
      standingCorrections(recorded, follow(byId, heirs)).map((c) => [JSON.stringify(c), c])
    ).values(),
  ];
  // What rests on shared memory alone is the shared briefs' to say.
  const own = (i: Item) => !beside || i.sources.some((s) => byId.get(s)?.level === "personal");
  return {
    current,
    live,
    before,
    orphaned: stood.orphaned,
    lost: stood.lost,
    corrections,
    items: uncorrected(stood.items, corrections).filter(own),
  };
}

/** The briefs as they are now: the owner may have corrected one while the Writer was at work. */
function reread(ynm: DreamContext["ynm"], briefs: MemoryWithMount[]): Promise<MemoryWithMount[]> {
  return Promise.all(briefs.map(async (b) => (await ynm.find(b.memoryId)) ?? b));
}

async function briefNamespace(
  ctx: DreamContext,
  r: PassReport,
  namespace: string,
  { store, memories, briefs, others, beside }: Target,
  { byId, heirs }: Sources,
  forgotten: MemoryWithMount[]
): Promise<void> {
  const config = ctx.config.brief;
  const now = ctx.now().getTime();
  const level: Level = store ? "distributed" : "personal";
  const sources = { byId, heirs };
  const from = (of: MemoryWithMount[]) =>
    startingPoint(of, { others, beside }, forgotten, sources, { store, now });
  const { current, live, before, orphaned, lost, corrections, items: kept } = from(briefs);
  let items = kept;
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
  const data = BriefSchema.safeParse(current?.current.data).data;
  const stale =
    live.length > 1 ||
    JSON.stringify(items) !== JSON.stringify(before) ||
    // Words of a forgotten memory leave a correction without waiting for new memories.
    JSON.stringify(corrections) !== JSON.stringify(data?.corrections ?? []);
  // What the owner corrected since a dream last wrote this brief.
  const since = data?.asOf ?? current?.updatedAt ?? "";
  const corrected = corrections.filter((c) => c.at > since).length;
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
        corrections,
      });
    }
    items = trim(items, config.maxChars);
    // Drafted from what the brief held before a correction, so none of it is written: the next
    // dream starts from the corrected brief, with every check a correction brings.
    if (
      !ctx.dryRun &&
      JSON.stringify(correctionsOf(await reread(ctx.ynm, [...briefs, ...others]))) !==
        JSON.stringify(correctionsOf([...briefs, ...others]))
    )
      throw new Error("corrected while the dream ran; the next dream reads these memories again");
    changes = briefChanges(level, { items, corrections }, current, briefs, reading);
    if (changes && !ctx.dryRun)
      await writeBrief(ctx, namespace, { level, store }, { items, corrections }, current, {
        briefs,
        read: reading,
        counts: { ...countChanges(before, items, corrections), corrected },
      });
  } catch (e) {
    r.notes.push(
      `brief for ${namespace}${store ? ` in ${store}` : ""} not written: ${(e as Error).message}`
    );
    r.skipped += 1;
    r.fallback = true;
    for (const m of unread) ctx.deferred.add(m.memoryId);
    // What was forgotten does not stay in the brief until the next run that works.
    if (lost && !ctx.dryRun) {
      const latest = await reread(ctx.ynm, briefs);
      const now = from(latest);
      await writeBrief(ctx, namespace, { level, store }, now, now.current, {
        briefs: latest,
        read: [],
      });
      if (!r.changed.includes(namespace)) r.changed.push(namespace);
    }
    return;
  }
  const { added, dropped } = countChanges(before, items, corrections);
  r.notes.push(
    `brief ${namespace}${store ? ` in ${store}` : ""}: ${items.length} items, ${added} added, ${dropped} dropped, ${corrected} corrected`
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
  corrections: BriefCorrection[];
}

/** Items added and dropped; one the owner took out is counted as corrected, not dropped. */
function countChanges(before: Item[], after: Item[], corrections: BriefCorrection[]) {
  const had = new Set(before.map((i) => i.text));
  const has = new Set(after.map((i) => i.text));
  return {
    added: after.filter((i) => !had.has(i.text)).length,
    dropped: uncorrected(before, corrections).filter((i) => !has.has(i.text)).length,
  };
}

/** One writer call: the items after `batch`, with each new or changed one checked. */
async function revise(
  ctx: DreamContext,
  r: PassReport,
  items: Item[],
  batch: MemoryWithMount[],
  { namespace, level, byId, rejected, corrections }: Revision
): Promise<Item[]> {
  const config = ctx.config.brief;
  const standsAlone = (m: MemoryWithMount) =>
    m.pinned ||
    m.importance >= config.qualifyImportance ||
    m.tags.some((t) => config.qualifyTags.includes(t));
  const stillOut = barred(corrections);
  const written = await ctx.writer.write({
    instructions: stillOut.length
      ? `${BRIEF_INSTRUCTIONS}\n${CORRECTED_INSTRUCTIONS}`
      : BRIEF_INSTRUCTIONS,
    state: {
      namespace,
      ...(stillOut.length
        ? {
            corrected: stillOut.map((c) => ({
              was: c.was as string,
              now: c.now ?? null,
              date: c.at.slice(0, 10),
            })),
          }
        : {}),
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

    // Drawing on what was corrected takes a memory written since, and it must carry the claim
    // itself, with the owner's own rewording: the old sources said what was corrected.
    const touched = corrections.filter(
      (c) =>
        (c.was === draft.text && stillOut.includes(c)) ||
        c.sources.some((id) => sources.includes(id))
    );
    const support = found.filter((m) => touched.every((c) => isNewSince(m, c)));
    if (!support.length) continue;
    const owned = touched.flatMap((c) =>
      c.now && replaced.some((i) => i.text === c.now) ? [`[${c.at.slice(0, 10)}] ${c.now}`] : []
    );
    // A removed or replaced claim can also come back drawn from other old memories.
    const elsewhere = stillOut.filter(
      (c) => !touched.includes(c) && !found.some((m) => isNewSince(m, c))
    );

    // Everything sent: the draft (made from all the writer saw) and the sources' text.
    const judge = judgeFor(ctx, undefined, [level, ...found.map((m) => m.level)]);
    const questions = elsewhere.length
      ? { ...BRIEF_QUESTIONS, ...RESTATES_QUESTION }
      : BRIEF_QUESTIONS;
    const j = await judge.judge(
      {
        summary: draft.text,
        sources: [
          ...support.map(
            (m) => `[${m.updatedAt.slice(0, 10)}] ${(m.current.content ?? "").slice(0, 800)}`
          ),
          ...owned,
        ].join("\n"),
        ...(elsewhere.length ? { corrected: elsewhere.map((c) => c.was).join("\n") } : {}),
      },
      questions
    );
    if (judge !== ctx.judge) ctx.unbilled.inputTokens += j.usage?.inputTokens ?? 0;
    r.judged += 1;
    addUsage(r.usage, j.usage);
    noteJudge(r, judge, j);
    const answers = j.answers as Record<string, { noul: number }>;
    // Held back because the owner took it out, which is no fault of its sources: no flag.
    if ((answers.restatesCorrected?.noul ?? 0) >= config.flagAt) continue;
    const failed = Object.keys(BRIEF_QUESTIONS).some(
      (id) => (answers[id]?.noul ?? 0) >= config.flagAt
    );
    if (failed) {
      rejected.push({
        sources,
        data: {
          judgments: [storedJudgment("brief", j, questions, ctx.now().toISOString(), "review")],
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

/** A brief's items and the corrections it carries. */
export interface Content {
  items: Item[];
  corrections: BriefCorrection[];
}

export const briefData = ({ items, corrections }: Content): Brief => ({
  items: items.map((i, n) => ({ ...i, rank: n + 1 })),
  ...(corrections.length ? { corrections } : {}),
});

/** Whether writing `content` would add, supersede or retire a brief. */
function briefChanges(
  level: Level,
  content: Content,
  current: MemoryWithMount | undefined,
  briefs: MemoryWithMount[],
  read: MemoryWithMount[]
): boolean {
  if (!current) return read.length > 0;
  if (current.level !== level || briefs.some((b) => b.memoryId !== current.memoryId)) return true;
  // Both sides go through the schema, so they list their keys in the same order. Counts and
  // `asOf` say how a version came about, not what it holds.
  const text = (data: unknown) => {
    const d = BriefSchema.safeParse(data).data;
    return JSON.stringify({ items: d?.items, corrections: d?.corrections ?? [] });
  };
  return text(current.current.data) !== text(briefData(content));
}

async function writeBrief(
  ctx: DreamContext,
  namespace: string,
  { level, store }: { level: Level; store?: string },
  { items, corrections }: Content,
  current: MemoryWithMount | undefined,
  {
    briefs,
    read,
    counts,
  }: { briefs: MemoryWithMount[]; read: MemoryWithMount[]; counts?: Brief["counts"] }
): Promise<void> {
  // Written even with no items once memories were read, so the next dream does not read them again.
  if (!current && !read.length) return;
  const data = { ...briefData({ items, corrections }), ...(counts ? { counts } : {}) };
  const fields = {
    content: renderBrief(items),
    summary: briefSummary(namespace),
    subject: briefSubject(namespace),
    data,
    dataSchema: BRIEF_DATA_SCHEMA,
  };
  let written: string;
  if (current && current.level === level) {
    written = current.memoryId;
    if (briefChanges(level, { items, corrections }, current, [], read))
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

import {
  BRIEF_DATA_SCHEMA,
  type BriefCorrectInput,
  BriefCorrectInputSchema,
  type BriefCorrection,
  type BriefItem,
  BriefSchema,
  briefSubject,
  briefSummary,
  isBrief,
} from "@ynm/model";
import { briefItemId } from "./brief-section.js";
import { briefData, renderBrief } from "./dream/brief.js";
import type { MemoryWithMount, Ynm } from "./ynm.js";

/** A memory an item was drawn from; one since forgotten has only its id. */
export interface BriefSource {
  memoryId: string;
  date?: string;
  content?: string;
}

export interface ListedItem {
  /** Stays the same for as long as the item's text does, unlike its rank. */
  id: string;
  rank: number;
  kind: BriefItem["kind"];
  text: string;
  validTo?: string;
  sources: BriefSource[];
}

export interface ListedBrief {
  memoryId: string;
  mount: string;
  level: string;
  items: ListedItem[];
}

export interface BriefCorrectResult {
  namespace: string;
  /** The namespace's briefs: after the correction, those that held the item. */
  briefs: ListedBrief[];
}

/**
 * A namespace's briefs with each item's sources, and the owner's corrections to them: an item is
 * removed or rewritten in every brief that holds it, and the correction is kept in the brief
 * against the item's sources, so a later dream does not write it back (see the brief pass).
 */
export async function briefCorrect(
  ynm: Ynm,
  raw: BriefCorrectInput | Record<string, unknown>
): Promise<BriefCorrectResult> {
  const input = BriefCorrectInputSchema.parse(raw);
  const { action, namespace, item, text, reason } = input;
  if (action !== "list") {
    if (!item) throw new Error(`${action} needs an item id; list shows them`);
    if (!reason) throw new Error(`${action} needs a reason`);
    if (action === "rewrite" && !text) throw new Error("rewrite needs the new text");
  }
  const briefs = (await ynm.list({ namespace, includeTombstoned: false })).filter(
    (m) => m.namespace === namespace && isBrief(m)
  );
  if (action === "list") return { namespace, briefs: await listed(ynm, briefs) };

  const changed: string[] = [];
  for (const brief of briefs) {
    const data = BriefSchema.safeParse(brief.current.data).data;
    const target = data?.items.find((i) => briefItemId(i.text) === item);
    if (!data || !target) continue;
    if (text === target.text) throw new Error("that is already the item's text");
    const correction: BriefCorrection = {
      action,
      sources: target.sources,
      at: ynm.clock().toISOString(),
      was: target.text,
      ...(action === "rewrite" ? { now: text } : {}),
      reason,
    };
    const items = data.items.flatMap((i) => {
      if (i !== target) return [i];
      return action === "rewrite" ? [{ ...i, text: text as string }] : [];
    });
    await ynm.supersede({
      memoryId: brief.memoryId,
      content: renderBrief(items),
      summary: briefSummary(namespace),
      subject: briefSubject(namespace),
      data: {
        ...briefData({ items, corrections: [...(data.corrections ?? []), correction] }),
        ...(data.counts ? { counts: data.counts } : {}),
        // When a dream last wrote it: a correction reads nothing.
        asOf: data.asOf ?? brief.updatedAt,
      },
      dataSchema: BRIEF_DATA_SCHEMA,
    });
    changed.push(brief.memoryId);
  }
  if (!changed.length)
    throw new Error(`no item ${item} in the brief of ${namespace}; list shows the ids`);
  const after = (await ynm.list({ namespace, includeTombstoned: false })).filter((m) =>
    changed.includes(m.memoryId)
  );
  return { namespace, briefs: await listed(ynm, after) };
}

async function listed(ynm: Ynm, briefs: MemoryWithMount[]): Promise<ListedBrief[]> {
  if (!briefs.length) return [];
  const all = new Map(
    (await ynm.list({ includeTombstoned: false })).map((m) => [m.memoryId, m] as const)
  );
  return briefs.map((b) => ({
    memoryId: b.memoryId,
    mount: b.mount,
    level: b.level,
    items: (BriefSchema.safeParse(b.current.data).data?.items ?? []).map((i) => ({
      id: briefItemId(i.text),
      rank: i.rank,
      kind: i.kind,
      text: i.text,
      ...(i.validTo ? { validTo: i.validTo } : {}),
      sources: i.sources.map((memoryId) => {
        const m = all.get(memoryId);
        // A shared brief shows only what its own store holds.
        if (!m || (b.level === "distributed" && m.mount !== b.mount)) return { memoryId };
        return {
          memoryId,
          date: m.updatedAt.slice(0, 10),
          content: (m.current.content ?? "").slice(0, 800),
        };
      }),
    })),
  }));
}

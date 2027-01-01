import {
  briefSubject,
  briefSummary,
  isBrief,
  type MemoryRecord,
  MemoryRecordSchema,
} from "@ynm/model";
import { namespaceMatches, type RecordLog, type ShardKey, shardId } from "./log.js";

/** Moves the records of one namespace, and those under it, to another name (ADR-020). */
export interface Relocation {
  from: string;
  to: string;
  /** Only these memories; every memory under `from` when absent. */
  memoryIds?: ReadonlySet<string>;
}

export interface RelocateResult {
  /** Record lines that left `from`. */
  moved: number;
  /** Shards written or rewritten, at both ends. */
  shards: ShardKey[];
}

/** `from/sub` moved from `from` to `to` is `to/sub`. */
export function movedNamespace(namespace: string, from: string, to: string): string {
  return namespace === from ? to : `${to}${namespace.slice(from.length)}`;
}

/**
 * A record, or a memory in a snapshot, under its new name. A brief is known by a subject that
 * names its namespace (and is summarised by it), so those are renamed with it.
 */
function renamed(
  value: Record<string, unknown>,
  from: string,
  to: string
): Record<string, unknown> {
  const { namespace } = value;
  if (typeof namespace !== "string" || !namespaceMatches(namespace, from)) return value;
  const moved = movedNamespace(namespace, from, to);
  if (!isBrief(value as Parameters<typeof isBrief>[0])) return { ...value, namespace: moved };
  return {
    ...value,
    namespace: moved,
    subject: briefSubject(moved),
    ...(value.summary === briefSummary(namespace) ? { summary: briefSummary(moved) } : {}),
  };
}

/** Inside a snapshot's payload, memories and orphan records name their namespace too. */
function movedSnapshot(
  data: Record<string, unknown>,
  from: string,
  to: string
): Record<string, unknown> {
  const move = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(move);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(renamed(value as Record<string, unknown>, from, to)).map(([k, v]) => [
        k,
        move(v),
      ])
    );
  };
  return { ...data, memories: move(data.memories), orphans: move(data.orphans ?? []) };
}

/**
 * The same record under its new name: id, memory, times, content, pin and links unchanged; of a
 * brief, the subject and summary are renamed too. Throws when the record cannot live there (working memory outside session/, a name too long).
 */
export function relocateRecord(record: MemoryRecord, { from, to }: Relocation): MemoryRecord {
  return MemoryRecordSchema.parse({
    ...renamed(record, from, to),
    ...(record.op === "snapshot" && record.data
      ? { data: movedSnapshot(record.data, from, to) }
      : {}),
  });
}

/** The records of `from` a relocation takes. */
export async function relocationSources(
  log: Pick<RecordLog, "scan">,
  move: Relocation
): Promise<MemoryRecord[]> {
  const out: MemoryRecord[] = [];
  for await (const r of log.scan({ namespace: move.from }))
    if (!move.memoryIds || move.memoryIds.has(r.memoryId)) out.push(r);
  return out;
}

/**
 * A relocation for a log whose records are lines in shards: the copies are appended first and
 * only then are the originals dropped, so a run that stops part way loses nothing and the next
 * one finishes it. A record already at the target is not written again.
 */
export async function relocateByCopy(
  log: Pick<RecordLog, "scan" | "append">,
  move: Relocation,
  drop: (namespace: string, recordIds: ReadonlySet<string>) => Promise<ShardKey[]>
): Promise<RelocateResult> {
  const sources = await relocationSources(log, move);
  if (sources.length === 0) return { moved: 0, shards: [] };
  const present = new Set<string>();
  for await (const r of log.scan({ namespace: move.to })) present.add(r.id);
  const copies = new Map<string, MemoryRecord>();
  for (const r of sources) if (!present.has(r.id)) copies.set(r.id, relocateRecord(r, move));
  const written = copies.size ? (await log.append([...copies.values()])).shards : [];
  const ids = new Set(sources.map((r) => r.id));
  const dropped = await drop(move.from, ids);
  const shards = new Map<string, ShardKey>();
  for (const key of [...written.map((s) => s.key), ...dropped]) shards.set(shardId(key), key);
  return { moved: ids.size, shards: [...shards.values()] };
}

/**
 * A shard's text without the given records. Every other line stays byte for byte, including one
 * that cannot be parsed, which a re-serialisation would lose.
 */
export function withoutRecords(text: string, recordIds: ReadonlySet<string>): string {
  const kept = text.split("\n").filter((line) => {
    if (line.trim() === "") return false;
    try {
      const id = (JSON.parse(line) as { id?: unknown } | null)?.id;
      return !(typeof id === "string" && recordIds.has(id));
    } catch {
      return true;
    }
  });
  return kept.length ? `${kept.join("\n")}\n` : "";
}

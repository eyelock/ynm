import {
  addMove,
  type MemoryRecord,
  MOVES_DOCUMENT,
  type NamespaceMove,
  NamespaceSchema,
  parseMoves,
  serializeMoves,
} from "@ynm/model";
import {
  fold,
  movedNamespace,
  namespaceMatches,
  type RecordLog,
  relocateRecord,
  relocationSources,
} from "@ynm/store";
import { z } from "zod";
import type { Mount } from "./mounts.js";

export const MoveInputSchema = z
  .object({
    from: NamespaceSchema.describe("Namespace to move, with everything under it"),
    to: NamespaceSchema.describe("Its new name"),
    merge: z.boolean().default(false).describe("Move even though the target already has notes"),
    apply: z.boolean().default(false).describe("Do it; otherwise only say what would move"),
  })
  .strict();
export type MoveInput = z.infer<typeof MoveInputSchema>;

export interface MountMove {
  mount: string;
  level: Mount["level"];
  /** Memories and record lines under `from`. */
  memories: number;
  records: number;
  namespaces: Array<{ from: string; to: string; memories: number }>;
  /** Memories already under `to`. */
  targetMemories: number;
  /** Lines under `from` that cannot be read. They stay where they are. */
  unreadable: number;
}

export interface MoveReport {
  from: string;
  to: string;
  applied: boolean;
  mounts: MountMove[];
  /** Hosted stores, which this cannot move: run the command where each one is kept. */
  remotes: string[];
}

export class TargetNotEmptyError extends Error {
  constructor(to: string, found: Array<{ mount: string; memories: number }>) {
    const where = found.map((f) => `${f.memories} in ${f.mount}`).join(", ");
    super(`${to} already has notes (${where}); pass merge to move them together`);
    this.name = "TargetNotEmptyError";
  }
}

export async function readMoves(log: RecordLog): Promise<NamespaceMove[]> {
  return parseMoves((await log.readDocument?.(MOVES_DOCUMENT))?.text);
}

async function recordMove(log: RecordLog, move: NamespaceMove): Promise<void> {
  if (!log.readDocument || !log.writeDocument) return;
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await log.readDocument(MOVES_DOCUMENT);
    const text = serializeMoves(addMove(parseMoves(current?.text), move));
    if (await log.writeDocument(MOVES_DOCUMENT, text, current?.version ?? null)) return;
  }
  throw new Error(`could not record the move in ${log.id}: someone else keeps writing`);
}

/** A purged memory leaves only its marker, which moves with the rest but is no memory. */
const memoriesIn = (records: MemoryRecord[]) => fold(records).memories.size;

/** What a mount holds at both ends. Throws when a record could not live under the new name. */
async function survey(mount: Mount, input: MoveInput): Promise<MountMove> {
  const { from, to } = input;
  let unreadable = 0;
  for await (const _ of mount.log.scan({ namespace: from }, () => {
    unreadable += 1;
  })) {
    // count the bad lines
  }
  const sources = await relocationSources(mount.log, { from, to });
  for (const r of sources) {
    try {
      relocateRecord(r, { from, to });
    } catch (err) {
      throw new Error(
        `nothing moved: memory ${r.memoryId} cannot live in ${movedNamespace(r.namespace, from, to)}: ${(err as Error).message}`
      );
    }
  }
  const target: MemoryRecord[] = [];
  for await (const r of mount.log.scan({ namespace: to })) target.push(r);
  const byNamespace = new Map<string, MemoryRecord[]>();
  for (const r of sources) {
    const list = byNamespace.get(r.namespace);
    if (list) list.push(r);
    else byNamespace.set(r.namespace, [r]);
  }
  return {
    mount: mount.id,
    level: mount.level,
    memories: memoriesIn(sources),
    records: sources.length,
    namespaces: [...byNamespace]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([ns, list]) => ({
        from: ns,
        to: movedNamespace(ns, from, to),
        memories: memoriesIn(list),
      })),
    targetMemories: memoriesIn(target),
    unreadable,
  };
}

/** Everything that can refuse the move, checked in every mount before any of them is written. */
export async function planMove(mounts: Mount[], input: MoveInput): Promise<MountMove[]> {
  const { from, to, merge } = input;
  if (namespaceMatches(from, to) || namespaceMatches(to, from))
    throw new Error(`cannot move ${from} to ${to}: neither may contain the other`);
  const plans: MountMove[] = [];
  const occupied: Array<{ mount: string; memories: number }> = [];
  let moving = 0;
  for (const mount of mounts) {
    const plan = await survey(mount, input);
    plans.push(plan);
    moving += plan.records;
    // A mount that already records this move holds its own result there, not a stranger's notes.
    const ours = (await readMoves(mount.log)).some((m) => m.from === from && m.to === to);
    if (plan.targetMemories && !ours)
      occupied.push({ mount: mount.id, memories: plan.targetMemories });
  }
  if (moving && occupied.length && !merge) throw new TargetNotEmptyError(to, occupied);
  return plans;
}

/** Writes the move down first, so a run that stops part way is finished by running it again. */
export async function applyMove(
  mounts: Mount[],
  plans: MountMove[],
  move: NamespaceMove
): Promise<void> {
  const holding = mounts.filter((m) => plans.some((p) => p.mount === m.id && p.records));
  for (const mount of holding) await recordMove(mount.log, move);
  for (const mount of holding) await mount.log.relocate(move);
}

/**
 * After a sync: another clone that wrote under an old name before it heard of the move brings
 * those lines back. Lines of a memory that now lives at the new name follow it there. A note
 * first written under the old name stays, for the move to be run again. True if any moved.
 */
export async function reapplyMoves(log: RecordLog): Promise<boolean> {
  let moved = false;
  for (const move of await readMoves(log)) {
    const old = await relocationSources(log, move);
    if (old.length === 0) continue;
    const there = new Set<string>();
    for await (const r of log.scan({ namespace: move.to })) there.add(r.memoryId);
    const memoryIds = new Set(old.map((r) => r.memoryId).filter((id) => there.has(id)));
    if (memoryIds.size === 0) continue;
    await log.relocate({ ...move, memoryIds });
    moved = true;
  }
  return moved;
}

/**
 * The share pass files a yes or no under the namespace it came from, on a memory that may be
 * anywhere. Each answer under a moved name is recorded again under the new one, so a no still
 * holds.
 */
export function movedConsent(
  records: MemoryRecord[],
  from: string,
  to: string
): Array<{ memoryId: string; like: MemoryRecord; namespace: string; answer: "yes" | "no" }> {
  const out: ReturnType<typeof movedConsent> = [];
  const { memories } = fold(records);
  for (const m of memories.values()) {
    for (const [namespace, answer] of Object.entries(m.consent ?? {})) {
      if (!namespaceMatches(namespace, from)) continue;
      const moved = movedNamespace(namespace, from, to);
      const held = m.consent?.[moved];
      if (held === answer || held === "no") continue;
      out.push({ memoryId: m.memoryId, like: m.current, namespace: moved, answer });
    }
  }
  return out;
}

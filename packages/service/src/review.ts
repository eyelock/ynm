import {
  COMMON_NAMESPACE,
  DreamConfigSchema,
  isShareCandidate,
  type ReviewInput,
  ReviewInputSchema,
  ShareCandidateSchema,
} from "@ynm/model";
import { APPROVED, consentState, settle } from "./consent.js";
import { ForbiddenNamespaceError, type MemoryWithMount, type Ynm } from "./ynm.js";

export interface ApproveResult {
  candidate: string;
  /** The shared memory that was written. */
  memoryId: string;
  mount: string;
  namespace: string;
  /** How many personal and shared memories it now covers. */
  covered: number;
}

export interface RejectResult {
  candidate: string;
  rejected: true;
}

/** A candidate that still waits for a decision, or an error that says why there is none. */
async function waiting(ynm: Ynm, memoryId: string): Promise<MemoryWithMount> {
  const m = await ynm.find(memoryId);
  if (!m || !isShareCandidate(m))
    throw new Error(`${memoryId} is not a proposed shared memory; review list shows them`);
  if (!ynm.canAlter(m.namespace)) throw new ForbiddenNamespaceError(m.namespace);
  if (m.tombstoned || !m.needsReview) throw new Error(`${memoryId} no longer waits for a decision`);
  return m;
}

/**
 * The memories an approval covers: the candidate's sources, less those of namespaces that
 * withdrew. Throws while the candidate may not be approved.
 */
async function approvable(ynm: Ynm, candidate: MemoryWithMount): Promise<MemoryWithMount[]> {
  const config = ynm.dreamSettings ?? DreamConfigSchema.parse({});
  const now = ynm.clock();
  const ids = ShareCandidateSchema.parse(candidate.current.data).sources;
  const byId = new Map((await ynm.list()).map((m) => [m.memoryId, m]));
  let sources = ids.flatMap((id) => byId.get(id) ?? []);
  if (sources.length < ids.length)
    throw new Error("cannot approve: a memory it was drawn from is gone");
  if (config.share.consent) {
    const { answers } = consentState(candidate, byId, config.share, now);
    if (answers.open && answers.unanswered)
      throw new Error(`cannot approve: ${answers.unanswered} answers are outstanding`);
    const { outcome } = await settle({ ynm, models: ynm.models, config, now }, candidate, byId);
    if (outcome === "dropped")
      throw new Error(
        "cannot approve: what is left does not carry the candidate, and it was dropped"
      );
    if (outcome === "unchecked")
      throw new Error("cannot approve: what is left needs a source check, which needs a Writer");
    sources = consentState(candidate, byId, config.share, now).remaining;
  }
  if (new Set(sources.map((m) => m.namespace)).size < config.share.minNamespaces)
    throw new Error("cannot approve: not enough namespaces are left to share it");
  return sources;
}

/**
 * Writes a candidate as one shared memory, which passes the secret check like any shared write and
 * holds nothing that leads back to its sources, and marks the sources as covered by it. A source
 * that changed since the candidate was drawn from it is not covered.
 */
export async function approve(
  ynm: Ynm,
  memoryId: string,
  { namespace = COMMON_NAMESPACE, mount }: { namespace?: string; mount?: string } = {}
): Promise<ApproveResult> {
  const candidate = await waiting(ynm, memoryId);
  const sources = await approvable(ynm, candidate);
  const { versions } = ShareCandidateSchema.parse(candidate.current.data);
  const unchanged = sources.filter((m) => versions?.[m.memoryId] === m.current.id);
  const shared = await ynm.remember(
    {
      type: "semantic",
      level: "distributed",
      namespace,
      content: candidate.current.content ?? "",
    },
    mount
  );
  for (const m of unchanged) {
    await ynm.annotate({ memoryId: m.memoryId, data: { coveredBy: shared.memoryId } });
    // So a brief reads it again if the shared memory is ever forgotten.
    if (m.briefed) await ynm.annotate({ memoryId: m.memoryId, data: { briefed: "" } });
  }
  // The share pass may have read a changed source while the candidate still waited: read it again.
  for (const m of sources)
    if (!unchanged.includes(m) && m.shareRead)
      await ynm.annotate({ memoryId: m.memoryId, data: { shareRead: "" } });
  await ynm.forget({ memoryId, reason: `${APPROVED}shared as ${shared.memoryId}` });
  return {
    candidate: memoryId,
    memoryId: shared.memoryId,
    mount: shared.mount,
    namespace: shared.namespace ?? namespace,
    covered: unchanged.length,
  };
}

/** Turns a candidate down; the share pass proposes it again only when new memories support it. */
export async function reject(ynm: Ynm, memoryId: string, reason: string): Promise<RejectResult> {
  await waiting(ynm, memoryId);
  await ynm.forget({ memoryId, reason: `rejected: ${reason}` });
  return { candidate: memoryId, rejected: true };
}

/** The review queue and every decision on it, as `ynm review` and `memory_review` make them. */
export async function review(ynm: Ynm, raw: ReviewInput | Record<string, unknown>) {
  const { action, memoryId, reason, namespace, mount } = ReviewInputSchema.parse(raw);
  if (action === "list") return { memories: await ynm.reviewQueue(mount) };
  if (!memoryId) throw new Error(`${action} needs a memory id`);
  if (action === "approve") return approve(ynm, memoryId, { namespace, mount });
  if (action === "reject") {
    if (!reason) throw new Error("reject needs a reason");
    return reject(ynm, memoryId, reason);
  }
  const found = await ynm.find(memoryId);
  if (found && isShareCandidate(found))
    throw new Error("a proposed shared memory is decided with approve or reject, not cleared");
  return ynm.annotate({ memoryId, mount, needsReview: false, reason: "reviewed" });
}

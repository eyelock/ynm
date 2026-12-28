import {
  type DreamConfig,
  isShareCandidate,
  type Level,
  type ShareAnswer,
  type ShareAnswers,
  ShareCandidateSchema,
  type ShareConsentInput,
  ShareConsentInputSchema,
} from "@ynm/model";
import { type Judge, type Judgment, type Models, WriterEmulatedJudge } from "@ynm/models";
import { BRIEF_QUESTIONS } from "./dream/questions.js";
import { judgeFor } from "./judge-gate.js";
import { ForbiddenNamespaceError, type MemoryWithMount, type Ynm } from "./ynm.js";

/** Why a candidate is dropped when the namespaces left are fewer than the pass asks for. */
export const TOO_FEW_AGREE = "not enough namespaces are left to share it";
/** Why a candidate is dropped when the memories left do not say what it says. */
export const NOT_SUPPORTED = "the memories left do not support it";

/** How the reason an approved candidate is forgotten with begins. */
export const APPROVED = "approved: ";

type ShareSettings = DreamConfig["share"];

export interface ConsentState {
  answers: ShareAnswers;
  /** Namespaces that said no and, once the time has passed, those that did not answer. */
  withdrawn: Set<string>;
  /** The candidate's sources in namespaces that have not withdrawn. */
  remaining: MemoryWithMount[];
}

/** The candidate's sources that `byId` holds. */
function sourcesOf(
  candidate: MemoryWithMount,
  byId: ReadonlyMap<string, MemoryWithMount>
): MemoryWithMount[] {
  const data = ShareCandidateSchema.safeParse(candidate.current.data).data;
  return (data?.sources ?? []).flatMap((id) => byId.get(id) ?? []);
}

/** Where a candidate's answers stand at `now`. */
export function consentState(
  candidate: MemoryWithMount,
  byId: ReadonlyMap<string, MemoryWithMount>,
  share: Pick<ShareSettings, "consentDays">,
  now: Date
): ConsentState {
  const sources = sourcesOf(candidate, byId);
  const asked = candidate.consentAsked;
  const open = !asked || now.getTime() - Date.parse(asked) < share.consentDays * 86_400_000;
  const answers: ShareAnswers = { yes: 0, no: 0, unanswered: 0, open };
  const withdrawn = new Set<string>();
  for (const namespace of new Set(sources.map((m) => m.namespace))) {
    const answer = candidate.consent?.[namespace];
    answers[answer ?? "unanswered"] += 1;
    if (answer === "no" || (!answer && !open)) withdrawn.add(namespace);
  }
  return { answers, withdrawn, remaining: sources.filter((m) => !withdrawn.has(m.namespace)) };
}

export interface SettleContext {
  ynm: Ynm;
  models?: Pick<Models, "judge" | "writer">;
  config: DreamConfig;
  now: Date;
}

export interface Settled {
  /** `unchecked`: a source check is due and nothing here may make it. */
  outcome: "stands" | "dropped" | "unchecked";
  judged?: { judge: Judge; judgment: Judgment<typeof BRIEF_QUESTIONS> };
}

/**
 * Applies the withdrawals to a waiting candidate: it stands when enough namespaces are left and
 * their memories support its words by themselves, and is dropped otherwise. The check is made
 * once for each new withdrawal.
 */
export async function settle(
  ctx: SettleContext,
  candidate: MemoryWithMount,
  byId: ReadonlyMap<string, MemoryWithMount>
): Promise<Settled> {
  const { ynm, config, models } = ctx;
  const { withdrawn, remaining } = consentState(candidate, byId, config.share, ctx.now);
  if (withdrawn.size === (candidate.consentChecked ?? 0)) return { outcome: "stands" };
  const drop = async (reason: string) => {
    await ynm.forget({ memoryId: candidate.memoryId, reason });
  };
  if (new Set(remaining.map((m) => m.namespace)).size < config.share.minNamespaces) {
    await drop(TOO_FEW_AGREE);
    return { outcome: "dropped" };
  }
  if (!models) return { outcome: "unchecked" };
  const levels: Level[] = [candidate.level, ...remaining.map((m) => m.level)];
  let judge = judgeFor(models, config, levels);
  // The heuristic cannot read support, so a Writer is asked in its place when there is one.
  if (judge.name === "heuristic" && models.writer.name !== "none")
    judge = new WriterEmulatedJudge(models.writer);
  // A writer on another machine is not given personal memories.
  const offMachine = models.writer.hosted && judge.name.startsWith("writer-emulated");
  if (judge.name === "heuristic" || (offMachine && levels.includes("personal")))
    return { outcome: "unchecked" };
  const judgment = await judge.judge(
    {
      summary: candidate.current.content ?? "",
      sources: remaining
        .map((m) => `[${m.updatedAt.slice(0, 10)}] ${(m.current.content ?? "").slice(0, 800)}`)
        .join("\n"),
    },
    BRIEF_QUESTIONS
  );
  const judged = { judge, judgment };
  const answers = judgment.answers as Record<string, { noul: number }>;
  if (Object.keys(BRIEF_QUESTIONS).some((id) => (answers[id]?.noul ?? 0) >= config.brief.flagAt)) {
    await drop(NOT_SUPPORTED);
    return { outcome: "dropped", judged };
  }
  await ynm.annotate({ memoryId: candidate.memoryId, data: { consentChecked: withdrawn.size } });
  return { outcome: "stands", judged };
}

/** A candidate as one namespace is shown it: beside its own memories only. */
export interface AskedCandidate {
  id: string;
  text: string;
  /** This namespace's answer, if it gave one. */
  answer?: ShareAnswer;
  /** The last day an answer counts, once the asking has started. */
  until?: string;
  sources: Array<{ memoryId: string; date: string; content: string }>;
}

export interface ShareConsentResult {
  namespace: string;
  /** False when `dream.share.consent` is off and no namespace is asked. */
  asked: boolean;
  candidates: AskedCandidate[];
}

/**
 * The candidates a namespace's memories led to, and its yes or no to one. This is a courtesy
 * inside one person's store, not access control: whoever can read the store can read the answers.
 */
export async function shareConsent(
  ynm: Ynm,
  raw: ShareConsentInput | Record<string, unknown>
): Promise<ShareConsentResult> {
  const { action, namespace, candidate } = ShareConsentInputSchema.parse(raw);
  if (action !== "list" && !candidate) throw new Error(`${action} needs a candidate id`);
  if (!ynm.canAlter(namespace)) throw new ForbiddenNamespaceError(namespace);
  const config = ynm.dreamSettings;
  if (!config?.share.consent) {
    if (action !== "list")
      throw new Error("no namespace is asked: dream.share.consent is off in your config");
    return { namespace, asked: false, candidates: [] };
  }
  const all = await ynm.list({ includeTombstoned: true });
  const byId = new Map(all.filter((m) => !m.tombstoned).map((m) => [m.memoryId, m]));
  const now = ynm.clock();
  const theirs = [...byId.values()]
    .filter((m) => isShareCandidate(m) && m.needsReview)
    .flatMap((m) => {
      const own = sourcesOf(m, byId).filter((s) => s.namespace === namespace);
      const { answers } = consentState(m, byId, config.share, now);
      return own.length && answers.open ? [{ m, own }] : [];
    });

  const show = ({ m, own }: (typeof theirs)[number]): AskedCandidate => {
    const answer = m.consent?.[namespace];
    const until = m.consentAsked
      ? new Date(Date.parse(m.consentAsked) + config.share.consentDays * 86_400_000)
      : undefined;
    return {
      id: m.memoryId,
      text: m.current.content ?? "",
      ...(answer ? { answer } : {}),
      ...(until ? { until: until.toISOString().slice(0, 10) } : {}),
      sources: own.map((s) => ({
        memoryId: s.memoryId,
        date: s.updatedAt.slice(0, 10),
        content: (s.current.content ?? "").slice(0, 800),
      })),
    };
  };
  if (action === "list") return { namespace, asked: true, candidates: theirs.map(show) };

  const found = theirs.find((t) => t.m.memoryId === candidate);
  if (!found)
    throw new Error(
      `no candidate ${candidate} waits for an answer from ${namespace}; list shows them`
    );
  const given = found.m.consent?.[namespace];
  if (given === "no" && action === "yes")
    throw new Error("this namespace already said no, which is final");
  if (given !== action) {
    await ynm.annotate({
      memoryId: found.m.memoryId,
      data: {
        consent: { namespace, answer: action },
        ...(found.m.consentAsked ? {} : { consentAsked: now.toISOString() }),
      },
    });
    found.m.consent = { ...found.m.consent, [namespace]: action };
    found.m.consentAsked ??= now.toISOString();
  }
  const shown = show(found);
  if (action === "no") {
    // The answer is kept whatever happens here; the next share pass tries the check again.
    try {
      await settle({ ynm, models: ynm.models, config, now }, found.m, byId);
    } catch {}
  }
  return { namespace, asked: true, candidates: [shown] };
}

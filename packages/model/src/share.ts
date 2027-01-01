import { z } from "zod";
import { MAX_NAMESPACE_LENGTH, UlidSchema } from "./record.js";

/** The name a share candidate's `data` carries in `dataSchema`. */
export const SHARE_CANDIDATE_SCHEMA = "ynm.share-candidate/v1";

/** The tag on a share candidate; search leaves tagged memories out. */
export const SHARE_CANDIDATE_TAG = "share-candidate";

/** The `data` of a share candidate: an idea held in several namespaces, waiting for review. */
export const ShareCandidateSchema = z.object({
  namespaces: z.number().int().positive().describe("In how many namespaces the idea was found"),
  sources: z
    .array(UlidSchema)
    .min(1)
    .describe("memoryIds it was drawn from; kept out of what review and list print"),
  versions: z
    .record(UlidSchema, UlidSchema)
    .optional()
    .describe("By memoryId, the version of each source that was read; kept out like sources"),
});
export type ShareCandidate = z.infer<typeof ShareCandidateSchema>;

/** True for a candidate the share pass wrote. */
export function isShareCandidate(m: { current: { dataSchema?: string } }): boolean {
  return m.current.dataSchema === SHARE_CANDIDATE_SCHEMA;
}

export const ShareConsentInputSchema = z
  .object({
    action: z
      .enum(["list", "yes", "no"])
      .describe("list the candidates this namespace's memories led to, or answer yes or no to one"),
    namespace: z.string().min(1).max(MAX_NAMESPACE_LENGTH).describe("The namespace that is asked"),
    candidate: UlidSchema.optional().describe("Candidate id from list (yes and no)"),
  })
  .strict();
export type ShareConsentInput = z.infer<typeof ShareConsentInputSchema>;

export const ReviewInputSchema = z
  .object({
    action: z
      .enum(["list", "clear", "approve", "reject"])
      .describe(
        "list what waits for a decision, clear a flag, or approve or reject a proposed shared memory"
      ),
    memoryId: UlidSchema.optional().describe("Memory id (clear, approve, reject)"),
    reason: z.string().trim().min(1).max(900).optional().describe("Why (reject)"),
    namespace: z
      .string()
      .min(1)
      .max(MAX_NAMESPACE_LENGTH)
      .optional()
      .describe("approve: the shared namespace to write to (default common)"),
    mount: z
      .string()
      .optional()
      .describe(
        "list: only this mount. clear: the mount that holds the memory. approve: the shared mount to write to"
      ),
  })
  .strict();
export type ReviewInput = z.infer<typeof ReviewInputSchema>;

export type ShareAnswer = "yes" | "no";

/** How the namespaces asked about a candidate have answered: numbers only, never which. */
export interface ShareAnswers {
  yes: number;
  no: number;
  unanswered: number;
  /** False once the time to answer has passed, when no answer counts as withdrawn. */
  open: boolean;
}

/**
 * A memory as a person is shown it: a share candidate without the ids it was drawn from, or who
 * answered what.
 */
export function withoutShareSources<
  M extends { current: { dataSchema?: string; data?: Record<string, unknown> } },
>(m: M): M {
  if (!isShareCandidate(m) || !m.current.data) return m;
  const { sources: _, versions: __, ...data } = m.current.data;
  const shown = { ...m, current: { ...m.current, data } } as M & Record<string, unknown>;
  delete shown.consent;
  delete shown.consentAsked;
  delete shown.consentChecked;
  return shown;
}

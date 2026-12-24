import { z } from "zod";
import { UlidSchema } from "./record.js";

/** The name a share candidate's `data` carries in `dataSchema`. */
export const SHARE_CANDIDATE_SCHEMA = "ynm.share-candidate/v1";

/** The tag on a share candidate; search leaves tagged memories out until one is approved. */
export const SHARE_CANDIDATE_TAG = "share-candidate";

/** The `data` of a share candidate: an idea held in several namespaces, waiting for review. */
export const ShareCandidateSchema = z.object({
  namespaces: z.number().int().positive().describe("In how many namespaces the idea was found"),
  sources: z
    .array(UlidSchema)
    .min(1)
    .describe("memoryIds it was drawn from; kept out of what review and list print"),
});
export type ShareCandidate = z.infer<typeof ShareCandidateSchema>;

/** True for a candidate the share pass wrote. */
export function isShareCandidate(m: { current: { dataSchema?: string } }): boolean {
  return m.current.dataSchema === SHARE_CANDIDATE_SCHEMA;
}

/** A memory as a person is shown it: a share candidate without the ids it was drawn from. */
export function withoutShareSources<
  M extends { current: { dataSchema?: string; data?: Record<string, unknown> } },
>(m: M): M {
  if (!isShareCandidate(m) || !m.current.data) return m;
  const { sources: _, ...data } = m.current.data;
  return { ...m, current: { ...m.current, data } };
}

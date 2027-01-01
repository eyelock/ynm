import { z } from "zod";
import { IsoDateTimeSchema, MAX_NAMESPACE_LENGTH, type MemoryType, UlidSchema } from "./record.js";

/** The name a brief's `data` carries in `dataSchema`. */
export const BRIEF_DATA_SCHEMA = "ynm.brief/v1";

/** A brief of a namespace is a reflective memory with this subject. */
export const briefSubject = (namespace: string): string => `brief:${namespace}`;

/** The summary a brief is written with, cut to a record's limit. */
export const briefSummary = (namespace: string): string => `Brief of ${namespace}`.slice(0, 280);

/** True for the brief of its own namespace. */
export function isBrief(m: { type: MemoryType; namespace: string; subject?: string }): boolean {
  return m.type === "reflective" && m.subject === briefSubject(m.namespace);
}

export const BriefItemSchema = z.object({
  text: z.string().min(1).max(500).describe("The rule or current fact, in one or two sentences"),
  kind: z
    .enum(["rule", "fact"])
    .describe("A rule says what to do or what keeps happening; a fact says what is true now"),
  rank: z.number().int().positive().describe("1 is the most important"),
  sources: z.array(UlidSchema).min(1).describe("memoryIds the item was drawn from"),
  validTo: IsoDateTimeSchema.optional().describe("When it stops being true, if every source says"),
});
export type BriefItem = z.infer<typeof BriefItemSchema>;

/** What an owner did to an item, kept so a later dream does not write it back. */
export const BriefCorrectionSchema = z.object({
  action: z.enum(["remove", "rewrite"]),
  sources: z.array(UlidSchema).min(1).describe("memoryIds the corrected item was drawn from"),
  at: IsoDateTimeSchema.describe("When it was corrected"),
  was: z.string().optional().describe("The text before; gone once a source is forgotten"),
  now: z.string().optional().describe("The text a rewrite put there"),
  reason: z.string().optional().describe("Why; gone once a source is forgotten"),
});
export type BriefCorrection = z.infer<typeof BriefCorrectionSchema>;

/** The `data` of a brief (dataSchema `ynm.brief/v1`): its items, best first. */
export const BriefSchema = z.object({
  items: z.array(BriefItemSchema),
  corrections: z.array(BriefCorrectionSchema).optional(),
  counts: z
    .object({
      added: z.number().int().nonnegative(),
      dropped: z.number().int().nonnegative(),
      corrected: z.number().int().nonnegative(),
    })
    .optional()
    .describe("What the dream that wrote this version did, as numbers only"),
  asOf: IsoDateTimeSchema.optional().describe(
    "When a dream last wrote the brief, set once it is corrected"
  ),
});
export type Brief = z.infer<typeof BriefSchema>;

/** What `memory_brief` takes. */
export const BriefCorrectInputSchema = z
  .object({
    action: z
      .enum(["list", "remove", "rewrite"])
      .describe("list the items with their sources, or remove or rewrite one"),
    namespace: z
      .string()
      .min(1)
      .max(MAX_NAMESPACE_LENGTH)
      .describe("The namespace whose brief it is"),
    item: z.string().optional().describe("Item id from list (remove and rewrite)"),
    text: z.string().trim().min(1).max(500).optional().describe("The item's new text (rewrite)"),
    reason: z.string().trim().min(1).max(500).optional().describe("Why (remove and rewrite)"),
  })
  .strict();
export type BriefCorrectInput = z.infer<typeof BriefCorrectInputSchema>;

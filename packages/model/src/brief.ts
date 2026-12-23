import { z } from "zod";
import { IsoDateTimeSchema, type MemoryType, UlidSchema } from "./record.js";

/** The name a brief's `data` carries in `dataSchema`. */
export const BRIEF_DATA_SCHEMA = "ynm.brief/v1";

/** A namespace's brief is the reflective memory with this subject. */
export const briefSubject = (namespace: string): string => `brief:${namespace}`;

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

/** The `data` of a brief (dataSchema `ynm.brief/v1`): its items, best first. */
export const BriefSchema = z.object({ items: z.array(BriefItemSchema) });
export type Brief = z.infer<typeof BriefSchema>;

import { z } from "zod";
import { ContextNamespacesSchema, ContextSizeSchema } from "./query.js";
import { DEFAULT_WORKING_TTL, IsoDurationSchema, NamespaceFilterSchema } from "./record.js";

export const SessionStartInputSchema = z
  .object({
    sessionId: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("Client session id; generated if omitted"),
    namespace: ContextNamespacesSchema.optional().describe(
      "Namespaces for the context block, as in a context query"
    ),
    size: ContextSizeSchema.optional().describe("Context block size, as in a context query"),
    budgetTokens: z
      .number()
      .int()
      .positive()
      .max(50_000)
      .optional()
      .describe("Context block budget, as in a context query"),
    ttl: IsoDurationSchema.default(DEFAULT_WORKING_TTL).describe(
      "Default TTL for working memory in this session"
    ),
  })
  .strict();
export type SessionStartInput = z.infer<typeof SessionStartInputSchema>;

export const SessionEndInputSchema = z
  .object({
    sessionId: z.string().min(1).max(100).describe("Session to end"),
    expire: z.boolean().default(true).describe("Tombstone expired working memory now"),
  })
  .strict();
export type SessionEndInput = z.infer<typeof SessionEndInputSchema>;

/** Consolidation passes (ADR-006); model-backed passes fall back to non-model behaviour. */
export const CONSOLIDATE_PASSES = [
  "expire",
  "promote",
  "dedupe",
  "contradict",
  "reflect",
  "normalise",
  "brief",
  "share",
] as const;
export const ConsolidateInputSchema = z
  .object({
    passes: z
      .array(z.enum(CONSOLIDATE_PASSES))
      .default([...CONSOLIDATE_PASSES])
      .describe("Passes to run"),
    namespace: NamespaceFilterSchema.optional().describe("Restrict to a namespace prefix"),
    dryRun: z
      .boolean()
      .default(false)
      .describe("Report the candidates each pass would consider, calling no model"),
    judge: z
      .boolean()
      .default(false)
      .describe("With dryRun, judge the candidates and report what would change (calls the model)"),
    maxPairs: z.number().int().positive().optional().describe("Cap on judged pairs this run"),
  })
  .strict()
  .refine((i) => !i.judge || i.dryRun, {
    message: "judge only applies to a dry run; add dryRun",
    path: ["judge"],
  });
export type ConsolidateInput = z.infer<typeof ConsolidateInputSchema>;

export const SyncInputSchema = z
  .object({
    remote: z.string().optional().describe("Remote name"),
    push: z.boolean().default(true).describe("Push after merging"),
    pull: z.boolean().default(true).describe("Fetch and merge first"),
    dryRun: z.boolean().default(false).describe("Report what would change"),
    mount: z.string().optional().describe("Only this mount"),
  })
  .strict();
export type SyncInput = z.infer<typeof SyncInputSchema>;

export const PromoteInputSchema = z
  .object({
    memoryId: z.string().min(1),
    mount: z.string().optional().describe("Target distributed mount"),
  })
  .strict();

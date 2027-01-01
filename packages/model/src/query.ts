import { z } from "zod";
import {
  IsoDateTimeSchema,
  LevelSchema,
  MAX_NAMESPACE_LENGTH,
  ME,
  MemoryTypeSchema,
  NamespaceFilterSchema,
  NamespaceSchema,
  normaliseNamespacePrefix,
  UlidSchema,
} from "./record.js";

/** The way to ask for everything a store holds (ADR-022). */
const EverywhereSchema = z
  .boolean()
  .optional()
  .describe("Search every namespace, not only your own and the project's; not with a namespace");
/** `everywhere` and a named namespace ask for opposite things. */
const NOT_BOTH: [
  (q: { everywhere?: boolean; namespace?: string | string[] }) => boolean,
  { message: string; path: string[] },
] = [
  (q) => !(q.everywhere && q.namespace?.length),
  { message: "give namespace or everywhere, not both", path: ["everywhere"] },
];

/** The single recall input for MCP and CLI (ADR-005). */
export const RecallQuerySchema = z
  .object({
    text: z
      .string()
      .max(2000)
      .optional()
      .describe("Free text; omit to filter and rank by recency and importance only"),
    type: z.array(MemoryTypeSchema).optional().describe("Restrict to these memory types"),
    level: z.array(LevelSchema).optional().describe("Restrict to these levels"),
    namespace: NamespaceFilterSchema.optional().describe("Namespace prefix"),
    subject: z.string().optional().describe("Exact subject key"),
    tags: z.array(z.string()).optional().describe("All of these tags must be present"),
    dataKey: z.string().optional().describe("Only memories whose data has this key"),
    since: IsoDateTimeSchema.optional().describe("Updated at or after"),
    until: IsoDateTimeSchema.optional().describe("Updated at or before"),
    pinnedOnly: z.boolean().default(false).describe("Only pinned memories"),
    includeTombstoned: z
      .boolean()
      .default(false)
      .describe("Include forgotten (tombstoned) memories"),
    limit: z.number().int().positive().max(200).default(10).describe("Maximum number of hits"),
    explain: z.boolean().default(false).describe("Return score components"),
    rerank: z
      .boolean()
      .optional()
      .describe("Judge-backed rerank of the top candidates (default from config)"),
    mount: z.string().optional().describe("Only this mount"),
    everywhere: EverywhereSchema,
  })
  .strict()
  .refine(...NOT_BOTH);
export type RecallQuery = z.infer<typeof RecallQuerySchema>;

/** One namespace of a context block, and the percentage of the budget it is held to. */
export interface NamespaceShare {
  namespace: string;
  share?: number;
}

/**
 * Reads `<namespace>[=<percent>%]` values. None may repeat or sit inside another, so a memory
 * belongs to one of them at most, and the shares add up to 100% or less.
 */
export function parseNamespaceShares(values: string[]): NamespaceShare[] {
  const out = values.map((value): NamespaceShare => {
    const [, name = "", percent] = /^([^=]*)(?:=(\d{1,3})%)?$/.exec(value) ?? [];
    const namespace = normaliseNamespacePrefix(name);
    const share = percent === undefined ? undefined : Number(percent);
    if (
      namespace.length > MAX_NAMESPACE_LENGTH ||
      (namespace !== ME && !NamespaceSchema.safeParse(namespace).success) ||
      share === 0
    )
      throw new Error(`bad namespace "${value}": use <namespace> or <namespace>=<1-100>%`);
    return { namespace, share };
  });
  out.forEach((a, i) => {
    if (out.some((b, j) => i !== j && `${a.namespace}/`.startsWith(`${b.namespace}/`)))
      throw new Error(`namespace "${a.namespace}" is named twice or inside another one named`);
  });
  if (out.reduce((n, s) => n + (s.share ?? 0), 0) > 100)
    throw new Error("namespace shares add up to more than 100%");
  return out;
}

/** The named sizes of a context block, in characters of markdown. */
export const CONTEXT_SIZES = { small: 3000, medium: 6000, large: 10_000 } as const;
export type ContextSize = keyof typeof CONTEXT_SIZES;
export const ContextSizeSchema = z.enum(["small", "medium", "large"]);

/** One name in a context query: a namespace, with room for its `=100%` share. */
const NamespaceShareSchema = z.string().max(MAX_NAMESPACE_LENGTH + "=100%".length);
/** Each name in a list is checked against every other, so the list is bounded too. */
const MAX_NAMESPACES = 100;

/** A single prefix as before, or a list of namespaces, each with an optional share. */
export const ContextNamespacesSchema = z
  .union([
    NamespaceShareSchema.transform(normaliseNamespacePrefix),
    z.array(NamespaceShareSchema).min(1).max(MAX_NAMESPACES),
  ])
  .superRefine((value, ctx) => {
    if (!Array.isArray(value) && !value.includes("=") && value.length > MAX_NAMESPACE_LENGTH)
      ctx.addIssue({
        code: "custom",
        message: `a namespace is at most ${MAX_NAMESPACE_LENGTH} characters`,
      });
    if (!Array.isArray(value) && !value.includes("=")) return;
    try {
      parseNamespaceShares([value].flat());
    } catch (err) {
      ctx.addIssue({ code: "custom", message: (err as Error).message });
    }
  });

/** Pinned plus top memories packed to a size or a token budget, as markdown (ADR-005). */
export const ContextQuerySchema = z
  .object({
    namespace: ContextNamespacesSchema.optional().describe(
      "Namespace prefix, or a list of them to load only those, each as <namespace> or <namespace>=<percent>% of the budget"
    ),
    level: z.array(LevelSchema).optional().describe("Restrict to these levels"),
    type: z.array(MemoryTypeSchema).optional().describe("Restrict to these memory types"),
    text: z.string().max(2000).optional().describe("Optional focus text for the ranked part"),
    size: ContextSizeSchema.optional().describe(
      "Block size in characters: small 3000, medium 6000, large 10000. Large when namespaces are listed and neither this nor budgetTokens is given"
    ),
    budgetTokens: z
      .number()
      .int()
      .positive()
      .max(50_000)
      .optional()
      .describe(
        "Approximate token budget, not with size; 1500 when neither is given and no namespaces are listed"
      ),
    mount: z.string().optional().describe("Only this mount"),
    everywhere: EverywhereSchema,
  })
  .strict()
  .refine(...NOT_BOTH)
  .refine((q) => !(q.size && q.budgetTokens), {
    message: "give size or budgetTokens, not both",
    path: ["size"],
  });
export type ContextQuery = z.infer<typeof ContextQuerySchema>;

export const PinInputSchema = z
  .object({ memoryId: UlidSchema, pinned: z.boolean().default(true).describe("false to unpin") })
  .strict();
export type PinInput = z.infer<typeof PinInputSchema>;

/** Score components a ranker exposes when explain is requested. */
export interface ScoreExplain {
  relevance: number;
  recency: number;
  importance: number;
  pinned: number;
  total: number;
  weights: { relevance: number; recency: number; importance: number; pinned: number };
}

import { ContextQuerySchema, RecallQuerySchema } from "./query.js";
import { NamespaceFilterSchema, normaliseNamespacePrefix } from "./record.js";
import { ConsolidateInputSchema, SessionStartInputSchema } from "./session.js";

/** Runs `fn` and fails if it takes anywhere near as long as a quadratic scan of its input would. */
function quickly<T>(fn: () => T): T {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
}

/** A long run of `c` that is not at the end: the worst case for an expression like `/c+$/`. */
const run = (c: string) => `a${c.repeat(60_000)}b`;

describe("namespace filters", () => {
  it("are trimmed in linear time", () => {
    expect(quickly(() => normaliseNamespacePrefix(run("/")))).toBe(run("/"));
    expect(normaliseNamespacePrefix("factory///")).toBe("factory");
    expect(normaliseNamespacePrefix("///")).toBe("");
  });

  it("have a length limit on every input that takes one", () => {
    const longest = `n${"a".repeat(511)}`;
    const long = `${longest}a`;
    expect(NamespaceFilterSchema.parse(longest)).toBe(longest);
    expect(NamespaceFilterSchema.parse(`${"a".repeat(511)}/`)).toBe("a".repeat(511));
    for (const schema of [
      RecallQuerySchema,
      ContextQuerySchema,
      SessionStartInputSchema,
      ConsolidateInputSchema,
    ]) {
      expect(schema.safeParse({ namespace: longest }).success).toBe(true);
      expect(schema.safeParse({ namespace: long }).success).toBe(false);
    }
    for (const schema of [ContextQuerySchema, SessionStartInputSchema]) {
      expect(schema.safeParse({ namespace: [long] }).success).toBe(false);
      expect(schema.safeParse({ namespace: `${long}=50%` }).success).toBe(false);
      expect(schema.safeParse({ namespace: `${longest}=100%` }).success).toBe(true);
    }
  });

  it("are limited in number where a list is taken", () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `n${i}`);
    expect(ContextQuerySchema.safeParse({ namespace: names(100) }).success).toBe(true);
    expect(ContextQuerySchema.safeParse({ namespace: names(101) }).success).toBe(false);
    // Each name is checked against every other, so an unlimited list is its own way to stall.
    quickly(() => ContextQuerySchema.safeParse({ namespace: names(20_000) }));
  });

  it("holds a list entry's name to 512, with or without a share", () => {
    const ok = (n: string) => ContextQuerySchema.safeParse({ namespace: [n] }).success;
    for (const share of ["", "=100%"]) {
      expect(ok("a".repeat(512) + share)).toBe(true);
      expect(ok("a".repeat(513) + share)).toBe(false);
    }
  });
});

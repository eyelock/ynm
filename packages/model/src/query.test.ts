import { BriefCorrectInputSchema } from "./brief.js";
import { ContextQuerySchema, parseNamespaceShares, RecallQuerySchema } from "./query.js";
import { MAX_NAMESPACE_LENGTH, RecordFilterSchema, RememberInputSchema } from "./record.js";
import { SessionStartInputSchema } from "./session.js";

describe("query schemas (ADR-005)", () => {
  it("defaults limit, explain and tombstone handling", () => {
    const q = RecallQuerySchema.parse({ text: "root commit" });
    expect(q.limit).toBe(10);
    expect(q.explain).toBe(false);
    expect(q.includeTombstoned).toBe(false);
  });
  it("accepts a bare date for since and until as midnight UTC", () => {
    const q = RecallQuerySchema.parse({ since: "2026-09-01", until: "2026-09-30T12:00:00Z" });
    expect(q.since).toBe("2026-09-01T00:00:00.000Z");
    expect(q.until).toBe("2026-09-30T12:00:00Z");
  });
  it("words a bad date as an ISO 8601 date-time expectation", () => {
    const r = RecallQuerySchema.safeParse({ since: "last tuesday" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("expected an ISO 8601 date-time");
  });
  it("caps the limit and rejects unknown keys", () => {
    expect(RecallQuerySchema.safeParse({ limit: 1000 }).success).toBe(false);
    expect(RecallQuerySchema.safeParse({ foo: 1 }).success).toBe(false);
  });
  it("strips trailing slashes from namespace prefix filters", () => {
    expect(RecallQuerySchema.parse({ namespace: "factory/" }).namespace).toBe("factory");
    expect(RecallQuerySchema.parse({ namespace: "factory//" }).namespace).toBe("factory");
    expect(RecallQuerySchema.parse({ namespace: "factory" }).namespace).toBe("factory");
    expect(RecallQuerySchema.parse({ namespace: "/" }).namespace).toBe("");
    expect(RecallQuerySchema.parse({ namespace: "" }).namespace).toBe("");
    expect(RecallQuerySchema.parse({}).namespace).toBeUndefined();
    expect(ContextQuerySchema.parse({ namespace: "a/b/" }).namespace).toBe("a/b");
    expect(RecordFilterSchema.parse({ namespace: "a/b/" }).namespace).toBe("a/b");
    expect(SessionStartInputSchema.parse({ namespace: "a/" }).namespace).toBe("a");
  });
  it("leaves the namespace stored on a record strict", () => {
    expect(
      RememberInputSchema.safeParse({ type: "semantic", content: "x", namespace: "factory/" })
        .success
    ).toBe(false);
  });
  it("context takes a size or a token budget, and fills neither", () => {
    expect(ContextQuerySchema.parse({}).budgetTokens).toBeUndefined();
    expect(ContextQuerySchema.parse({ size: "small" }).size).toBe("small");
    expect(ContextQuerySchema.safeParse({ size: "small", budgetTokens: 9 }).success).toBe(false);
  });
});

describe("context namespaces", () => {
  it("reads each namespace with its share", () => {
    expect(parseNamespaceShares(["user/a/", "team/x=25%", "common=75%"])).toEqual([
      { namespace: "user/a", share: undefined },
      { namespace: "team/x", share: 25 },
      { namespace: "common", share: 75 },
    ]);
  });

  it("refuses what would load more than was named", () => {
    for (const namespace of [
      [""],
      ["a,b"],
      ["a=0%"],
      ["a=25"],
      ["a=60%", "b=41%"],
      ["a", "a"],
      ["a/b", "a"],
      "a=101%",
    ])
      expect(ContextQuerySchema.safeParse({ namespace }).success).toBe(false);
    expect(ContextQuerySchema.safeParse({ namespace: [] }).success).toBe(false);
  });

  it("keeps a single prefix as it was", () => {
    expect(ContextQuerySchema.parse({ namespace: "factory/" }).namespace).toBe("factory");
    expect(ContextQuerySchema.parse({ namespace: "" }).namespace).toBe("");
  });
});

describe("BriefCorrectInputSchema", () => {
  it("bounds the namespace", () => {
    const parse = (length: number) =>
      BriefCorrectInputSchema.safeParse({ action: "list", namespace: "a".repeat(length) }).success;
    expect(parse(MAX_NAMESPACE_LENGTH)).toBe(true);
    expect(parse(MAX_NAMESPACE_LENGTH + 1)).toBe(false);
  });
});

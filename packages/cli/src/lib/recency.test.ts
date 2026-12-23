import { recencyScore } from "@ynm/index";
import { describe, expect, it } from "vitest";
import { withRecency } from "./recency.js";

describe("withRecency", () => {
  const now = new Date("2026-12-01T00:00:00.000Z");
  const old = "2026-06-04T00:00:00.000Z";

  it("adds the ranker's own score and keeps the rest of the memory", () => {
    const [semantic, procedural] = withRecency(
      [
        { memoryId: "a", type: "semantic" as const, updatedAt: old },
        { memoryId: "b", type: "procedural" as const, updatedAt: old },
      ],
      now
    );
    expect(semantic).toEqual({
      memoryId: "a",
      type: "semantic",
      updatedAt: old,
      recency: recencyScore("semantic", old, now),
    });
    expect(semantic?.recency).toBeCloseTo(0.5, 5);
    expect(procedural?.recency).toBe(recencyScore("procedural", old, now));
  });

  it("scores a memory changed just now as 1", () => {
    const [m] = withRecency([{ type: "semantic" as const, updatedAt: now.toISOString() }], now);
    expect(m?.recency).toBe(1);
  });
});

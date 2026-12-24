import { describe, expect, it } from "vitest";
import { CONFIRM_SAMPLES, confirmPairs } from "./confirm-pairs.js";

const replay = (scores: number[]) => {
  let i = 0;
  return async () => scores[i++ % scores.length] as number;
};

describe("confirming false duplicate pairs", () => {
  it("leaves out a borderline pair whose median is below the review threshold", async () => {
    const r = await confirmPairs(
      new Map([["x:y", "review"]]),
      new Set(),
      0.6,
      replay([0.65, 0.48, 0.55, 0.61, 0.52])
    );
    expect(r.counted.size).toBe(0);
    expect(r.falsePairs).toEqual([
      { key: "x:y", band: "review", scores: [0.65, 0.48, 0.55, 0.61, 0.52], counted: false },
    ]);
  });

  it("counts a false pair the judge keeps scoring at or over the threshold", async () => {
    const r = await confirmPairs(new Map([["x:y", "review"]]), new Set(), 0.6, replay([0.6]));
    expect([...r.counted]).toEqual(["x:y"]);
    expect(r.falsePairs[0]?.scores).toHaveLength(CONFIRM_SAMPLES);
  });

  it("counts true pairs and false merges without judging them again", async () => {
    let calls = 0;
    const r = await confirmPairs(
      new Map([
        ["a:b", "review"],
        ["c:d", "act"],
      ]),
      new Set(["a:b"]),
      0.6,
      async () => {
        calls += 1;
        return 0;
      }
    );
    expect([...r.counted]).toEqual(["a:b", "c:d"]);
    expect(calls).toBe(0);
  });
});

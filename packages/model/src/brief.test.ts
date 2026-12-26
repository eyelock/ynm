import { describe, expect, it } from "vitest";
import { BriefCorrectInputSchema } from "./brief.js";

describe("BriefCorrectInputSchema", () => {
  const parse = (length: number) =>
    BriefCorrectInputSchema.safeParse({ action: "list", namespace: "a".repeat(length) }).success;

  it("takes a namespace of at most 512 characters", () => {
    expect(parse(512)).toBe(true);
    expect(parse(513)).toBe(false);
  });
});

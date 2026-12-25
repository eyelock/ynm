import { extractJson } from "./json.js";

/** Runs `fn` and fails if it takes anywhere near as long as a quadratic scan of its input would. */
function quickly<T>(fn: () => T): T {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
}

describe("extractJson", () => {
  it("takes linear time on a code fence that never closes", () => {
    expect(quickly(() => extractJson(`\`\`\`${" ".repeat(100_000)}{"a":1}`))).toEqual({ a: 1 });
  });

  it("still reads a fenced block, with or without its language", () => {
    expect(extractJson('x ```JSON\n{"a":1}\n``` {"a":2}')).toEqual({ a: 1 });
    expect(extractJson("```\n[1]\n```")).toEqual([1]);
  });
});

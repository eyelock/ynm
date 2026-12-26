import { namespaceMatches } from "./log.js";
import { refPrefixFor } from "./providers/git-notes/refs.js";

/** Runs `fn` and fails if it takes anywhere near as long as a quadratic scan of its input would. */
function quickly<T>(fn: () => T): T {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
}

/** A long run of `c` that is not at the end: the worst case for an expression like `/c+$/`. */
const run = (c: string) => `a${c.repeat(60_000)}b`;

describe("a long namespace filter takes linear time", () => {
  it("in a namespace match", () => {
    expect(quickly(() => namespaceMatches("x", run("/")))).toBe(false);
  });

  it("in a git-notes ref prefix", () => {
    expect(quickly(() => refPrefixFor("personal", run("/")))).toContain(run("/"));
    expect(refPrefixFor("personal", "a//")).toBe(refPrefixFor("personal", "a"));
  });
});

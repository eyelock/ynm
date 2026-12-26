import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { namespaceMatches } from "./filters.js";
import { SqliteIndex } from "./sqlite-index.js";
import { tokenize } from "./tokens.js";

/** Runs `fn` and fails if it takes anywhere near as long as a quadratic scan of its input would. */
function quickly<T>(fn: () => T): T {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
}

/** A long run of `c` that is not at the end: the worst case for an expression like `/c+$/`. */
const run = (c: string) => `a${c.repeat(60_000)}b`;

describe("long input takes linear time", () => {
  it("in a namespace match", () => {
    expect(quickly(() => namespaceMatches("x", run("/")))).toBe(false);
    expect(namespaceMatches("factory/x", "factory//")).toBe(true);
  });

  it("in a namespace search of the sqlite index", async () => {
    const ix = new SqliteIndex(join(mkdtempSync(join(tmpdir(), "ynm-ix-")), "index.sqlite"));
    await ix.open();
    const start = performance.now();
    expect(await ix.search({ namespace: run("/"), limit: 5 })).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
    await ix.close();
  });

  it.each(["-", ".", "/"])("when tokenizing a run of %s", (c) => {
    expect(quickly(() => tokenize(run(c)))).toEqual([run(c)]);
    expect(tokenize(`${c}${c}word${c}${c}`)).toEqual(["word"]);
  });
});

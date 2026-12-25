import { auditKey, S3Log } from "./index.js";
import { MemoryS3 } from "./testing/memory-s3.js";

/** Runs `fn` and fails if it takes anywhere near as long as a quadratic scan of its input would. */
function quickly<T>(fn: () => T): T {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
}

/** A long run of `c` that is not at the end: the worst case for an expression like `/c+$/`. */
const run = (c: string) => `a${c.repeat(60_000)}b`;

describe("a long prefix or filter takes linear time", () => {
  const log = (prefix?: string) =>
    new S3Log("s3", "personal", { client: new MemoryS3(), bucket: "b", prefix });

  it("in a namespace listing", async () => {
    const s3 = log();
    const start = performance.now();
    expect(await s3.shards({ namespace: run("/") })).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("in a mount prefix", () => {
    expect(quickly(() => log(run("/"))).prefix).toBe(run("/"));
    expect(log("//a//").prefix).toBe("a");
  });

  it("in an audit prefix", () => {
    const event = { id: "01JABCDEFGHJKMNPQRSTVWXYZ0", at: "2026-10-01T00:00:00Z", status: 200 };
    expect(quickly(() => auditKey(run("/"), event)).startsWith(run("/"))).toBe(true);
  });
});

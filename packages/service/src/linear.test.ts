import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import { sameRemoteUrl } from "./remote/auth.js";
import { TOOL_SPECS } from "./tools.js";
import { Ynm } from "./ynm.js";

/** Runs `fn` and fails if it takes anywhere near as long as a quadratic scan of its input would. */
function quickly<T>(fn: () => T): T {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
}

/** A long run of `c` that is not at the end: the worst case for an expression like `/c+$/`. */
const run = (c: string) => `a${c.repeat(60_000)}b`;

describe("long input to the service", () => {
  it("compares remote urls in linear time", () => {
    expect(quickly(() => sameRemoteUrl(run("/"), "x"))).toBe(false);
    expect(sameRemoteUrl("https://h/mcp//", "https://h/mcp")).toBe(true);
  });

  it("is refused by every tool that takes a namespace", () => {
    const long = "a".repeat(513);
    // Values each tool needs before its namespace is looked at.
    const needs: Record<string, object> = {
      memory_remember: { type: "semantic", content: "c" },
      memory_session: { action: "start" },
      memory_promote: { memoryId: "01JABCDEFGHJKMNPQRSTVWXYZ0" },
    };
    const taking = TOOL_SPECS.filter((t) => "namespace" in t.input.shape);
    expect(taking.map((t) => t.name)).toEqual(
      expect.arrayContaining(["memory_recall", "memory_context", "memory_session"])
    );
    for (const tool of taking) {
      const base = needs[tool.name] ?? {};
      expect([tool.name, tool.input.safeParse({ ...base, namespace: long }).success]).toEqual([
        tool.name,
        false,
      ]);
    }
  });

  it("lists with a long namespace filter in linear time", async () => {
    const y = new Ynm({
      mounts: [
        { id: "personal", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
      ],
      actor: "t",
      userId: "u",
      redaction: DEFAULT_REDACTION,
      index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    });
    await y.remember({ type: "semantic", content: "one" });
    const start = performance.now();
    expect(await y.list({ namespace: run("/") })).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

import { CONTEXT_SIZES } from "@ynm/model";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { chooseContextSize } from "./context-size.js";
import { IndexManager } from "./indexing.js";
import { Ynm } from "./ynm.js";

function store(contextTags: Array<{ tag: string; limit: number }> = []) {
  let t = Date.parse("2026-09-29T00:00:00.000Z");
  return new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    contextTags,
    now: () => {
      t += 60_000;
      return new Date(t);
    },
  });
}

/** `count` memories of 100 characters each, numbered so each is its own. */
async function fill(ynm: Ynm, count: number, namespace = "user/u") {
  for (let i = 0; i < count; i++)
    await ynm.remember({
      type: "semantic",
      namespace,
      content: `${namespace} ${String(i).padStart(4, "0")} ${"x".repeat(85)}`,
    });
}

const items = (markdown: string) => markdown.split("\n").filter((l) => l.startsWith("- "));
const last = (markdown: string) => markdown.trimEnd().split("\n").at(-1);

describe("sized context block", () => {
  it.each(Object.entries(CONTEXT_SIZES))("holds %s to %i characters", async (size, chars) => {
    const ynm = store();
    await fill(ynm, 120);
    const block = await ynm.context({ size: size as "small" });
    expect(block.markdown.length).toBeLessThanOrEqual(chars);
    // Full: not one more item would have fitted.
    expect(block.markdown.length).toBeGreaterThan(chars - 120);
    expect(items(block.markdown).every((l) => l.endsWith("x".repeat(85)))).toBe(true);
    expect(block.leftOut).toBe(120 - block.included.length);
    expect(last(block.markdown)).toBe(
      `${block.leftOut} memories left out; \`ynm recall --text "<words>"\` finds them.`
    );
  });

  it("is large when namespaces are listed and no size is given", async () => {
    const ynm = store();
    await fill(ynm, 120);
    const block = await ynm.context({ namespace: ["user/u"] });
    expect(block.markdown.length).toBeGreaterThan(CONTEXT_SIZES.medium);
    expect(block.markdown.length).toBeLessThanOrEqual(CONTEXT_SIZES.large);
  });

  it("keeps the 1,500 tokens and says nothing with no namespace, size or budget", async () => {
    const ynm = store([{ tag: "goal", limit: 1 }]);
    await fill(ynm, 120);
    const block = await ynm.context({});
    expect(block.tokens).toBeLessThanOrEqual(1500);
    expect(block.leftOut).toBeUndefined();
    expect(block.markdown).not.toContain("left out");
  });

  it("still takes a token budget", async () => {
    const ynm = store();
    await fill(ynm, 20);
    const block = await ynm.context({ namespace: ["user/u"], budgetTokens: 120 });
    expect(block.tokens).toBeLessThanOrEqual(120);
    expect(block.leftOut).toBeGreaterThan(0);
    await expect(ynm.context({ size: "small", budgetTokens: 10 })).rejects.toThrow(/not both/);
  });

  it("says nothing about left-out memories when all fit", async () => {
    const ynm = store();
    await fill(ynm, 3);
    const block = await ynm.context({ size: "small" });
    expect(block.leftOut).toBe(0);
    expect(block.markdown).not.toContain("left out");
  });

  it("puts pinned first, then each listed tag's newest, then the rest", async () => {
    const ynm = store([
      { tag: "goal", limit: 2 },
      { tag: "note", limit: 1 },
    ]);
    const add = (content: string, tags: string[] = [], importance = 0.5) =>
      ynm.remember({ type: "semantic", content, tags, importance });
    await add("rest", [], 1);
    await add("old note", ["note"]);
    await add("goal one", ["goal"]);
    await add("new note", ["note"]);
    await add("goal two", ["goal"]);
    await add("goal three", ["goal"]);
    const pinned = await add("pinned");
    await ynm.pin(pinned.memoryId);
    const lines = items((await ynm.context({ size: "small" })).markdown).map((l) =>
      l.replace(/^- \([^)]*\) | \[.*\]$/g, "")
    );
    expect(lines.slice(0, 4)).toEqual(["pinned", "goal three", "goal two", "new note"]);
    expect(lines.slice(4).sort()).toEqual(["goal one", "old note", "rest"]);
    expect(lines[4]).toBe("rest");
  });

  it("prints a long first line in full, not its shortened summary", async () => {
    const ynm = store();
    const long = `${"word ".repeat(80)}end`;
    await ynm.remember({ type: "semantic", content: long });
    expect((await ynm.context({ size: "small" })).markdown).toContain(long);
    expect((await ynm.context({})).markdown).not.toContain(long);
  });

  it("passes over an item too long for the size, and counts it", async () => {
    const ynm = store();
    await ynm.remember({ type: "semantic", content: "y".repeat(4000), importance: 1 });
    await ynm.remember({ type: "semantic", content: "short" });
    const block = await ynm.context({ size: "small" });
    expect(items(block.markdown)).toEqual(["- (semantic) short"]);
    expect(last(block.markdown)).toMatch(/^1 memory left out;/);
  });
});

describe("chooseContextSize", () => {
  const warned: string[] = [];
  const choose = (s: Parameters<typeof chooseContextSize>[0]) =>
    chooseContextSize(s, (m) => warned.push(m));
  beforeEach(() => {
    warned.length = 0;
  });

  it("takes the flag, else the environment, else config", () => {
    expect(choose({ flag: "small", env: "medium", config: "large" })).toBe("small");
    expect(choose({ env: "medium", config: "large" })).toBe("medium");
    expect(choose({ config: "large" })).toBe("large");
    expect(choose({})).toBeUndefined();
    expect(warned).toEqual([]);
  });

  it("reports an unknown value and falls through", () => {
    expect(choose({ flag: "huge", env: "toString", config: "small" })).toBe("small");
    expect(warned).toEqual([
      'ynm: --memory "huge" is not small, medium or large; ignored',
      'ynm: AGENT_MEMORY_SIZE "toString" is not small, medium or large; ignored',
    ]);
  });
});

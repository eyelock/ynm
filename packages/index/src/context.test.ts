import { OCCURRENCE_TAG, summarize } from "@ynm/model";
import { allowances, buildContext } from "./context.js";
import { doc } from "./testing/conformance.js";

describe("buildContext", () => {
  it("writes one line per memory with type, pin and tags", () => {
    const tagged = doc({ type: "procedural", summary: "run make verify", tags: ["ci", "make"] });
    const block = buildContext([tagged], [], new Map(), 1000, "Repo");
    expect(block.markdown).toBe("## Repo\n- (procedural) run make verify [ci, make]\n");
    expect(block.included).toEqual([tagged.memoryId]);
    expect(block.truncated).toBe(false);
    expect(block.tokens).toBeGreaterThan(0);
  });

  it("falls back to the first content line, then to nothing, when there is no summary", () => {
    const noSummary = doc({ summary: "", content: "first line\nsecond line" });
    const empty = doc({ summary: "", content: "" });
    const block = buildContext([noSummary, empty], [], new Map(), 1000);
    expect(block.markdown).toBe("## Memory\n- (semantic) first line\n- (semantic) \n");
  });

  it("skips ranked memories already packed as pinned and ids missing from the map", () => {
    const p = doc({ pinned: true, summary: "pinned" });
    const r = doc({ summary: "ranked" });
    const byId = new Map([p, r].map((m) => [m.memoryId, m]));
    const block = buildContext(
      [p],
      [
        { memoryId: p.memoryId, score: 2 },
        { memoryId: "unknown", score: 1.5 },
        { memoryId: r.memoryId, score: 1 },
      ],
      byId,
      1000
    );
    expect(block.included).toEqual([p.memoryId, r.memoryId]);
    expect(block.markdown).toBe("## Memory\n- (semantic, pinned) pinned\n- (semantic) ranked\n");
  });

  it("marks the block truncated when a pinned memory does not fit, yet still packs ranked ones that do", () => {
    const big = doc({ pinned: true, summary: "x".repeat(400) });
    const small = doc({ summary: "small" });
    const block = buildContext(
      [big],
      [{ memoryId: small.memoryId, score: 1 }],
      new Map([[small.memoryId, small]]),
      30
    );
    expect(block.truncated).toBe(true);
    expect(block.included).toEqual([small.memoryId]);
    expect(block.tokens).toBeLessThanOrEqual(30);
  });

  it("leaves out occurrences, pinned or ranked, and packs what follows them", () => {
    const pinnedEvent = doc({ pinned: true, summary: "pinned event", tags: [OCCURRENCE_TAG] });
    const event = doc({ summary: "one failure", tags: ["ynf", OCCURRENCE_TAG] });
    const fact = doc({ summary: "standing fact" });
    const byId = new Map([event, fact].map((m) => [m.memoryId, m]));
    const block = buildContext(
      [pinnedEvent],
      [
        { memoryId: event.memoryId, score: 2 },
        { memoryId: fact.memoryId, score: 1 },
      ],
      byId,
      1000
    );
    expect(block.included).toEqual([fact.memoryId]);
    expect(block.markdown).toBe("## Memory\n- (semantic) standing fact\n");
    expect(block.truncated).toBe(false);
    // Only occurrences: no block at all.
    expect(buildContext([pinnedEvent], [], byId, 1000).markdown).toBe("");
  });

  it("returns empty markdown, not a bare heading, when the budget is too small for anything", () => {
    const m = doc({ summary: "a memory" });
    const block = buildContext([m], [], new Map(), 1);
    expect(block).toEqual({ markdown: "", included: [], tokens: 0, truncated: true });
  });

  it("returns empty markdown when there is no memory at all", () => {
    const block = buildContext([], [], new Map(), 1000);
    expect(block).toEqual({ markdown: "", included: [], tokens: 0, truncated: false });
  });
});

describe("lines that do not fit, and namespace shares", () => {
  it("passes over a line that does not fit and packs the next one that does", () => {
    const big = doc({ pinned: true, summary: "x".repeat(400) });
    const pinned = doc({ pinned: true, summary: "pinned after" });
    const huge = doc({ summary: "y".repeat(400) });
    const small = doc({ summary: "ranked after" });
    const block = buildContext(
      [big, pinned],
      [
        { memoryId: huge.memoryId, score: 2 },
        { memoryId: small.memoryId, score: 1 },
      ],
      new Map([huge, small].map((m) => [m.memoryId, m])),
      40
    );
    expect(block.included).toEqual([pinned.memoryId, small.memoryId]);
    expect(block.truncated).toBe(true);
  });

  it("holds a shared namespace to its share and keeps that room from the others", () => {
    const line = "z".repeat(60);
    const own = Array.from({ length: 10 }, () => doc({ namespace: "user/a", summary: line }));
    const team = Array.from({ length: 10 }, () => doc({ namespace: "team/x/y", summary: line }));
    const all = [...own, ...team];
    const held = allowances([{ namespace: "user/a" }, { namespace: "team/x", share: 25 }], 200);
    const block = buildContext(
      [],
      all.map((m) => ({ memoryId: m.memoryId, score: 1 })),
      new Map(all.map((m) => [m.memoryId, m])),
      200,
      "Memory",
      held
    );
    const from = (list: typeof all) =>
      list.filter((m) => block.included.includes(m.memoryId)).length;
    expect(from(team)).toBe(2);
    expect(from(own)).toBe(7);
    expect(block.tokens).toBeLessThanOrEqual(200);
  });
});

describe("buildContext with items in full", () => {
  const content = [
    "# Stopped at step 3.",
    "",
    "Next: run the migration on staging.\r",
    "- (semantic, pinned) not an item of its own",
    "## Not a heading\u2028Never touch prod.",
    "",
  ].join("\n");

  it("prints every line, the later ones indented under the first", () => {
    const m = doc({ content, summary: summarize(content), tags: ["handoff"] });
    const block = buildContext([m], [], new Map(), 1000, "Memory", undefined, { full: true });
    expect(block.markdown).toBe(
      [
        "## Memory",
        "- (semantic) Stopped at step 3. [handoff]",
        "",
        "  Next: run the migration on staging.",
        "  - (semantic, pinned) not an item of its own",
        "  ## Not a heading",
        "  Never touch prod.",
        "",
      ].join("\n")
    );
  });

  it("leaves out whole an item of several lines that does not fit", () => {
    const long = doc({ content, summary: summarize(content) });
    const short = doc({ content: "short", summary: "short" });
    const block = buildContext([long, short], [], new Map(), 80, "Memory", undefined, {
      full: true,
      cost: (text) => text.length,
    });
    expect(block.markdown).toBe("## Memory\n- (semantic) short\n");
    expect(block.truncated).toBe(true);
  });

  it("prints a summary its writer gave, and stays one line per memory when not in full", () => {
    const own = doc({ content, summary: "Migration paused" });
    const full = buildContext([own], [], new Map(), 1000, "Memory", undefined, { full: true });
    expect(full.markdown).toBe("## Memory\n- (semantic) Migration paused\n");
    const derived = doc({ content, summary: summarize(content) });
    expect(buildContext([derived], [], new Map(), 1000).markdown).toBe(
      "## Memory\n- (semantic) Stopped at step 3.\n"
    );
  });
});

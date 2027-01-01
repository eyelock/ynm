import { BRIEF_DATA_SCHEMA, briefSubject, CONTEXT_SIZES } from "@ynm/model";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import { Ynm } from "./ynm.js";

const OWN = "seat/reviewer";
const ME = "user/u";
const named = [OWN, "common=15%", "@me"];

function store() {
  let t = Date.parse("2026-09-29T00:00:00.000Z");
  return new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    contextTags: [],
    now: () => {
      t += 60_000;
      return new Date(t);
    },
  });
}

const say = (ynm: Ynm, content: string, extra: Record<string, unknown> = {}) =>
  ynm.remember({ type: "semantic", namespace: OWN, content, ...extra });

/** Reflective notes, more important than a plain note, so rank alone would leave it out. */
async function crowd(ynm: Ynm, count: number) {
  for (let i = 0; i < count; i++)
    await ynm.remember({
      type: "reflective",
      namespace: OWN,
      importance: 1,
      content: `close note ${i} ${"x".repeat(100)}`,
    });
}

describe("the newest notes of a named block", () => {
  it.each(["small", "medium", "large"] as const)(
    "shows what was just saved, however many newer notes follow (%s)",
    async (size) => {
      const ynm = store();
      const fact = await say(ynm, "the fact");
      const how = await say(ynm, "the procedure", { type: "procedural" });
      const mine = await say(ynm, "the user's note", { namespace: ME });
      await crowd(ynm, 800);
      const block = await ynm.context({ namespace: named, size });
      expect(block.markdown.length).toBeLessThanOrEqual(CONTEXT_SIZES[size]);
      for (const m of [fact, how, mine]) {
        expect(block.included).toContain(m.memoryId);
        expect(block.reasons).toContainEqual({ id: m.memoryId, reason: "newest" });
      }
    }
  );

  it("takes the two newest of each, after the pinned ones, and skips a pinned one", async () => {
    const ynm = store();
    for (const n of [1, 2, 3]) await say(ynm, `own ${n}`);
    for (const n of [1, 2, 3]) await say(ynm, `mine ${n}`, { namespace: ME });
    await ynm.pin((await say(ynm, "pinned")).memoryId);
    const block = await ynm.context({ namespace: named });
    const newest = block.reasons?.filter((r) => r.reason === "newest").map((r) => r.id);
    expect(newest).toHaveLength(4);
    expect(block.reasons?.[0]?.reason).toBe("pinned");
    expect(block.markdown.split("\n").slice(1, 6).join("\n")).toMatch(
      /pinned[\s\S]*own 3[\s\S]*own 2[\s\S]*mine 3[\s\S]*mine 2/
    );
  });

  it("gives no place to other types, ended or forgotten notes, or shared namespaces", async () => {
    const ynm = store();
    await say(ynm, "shared", { namespace: "project/api" });
    await say(ynm, "ended", { validTo: "2026-09-01T00:00:00.000Z" });
    await ynm.forget({ memoryId: (await say(ynm, "gone")).memoryId, reason: "test" });
    await say(ynm, "an episode", { type: "episodic" });
    const block = await ynm.context({ namespace: [...named, "project/api"] });
    expect(block.markdown).toContain("shared");
    expect(block.reasons?.filter((r) => r.reason === "newest")).toEqual([]);
  });

  it("keeps to a type filter", async () => {
    const ynm = store();
    await say(ynm, "a fact");
    await say(ynm, "a reflection", { type: "reflective" });
    const block = await ynm.context({ namespace: named, type: ["reflective"] });
    expect(block.markdown).not.toContain("a fact");
  });

  it("never pushes out a pinned note, and passes over one too long for the room", async () => {
    const ynm = store();
    const pinned = await say(ynm, `pinned ${"p".repeat(2000)}`);
    await ynm.pin(pinned.memoryId);
    const long = await say(ynm, `long ${"y".repeat(2000)}`);
    const short = await say(ynm, "short");
    const block = await ynm.context({ namespace: named, size: "small" });
    expect(block.included).toEqual([pinned.memoryId, short.memoryId]);
    expect(block.included).not.toContain(long.memoryId);
    expect(block.markdown.length).toBeLessThanOrEqual(CONTEXT_SIZES.small);
  });

  it("shows a note saved after a namespace's brief, and none the brief speaks for", async () => {
    const ynm = store();
    await say(ynm, "before the brief");
    await ynm.remember({
      type: "reflective",
      namespace: OWN,
      subject: briefSubject(OWN),
      content: "item",
      data: {
        items: [{ kind: "fact", text: "item", rank: 1, sources: ["01M0000000000000000000BBBB"] }],
      },
      dataSchema: BRIEF_DATA_SCHEMA,
    });
    await say(ynm, "after the brief");
    const block = await ynm.context({ namespace: named });
    expect(block.markdown).toContain("after the brief");
    expect(block.markdown).not.toContain("before the brief");
  });

  it("changes nothing in a block with a size and no named namespaces", async () => {
    const ynm = store();
    await say(ynm, "a fact", { namespace: ME });
    const block = await ynm.context({ size: "small" });
    expect(block.reasons?.map((r) => r.reason)).toEqual(["rank"]);
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRIEF_DATA_SCHEMA, type BriefItem, briefSubject } from "@ynm/model";
import { MemoryLog } from "@ynm/store";
import { type ContextTag, DEFAULT_REDACTION } from "./config.js";
import { sessionStartHook } from "./hooks/index.js";
import { IndexManager } from "./indexing.js";
import { readLastStarts } from "./last-start.js";
import { Ynm, type YnmOptions } from "./ynm.js";

function store(
  contextTags: ContextTag[] = [],
  lastStarts?: YnmOptions["lastStarts"],
  more: YnmOptions["mounts"] = []
) {
  let t = Date.parse("2026-09-29T00:00:00.000Z");
  return new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
      ...more,
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    contextTags,
    lastStarts,
    now: () => {
      t += 60_000;
      return new Date(t);
    },
  });
}

const say = (ynm: Ynm, content: string, extra: Record<string, unknown> = {}) =>
  ynm.remember({ type: "semantic", namespace: "user/u", content, ...extra });

async function writeBrief(ynm: Ynm, namespace: string, texts: Array<string | Partial<BriefItem>>) {
  const items = texts.map((t, n) => ({
    kind: "fact" as const,
    sources: ["01M0000000000000000000BBBB"],
    ...(typeof t === "string" ? { text: t } : (t as { text: string })),
    rank: n + 1,
  }));
  const content = items.map((i) => i.text).join("\n");
  const prior = (await ynm.list({ namespace, includeTombstoned: false })).find(
    (m) => m.subject === briefSubject(namespace)
  );
  const record = { content, data: { items }, dataSchema: BRIEF_DATA_SCHEMA };
  if (prior) await ynm.supersede({ memoryId: prior.memoryId, ...record });
  else
    await ynm.remember({
      type: "reflective",
      namespace,
      subject: briefSubject(namespace),
      ...record,
    });
}

const lines = (markdown: string) =>
  markdown
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) =>
      l
        .replace(/^- \([^)]*\) /, "")
        .replace(/^- /, "")
        .replace(/ \[.*\]$/, "")
    );

const namespace = ["user/u", "project/api"];

describe("session start with briefs", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "ynm-starts-"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const start = async (ynm: Ynm) =>
    (await sessionStartHook(ynm, {}, namespace, "large", home)).hookSpecificOutput
      ?.additionalContext as string;

  it("orders pinned, newest, shared brief, tagged, own brief, then end-dated since the brief", async () => {
    const ynm = store([{ tag: "goal", limit: 1 }]);
    await say(ynm, "already dreamed");
    await ynm.pin((await say(ynm, "pinned one")).memoryId);
    await say(ynm, "tagged one", { tags: ["goal"] });
    await writeBrief(ynm, "project/api", ["shared item"]);
    await writeBrief(ynm, "user/u", [
      "own first",
      { text: "own ended", validTo: "2026-09-01T00:00:00.000Z" },
      "own second",
    ]);
    await say(ynm, "ends later", { validTo: "2027-01-01T00:00:00.000Z" });
    await say(ynm, "plain, after the brief");
    await say(ynm, "newer one");
    await say(ynm, "newer two");
    const block = await ynm.context({ namespace });
    expect(lines(block.markdown).slice(0, 8)).toEqual([
      "pinned one",
      "newer two",
      "newer one",
      "shared item",
      "tagged one",
      "own first",
      "own second",
      "ends later",
    ]);
    expect(block.markdown).not.toContain("own ended");
    expect(block.markdown).not.toContain("already dreamed");
    expect(block.leftOut).toBe(2);
    expect(block.included).toHaveLength(5);
  });

  it("prints both briefs of a shared namespace, the same words once, within the size", async () => {
    const ynm = store([], undefined, [
      {
        id: "project",
        level: "distributed",
        location: "d",
        log: new MemoryLog("d", "distributed"),
      },
    ]);
    await writeBrief(ynm, "project/api", ["held in both", "private item"]);
    const item = { kind: "fact", sources: ["01M0000000000000000000BBBB"] };
    await ynm.remember({
      type: "reflective",
      level: "distributed",
      namespace: "project/api",
      subject: briefSubject("project/api"),
      content: "shared",
      data: {
        items: [
          { ...item, rank: 1, text: "shared item" },
          { ...item, rank: 2, text: "held in both" },
        ],
      },
      dataSchema: BRIEF_DATA_SCHEMA,
    });
    for (const named of [namespace, ["project/api"]]) {
      const block = await ynm.context({ namespace: named, size: "large" });
      expect(lines(block.markdown).sort()).toEqual(["held in both", "private item", "shared item"]);
    }
    const hook = await sessionStartHook(ynm, {}, ["project/api"], "large", home);
    const printed = hook.hookSpecificOutput?.additionalContext as string;
    expect(printed.match(/held in both/g)).toHaveLength(1);
    expect(printed).toContain("private item");
    expect(printed).toContain("shared item");
    const small = await ynm.context({ namespace: ["project/api"], budgetTokens: 30 });
    expect(small.tokens).toBeLessThanOrEqual(30);
  });

  it("lists memories by rank where a namespace has no brief yet", async () => {
    const ynm = store();
    await say(ynm, "a memory");
    const first = await start(ynm);
    expect(lines(first)).toEqual(["a memory"]);
    expect(await start(ynm)).not.toContain("since the last start");
  });

  it("says what changed in the brief since the last start here", async () => {
    const ynm = store();
    await writeBrief(ynm, "user/u", ["kept", "dropped"]);
    expect(await start(ynm)).not.toContain("since the last start");
    await writeBrief(ynm, "user/u", ["kept", "added"]);
    const second = await start(ynm);
    expect(second).toContain("Brief of user/u since the last start here: 1 new, 1 removed.");
    expect(second).toContain("- (new, fact) added");
    expect(second).toContain("- (fact) kept");
    expect(second).not.toContain("dropped");
    expect(await start(ynm)).not.toContain("since the last start");
  });

  it("lists memories by rank where every item of the brief has ended", async () => {
    const ynm = store();
    await writeBrief(ynm, "user/u", [{ text: "gone", validTo: "2026-09-01T00:00:00.000Z" }]);
    await say(ynm, "a memory");
    await say(ynm, "ends later", { validTo: "2027-01-01T00:00:00.000Z" });
    const block = await ynm.context({ namespace });
    expect(lines(block.markdown).sort()).toEqual(["a memory", "ends later"]);
    expect(block.leftOut).toBeFalsy();
  });

  it("lists memories by rank once a brief is forgotten", async () => {
    const ynm = store();
    await say(ynm, "a memory");
    await writeBrief(ynm, "user/u", ["item"]);
    await start(ynm);
    const [brief] = (await ynm.list({ namespace: "user/u" })).filter(
      (m) => m.subject === briefSubject("user/u")
    );
    await ynm.forget({ memoryId: brief?.memoryId as string, reason: "test" });
    const block = await start(ynm);
    expect(block).toContain("0 new, 1 removed.");
    expect(lines(block)).toContain("a memory");
  });

  it("leaves out the brief of a sub-namespace", async () => {
    const ynm = store();
    await writeBrief(ynm, "project/api/child", [
      "child item",
      { text: "child ended", validTo: "2026-09-01T00:00:00.000Z" },
    ]);
    await say(ynm, "a memory");
    const block = await ynm.context({ namespace });
    expect(lines(block.markdown)).toEqual(["a memory"]);
    expect(block.leftOut).toBeFalsy();
  });

  it("shows everything tagged since the last start, and counts what does not fit", async () => {
    const ynm = store([{ tag: "note", limit: "since-start" }]);
    await say(ynm, "old note", { tags: ["note"] });
    await writeBrief(ynm, "user/u", ["item"]);
    expect(await start(ynm)).toContain("old note");
    for (let i = 0; i < 4; i++)
      await say(ynm, `new note ${i} ${"x".repeat(900)}`, { tags: ["note"] });
    const small = await sessionStartHook(ynm, {}, namespace, "small", home);
    const text = small.hookSpecificOutput?.additionalContext as string;
    expect(text).not.toContain("old note");
    expect(text).toContain("new note 3");
    expect(text).toMatch(/\(\d tagged note since the last start\)/);
  });
});

describe("why each memory is in the block", () => {
  const namespace = ["user/u", "team/t=30%", "project/p"];
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "ynm-why-"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  /** A store that reads the same record of last starts as the hook writes. */
  async function seeded() {
    const ynm = store([{ tag: "goal", limit: 1 }], (names) => readLastStarts(home, names));
    const ids: Record<string, string> = {};
    const keep = async (content: string, extra: Record<string, unknown> = {}) => {
      ids[content] = (await say(ynm, content, extra)).memoryId;
    };
    await keep("pinned one");
    await ynm.pin(ids["pinned one"] as string);
    await keep("tagged one", { tags: ["goal"] });
    await writeBrief(ynm, "team/t", ["shared item"]);
    await writeBrief(ynm, "user/u", ["own item"]);
    // A namespace with no brief: its memories are listed by rank.
    await keep("plain one", { namespace: "project/p" });
    for (const name of ["user/u", "team/t"])
      ids[name] = (await ynm.list({ namespace: name })).find(
        (m) => m.subject === briefSubject(name)
      )?.memoryId as string;
    return { ynm, ids };
  }

  it.each(["small", "medium", "large"] as const)(
    "matches the hook's block at %s, with a reason for each",
    async (size) => {
      const { ynm, ids } = await seeded();
      // A first start, then a change, so the next block says what changed in a brief.
      await sessionStartHook(ynm, {}, namespace, size, home);
      await writeBrief(ynm, "user/u", ["own item", "added item"]);
      // Written since the brief and with an end date: listed as newest.
      const ends = await say(ynm, "ends later", { validTo: "2027-01-01T00:00:00.000Z" });
      for (let i = 0; i < 12; i++)
        await say(ynm, `filler ${i} ${"x".repeat(900)}`, { namespace: "project/p" });

      const block = await ynm.context({ namespace, size });
      const hook = await sessionStartHook(ynm, {}, namespace, size, home);
      const text = hook.hookSpecificOutput?.additionalContext as string;
      expect(text.endsWith(block.markdown.trim())).toBe(true);

      const reasons = new Map(block.reasons?.map((r) => [r.id, r]));
      expect(reasons.get(ids["pinned one"] as string)?.reason).toBe("pinned");
      expect(reasons.get(ids["tagged one"] as string)).toMatchObject({
        reason: "tag",
        tag: "goal",
      });
      expect(reasons.get(ends.memoryId)?.reason).toBe("newest");
      expect(reasons.get(ids["user/u"] as string)?.reason).toBe("brief");
      expect(reasons.get(ids["team/t"] as string)?.reason).toBe("brief");
      // Every memory listed is in `reasons`, the briefs beside them, and nothing else.
      expect([...reasons.keys()].sort()).toEqual(
        [...block.included, ids["user/u"], ids["team/t"]].sort()
      );
      const ranked = block.reasons?.filter((r) => r.reason === "rank") ?? [];
      expect(ranked.length).toBeGreaterThan(0);
      // One printed item for each memory listed, the rest being the briefs' lines.
      expect(lines(block.markdown)).toHaveLength(block.included.length + 4);
    }
  );

  it("does not list a brief none of whose items is printed", async () => {
    const ynm = store([], (names) => readLastStarts(home, names));
    const soon = "2026-09-29T00:30:00.000Z";
    await writeBrief(ynm, "user/u", [
      { text: "first", validTo: soon },
      { text: "second", validTo: soon },
    ]);
    await sessionStartHook(ynm, {}, ["user/u"], "large", home);
    // Past the items' end: only the line that says what changed is printed.
    // The store's clock gains a minute each time it is read.
    for (let i = 0; i < 30; i++) await say(ynm, `tick ${i}`, { namespace: "other" });
    const block = await ynm.context({ namespace: ["user/u"] });
    expect(lines(block.markdown)).toEqual([
      "Brief of user/u since the last start here: 0 new, 2 removed.",
    ]);
    expect(block.reasons).toEqual([]);
  });

  it("lists only the store's brief whose item is printed", async () => {
    const ynm = store([], undefined, [
      {
        id: "team",
        level: "distributed",
        location: "mem2",
        log: new MemoryLog("t", "distributed"),
      },
    ]);
    await writeBrief(ynm, "user/u", ["standing"]);
    const text = "ended";
    const ended = await ynm.remember({
      type: "reflective",
      level: "distributed",
      namespace: "user/u",
      subject: briefSubject("user/u"),
      content: text,
      data: {
        items: [
          {
            kind: "fact",
            text,
            sources: ["01M0000000000000000000BBBB"],
            rank: 1,
            validTo: "2026-09-01T00:00:00.000Z",
          },
        ],
      },
      dataSchema: BRIEF_DATA_SCHEMA,
    });
    const briefs = (await ynm.list({ namespace: "user/u" })).filter(
      (m) => m.subject === briefSubject("user/u")
    );
    expect(briefs).toHaveLength(2);
    const block = await ynm.context({ namespace: ["user/u"] });
    expect(lines(block.markdown)).toEqual(["standing"]);
    const standing = briefs.find((m) => m.memoryId !== ended.memoryId);
    expect(standing?.memoryId).toBeDefined();
    expect(block.reasons).toEqual([{ id: standing?.memoryId, reason: "brief" }]);
  });

  it("ranks all but the pinned where there is no brief", async () => {
    const ynm = store();
    const pinned = await say(ynm, "pinned one");
    await ynm.pin(pinned.memoryId);
    const plain = await say(ynm, "plain one");
    expect((await ynm.context({})).reasons).toEqual([
      { id: pinned.memoryId, reason: "pinned" },
      { id: plain.memoryId, reason: "rank" },
    ]);
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRIEF_DATA_SCHEMA, type BriefItem, briefSubject } from "@ynm/model";
import { MemoryLog } from "@ynm/store";
import { type ContextTag, DEFAULT_REDACTION } from "./config.js";
import { sessionStartHook } from "./hooks/index.js";
import { IndexManager } from "./indexing.js";
import { Ynm } from "./ynm.js";

function store(contextTags: ContextTag[] = []) {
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

  it("orders pinned, shared brief, tagged, own brief, then end-dated since the brief", async () => {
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
    const block = await ynm.context({ namespace });
    expect(lines(block.markdown).slice(0, 6)).toEqual([
      "pinned one",
      "shared item",
      "tagged one",
      "own first",
      "own second",
      "ends later",
    ]);
    expect(block.markdown).not.toContain("own ended");
    expect(block.markdown).not.toContain("already dreamed");
    expect(block.leftOut).toBe(2);
    expect(block.included).toHaveLength(3);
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

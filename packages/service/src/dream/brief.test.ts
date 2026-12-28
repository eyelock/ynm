import { type Brief, BriefSchema, DreamConfigSchema } from "@ynm/model";
import {
  type Judge,
  type Judgment,
  NoneWriter,
  type Question,
  type WriteRequest,
  type Writer,
} from "@ynm/models";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "../config.js";
import { IndexManager } from "../indexing.js";
import { Ynm } from "../ynm.js";
import { dream } from "./engine.js";

interface State {
  namespace: string;
  items: Array<{ id: string; kind: string; text: string }>;
  memories: Array<{ id: string; content: string; standsAlone: boolean; until: string | null }>;
}
type Draft = Array<Record<string, unknown>>;

/** A writer that answers a brief request from a script and records what it was asked. */
class FakeWriter implements Writer {
  readonly name = "fake";
  readonly asked: State[] = [];
  fail = false;
  constructor(public draft: (state: State) => Draft) {}
  /** How often it stood in for a judge. */
  judged = 0;
  async write<T>(req: WriteRequest<T>) {
    if (req.schemaName === "judgments") {
      this.judged += 1;
      const value = req.schema.parse({ unsupported: { noul: 0 }, wrongDate: { noul: 0 } });
      return { value, model: "fake" };
    }
    if (req.schemaName !== "brief") throw new Error(`unexpected write ${req.schemaName}`);
    if (this.fail) throw new Error("writer down");
    const state = req.state as unknown as State;
    this.asked.push(state);
    return { value: req.schema.parse({ items: this.draft(state) }), model: "fake" };
  }
}

/** A judge that fails any item whose text says "invented". */
class FakeJudge implements Judge {
  readonly name: string = "fake";
  readonly calibrated = true;
  readonly checked: string[] = [];
  /** Everything it was sent, checks and write judgments alike. */
  readonly sent: string[] = [];
  constructor(readonly hosted = false) {}
  limits() {
    return { stateTokens: 1e6, requestTokens: 1e6, maxChoices: 255 };
  }
  async judge<Q extends Record<string, Question>>(
    state: unknown,
    questions: Q
  ): Promise<Judgment<Q>> {
    this.sent.push(JSON.stringify(state));
    const summary = (state as { summary?: string }).summary;
    if (summary) this.checked.push(summary);
    const answers = Object.fromEntries(
      Object.keys(questions).map((id) => [
        id,
        id === "importance"
          ? { type: "score", score: 2, legend: {}, probabilities: {}, confidence: 0 }
          : { type: "noul", noul: summary?.includes("invented") ? 0.9 : 0.01 },
      ])
    ) as Judgment<Q>["answers"];
    return { answers, model: "fake", calibrated: true };
  }
}

function make(
  writer: Writer,
  judge: Judge = new FakeJudge(),
  config: object = {},
  otherStores: string[] = []
) {
  let t = 0;
  const clock = { day: "2026-09-29" };
  const now = () => new Date(Date.parse(`${clock.day}T00:00:00.000Z`) + ++t * 1000);
  const settings = DreamConfigSchema.parse({ judgeOnWrite: false, ...config });
  const ynm = new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "p", log: new MemoryLog("p", "personal") },
      {
        id: "project",
        level: "distributed",
        location: "d",
        log: new MemoryLog("d", "distributed"),
      },
      ...otherStores.map((id) => ({
        id,
        level: "distributed" as const,
        location: id,
        log: new MemoryLog(id, "distributed"),
      })),
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    models: { judge, writer, resolution: { judge: "test", writer: "test" } },
    dream: settings,
    now,
  });
  const run = (input: Record<string, unknown> = { passes: ["brief"] }) =>
    dream(ynm, input, { judge, writer, config: settings, now });
  const add = (content: string, more: Record<string, unknown> = {}) =>
    ynm.remember({ type: "episodic", level: "distributed", namespace: "team", content, ...more });
  const briefs = async (namespace = "team") =>
    (await ynm.list({ namespace, includeTombstoned: false })).filter(
      (m) => m.subject === `brief:${namespace}`
    );
  const items = async (namespace = "team"): Promise<Brief["items"]> =>
    BriefSchema.parse((await briefs(namespace))[0]?.current.data).items;
  return { ynm, run, add, briefs, items, clock };
}

/** One rule from every memory shown, keeping what is there above it. */
const ruleFromAll =
  (text: string) =>
  (s: State): Draft => [
    ...s.items.map((i) => ({ keep: i.id })),
    { text, kind: "rule", sources: s.memories.map((m) => m.id) },
  ];

describe("brief pass", () => {
  it("drops an item once a shared memory covers its sources, until that one is forgotten", async () => {
    const writer = new FakeWriter(ruleFromAll("Run the gate before tagging."));
    const { ynm, run, add, items } = make(writer);
    const a = await add("Release slipped: the gate was skipped.");
    const b = await add("Release slipped again without the gate.");
    await run();
    const shared = await ynm.remember({
      type: "semantic",
      level: "distributed",
      namespace: "common",
      content: "Gate every release.",
    });
    // As an approval marks them.
    for (const { memoryId } of [a, b]) {
      await ynm.annotate({ memoryId, data: { coveredBy: shared.memoryId } });
      await ynm.annotate({ memoryId, data: { briefed: "" } });
    }
    const asked = writer.asked.length;
    await run({ passes: ["brief"], namespace: "team" });
    expect(await items()).toEqual([]);
    expect(writer.asked).toHaveLength(asked);
    await ynm.forget({ memoryId: shared.memoryId });
    await run();
    expect(await items()).toHaveLength(1);
  });

  it("writes one ranked reflective memory per namespace and supersedes it next time", async () => {
    const writer = new FakeWriter(ruleFromAll("Run the gate before tagging."));
    const { run, add, briefs, items } = make(writer);
    const a = await add("Release slipped: the gate was skipped.");
    const b = await add("Release slipped again without the gate.", { type: "semantic" });

    const report = await run();
    expect(report.passes.brief?.changed).toEqual(["team"]);
    const [first] = await briefs();
    expect(first).toMatchObject({ type: "reflective", level: "distributed", namespace: "team" });
    expect(first?.current.dataSchema).toBe("ynm.brief/v1");
    expect(first?.current.content).toBe("1. Run the gate before tagging.");
    expect(await items()).toEqual([
      {
        text: "Run the gate before tagging.",
        kind: "rule",
        rank: 1,
        sources: [a.memoryId, b.memoryId],
      },
    ]);

    writer.draft = (s) => [
      { text: "The gate is now automatic.", kind: "fact", sources: ["m1"] },
      ...s.items.map((i) => ({ keep: i.id })),
    ];
    await add("The gate runs in CI from today.");
    await run();
    // Only what it had not read, and the brief as it stood.
    expect(writer.asked[1]?.memories.map((m) => m.content)).toEqual([
      "The gate runs in CI from today.",
    ]);
    expect(writer.asked[1]?.items.map((i) => i.text)).toEqual(["Run the gate before tagging."]);
    const after = await briefs();
    expect(after.map((m) => m.memoryId)).toEqual([first?.memoryId]);
    expect((await items()).map((i) => [i.rank, i.text])).toEqual([
      [1, "The gate is now automatic."],
      [2, "Run the gate before tagging."],
    ]);
  });

  it("asks nothing when there is nothing new", async () => {
    const writer = new FakeWriter(ruleFromAll("r"));
    const { run, add } = make(writer);
    await add("one");
    await add("two");
    await run();
    const report = await run();
    expect(writer.asked).toHaveLength(1);
    expect(report.passes.brief?.candidates).toBe(0);
  });

  it("writes no new version, and reports no change, when the writer keeps every item", async () => {
    const writer = new FakeWriter(ruleFromAll("Run the gate before tagging."));
    const { run, add, briefs } = make(writer);
    await add("one");
    await add("two");
    await run();
    const [first] = await briefs();

    writer.draft = (s) => s.items.map((i) => ({ keep: i.id }));
    await add("three");
    for (const dryRun of [true, false]) {
      const report = await run({ passes: ["brief"], dryRun, judge: dryRun });
      expect(report.passes.brief?.changed).toEqual([]);
    }
    expect((await briefs())[0]?.current.id).toBe(first?.current.id);
    // Read all the same, so the next run does not read it again.
    await run();
    expect(writer.asked).toHaveLength(3);
  });

  it("needs two sources for a rule, unless one is pinned, important or tagged", async () => {
    const writer = new FakeWriter((s) =>
      s.memories.map((m) => ({ text: `rule of ${m.content}`, kind: "rule", sources: [m.id] }))
    );
    const { run, add, ynm, items } = make(writer, new FakeJudge(), {
      brief: { qualifyTags: ["lesson"] },
    });
    await add("plain");
    await add("important", { importance: 0.9 });
    await add("tagged", { tags: ["lesson"] });
    const pinned = await add("pinned");
    await ynm.annotate({ memoryId: pinned.memoryId, pinned: true });
    await run();
    expect((await items()).map((i) => i.text).sort()).toEqual([
      "rule of important",
      "rule of pinned",
      "rule of tagged",
    ]);
  });

  it("leaves out an item that fails its check and flags its sources", async () => {
    const writer = new FakeWriter((s) => [
      { text: "invented claim", kind: "fact", sources: [s.memories[0]?.id] },
      { text: "true claim", kind: "fact", sources: [s.memories[1]?.id] },
    ]);
    const { run, add, ynm, items } = make(writer);
    const a = await add("first");
    await add("second");
    const report = await run();
    expect((await items()).map((i) => i.text)).toEqual(["true claim"]);
    expect(report.passes.brief?.flagged).toEqual([a.memoryId]);
    expect(
      (await ynm.list({ needsReview: true, includeTombstoned: false })).map((m) => m.memoryId)
    ).toEqual([a.memoryId]);
  });

  it("keeps the items a failed replacement would have replaced", async () => {
    const writer = new FakeWriter(ruleFromAll("old rule"));
    const { run, add, items } = make(writer);
    await add("a");
    await add("b");
    await run();
    writer.draft = () => [
      { text: "invented merge", kind: "fact", sources: ["m1"], replaces: ["i1"] },
    ];
    await add("c");
    await run();
    expect((await items()).map((i) => i.text)).toEqual(["old rule"]);
  });

  it("merges: a replacing item takes the sources of what it replaces", async () => {
    const writer = new FakeWriter(ruleFromAll("old rule"));
    const { run, add, items } = make(writer);
    const a = await add("a");
    const b = await add("b");
    await run();
    writer.draft = () => [{ text: "merged rule", kind: "rule", sources: ["m1"], replaces: ["i1"] }];
    const c = await add("c");
    await run();
    expect(await items()).toEqual([
      { text: "merged rule", kind: "rule", rank: 1, sources: [a.memoryId, b.memoryId, c.memoryId] },
    ]);
  });

  it("never sends a personal source to a hosted judge, even when the user allows it for others", async () => {
    const writer = new FakeWriter(ruleFromAll("personal rule"));
    const judge = new FakeJudge(true);
    const { run, ynm, briefs } = make(writer, judge, { hostedJudgePersonal: true });
    for (const content of ["a", "b"])
      await ynm.remember({ type: "episodic", namespace: "user/u", content });
    await run();
    // The writer checks it instead.
    expect(judge.checked).toEqual([]);
    expect(writer.judged).toBe(1);
    expect((await briefs("user/u")).map((m) => m.level)).toEqual(["personal"]);
  });

  it("never follows a shared brief's source to a personal memory, or shows it to a judge", async () => {
    const writer = new FakeWriter(ruleFromAll("ours"));
    const judge = new FakeJudge(true);
    const { run, ynm, add, briefs, items } = make(writer, judge);
    const a = await add("a");
    const b = await add("b");
    await run();
    await ynm.remember({
      type: "procedural",
      namespace: "user/u",
      content: "private procedure",
      links: [{ rel: "derives-from", to: a.memoryId }],
    });
    await ynm.forget({ memoryId: a.memoryId });
    const c = await add("c");
    writer.draft = (s) => [{ text: "newer", kind: "rule", sources: s.memories.map((m) => m.id) }];
    await run({ passes: ["brief"], namespace: "team" });
    expect(judge.sent.join("\n")).not.toContain("private procedure");
    expect((await briefs()).map((m) => m.level)).toEqual(["distributed"]);
    expect((await items())[0]?.sources).toEqual([b.memoryId, c.memoryId]);
  });

  it("follows a shared source to its shared heir past a personal one", async () => {
    const writer = new FakeWriter(ruleFromAll("ours"));
    const { run, ynm, add, items } = make(writer);
    const a = await add("a");
    await add("b");
    await run();
    await ynm.remember({
      type: "procedural",
      namespace: "user/u",
      content: "private procedure",
      links: [{ rel: "derives-from", to: a.memoryId }],
    });
    const heir = await add("merged", { links: [{ rel: "derives-from", to: a.memoryId }] });
    await ynm.forget({ memoryId: a.memoryId });
    writer.draft = (s) => s.items.map((i) => ({ keep: i.id }));
    await run({ passes: ["brief"], namespace: "team" });
    expect((await items())[0]?.sources).toContain(heir.memoryId);
  });

  it("does not follow a store's source out to a personal memory in another namespace", async () => {
    const writer = new FakeWriter(ruleFromAll("mine"));
    const judge = new FakeJudge(true);
    const { run, ynm, add, briefs } = make(writer, judge);
    const mine = { namespace: "user/u" };
    const a = await add("a", mine);
    await add("b", mine);
    await run();
    await ynm.remember({
      type: "procedural",
      namespace: "other",
      content: "private procedure",
      links: [{ rel: "derives-from", to: a.memoryId }],
    });
    await ynm.forget({ memoryId: a.memoryId });
    await add("c", mine);
    writer.draft = () => [{ text: "newer", kind: "rule", sources: ["m1"], replaces: ["i1"] }];
    await run({ passes: ["brief"], namespace: "user/u" });
    expect(judge.sent.join("\n")).not.toContain("private procedure");
    expect((await briefs("user/u")).map((m) => m.level)).toEqual(["distributed"]);
  });

  it("does not let the write judge send a personal brief to a hosted judge", async () => {
    const writer = new FakeWriter(ruleFromAll("personal rule"));
    const judge = new FakeJudge(true);
    const { run, ynm, briefs } = make(writer, judge, {
      hostedJudgePersonal: true,
      judgeOnWrite: true,
    });
    for (const content of ["a", "b"])
      await ynm.remember({ type: "episodic", namespace: "user/u", content });
    judge.sent.length = 0;
    await run();
    expect((await briefs("user/u")).map((m) => m.level)).toEqual(["personal"]);
    expect(judge.sent).toEqual([]);
  });

  it("makes a brief with any personal source personal", async () => {
    const writer = new FakeWriter(ruleFromAll("mine"));
    const { run, ynm, add, briefs } = make(writer);
    await ynm.remember({ type: "episodic", namespace: "user/u", content: "private" });
    await add("shared", { namespace: "user/u" });
    await run();
    expect((await briefs("user/u")).map((m) => m.level)).toEqual(["personal"]);
  });

  it("briefs a namespace holding both levels as two, each from its own memories", async () => {
    const writer = new FakeWriter((s) => [
      ...s.items.map((i) => ({ keep: i.id })),
      {
        text: s.memories.map((m) => m.content).join(" "),
        kind: "rule",
        sources: s.memories.map((m) => m.id),
      },
    ]);
    const judge = new FakeJudge(true);
    const { run, ynm, add, briefs } = make(writer, judge, { hostedJudgePersonal: true });
    const note = (content: string) =>
      ynm.remember({ type: "episodic", namespace: "team", content });
    await note("private one");
    await note("private two");
    await add("ours one");
    await add("ours two");
    await run();
    const held = async () =>
      Object.fromEntries((await briefs()).map((m) => [m.level, m.current.content]));
    expect(await held()).toEqual({
      distributed: "1. ours one ours two",
      personal: "1. private one private two",
    });
    expect(judge.sent.join("\n")).not.toContain("private");

    // Each memory was read for its own brief, so nothing is read twice.
    const asked = writer.asked.length;
    await run();
    expect(writer.asked).toHaveLength(asked);
    await note("private three");
    await run();
    expect(writer.asked.at(-1)?.memories.map((m) => m.content)).toEqual(["private three"]);
  });

  it("leaves a personal brief what rests on personal memory once its namespace is shared", async () => {
    const writer = new FakeWriter((s) => [
      ...s.items.map((i) => ({ keep: i.id })),
      ...s.memories.map((m) => ({ text: m.content, kind: "fact", sources: [m.id] })),
    ]);
    const { run, ynm, add, briefs } = make(writer);
    await ynm.remember({ type: "episodic", namespace: "team", content: "private" });
    await run();
    // An item drawn from shared memory alone, as a brief made before the split can hold.
    const shared = await add("ours");
    const [old] = await briefs();
    const data = BriefSchema.parse(old?.current.data);
    await ynm.supersede({
      memoryId: old?.memoryId as string,
      content: old?.current.content as string,
      data: {
        items: [
          ...data.items,
          { text: "from ours", kind: "fact", rank: 2, sources: [shared.memoryId] },
        ],
      },
      dataSchema: "ynm.brief/v1",
    });
    await run();
    expect(Object.fromEntries((await briefs()).map((m) => [m.level, m.current.content]))).toEqual({
      distributed: "1. ours",
      personal: "1. private",
    });
    expect((await briefs()).find((m) => m.level === "personal")?.memoryId).toBe(old?.memoryId);
  });

  it.each(["team", "user/u"])(
    "keeps one brief of %s for each shared store, from that store alone",
    async (namespace) => {
      const writer = new FakeWriter((s) => [
        ...s.items.map((i) => ({ keep: i.id })),
        {
          text: s.memories.map((m) => m.content).join(" "),
          kind: "rule",
          sources: s.memories.map((m) => m.id),
        },
      ]);
      const { run, ynm, briefs } = make(writer, new FakeJudge(), {}, ["other"]);
      const put = (content: string, mount: string, more: Record<string, unknown> = {}) =>
        ynm.remember(
          { type: "episodic", level: "distributed", namespace, content, ...more },
          mount
        );
      const a = await put("ours one", "project");
      await put("ours two", "project");
      await put("theirs one", "other");
      await put("theirs two", "other");
      const report = await run();
      expect(report.passes.brief?.changed).toEqual([namespace]);
      const texts = async () =>
        Object.fromEntries((await briefs(namespace)).map((m) => [m.mount, m.current.content]));
      expect(await texts()).toEqual({
        project: "1. ours one ours two",
        other: "1. theirs one theirs two",
      });

      // An heir in the other store is not followed.
      await put("theirs merged", "other", { links: [{ rel: "derives-from", to: a.memoryId }] });
      await ynm.forget({ memoryId: a.memoryId });
      await put("ours three", "project");
      await run();
      const ours = (await briefs(namespace)).find((m) => m.mount === "project");
      expect(BriefSchema.parse(ours?.current.data).items[0]?.sources).toHaveLength(2);
      expect(ours?.current.content).toBe("1. ours two ours three");
    }
  );

  it("takes every store's items into a personal brief of one's own namespace", async () => {
    const writer = new FakeWriter((s) => [
      ...s.items.map((i) => ({ keep: i.id })),
      {
        text: s.memories.map((m) => m.content).join(" "),
        kind: "fact",
        sources: s.memories.map((m) => m.id),
      },
    ]);
    const { run, ynm, briefs, items } = make(writer, new FakeJudge(), {}, ["other"]);
    const put = (content: string, mount: string) =>
      ynm.remember({ type: "episodic", level: "distributed", namespace: "user/u", content }, mount);
    await put("ours", "project");
    await put("theirs", "other");
    await run();
    await ynm.remember({ type: "episodic", namespace: "user/u", content: "private" });
    await run();
    expect((await briefs("user/u")).map((m) => [m.mount, m.level])).toEqual([
      ["personal", "personal"],
    ]);
    expect((await items("user/u")).map((i) => i.text).sort()).toEqual([
      "ours",
      "private",
      "theirs",
    ]);
  });

  it("keeps to the size limit: a new item displaces a lower-ranked one", async () => {
    const long = (word: string) => `${word} ${"x".repeat(240)}`;
    const writer = new FakeWriter((s) => [
      { text: long("first"), kind: "fact", sources: [s.memories[0]?.id] },
      { text: long("second"), kind: "fact", sources: [s.memories[0]?.id] },
    ]);
    const { run, add, items, briefs } = make(writer, new FakeJudge(), { brief: { maxChars: 600 } });
    await add("a");
    await run();
    writer.draft = () => [{ text: long("newest"), kind: "fact", sources: ["m1"] }];
    await add("b");
    await run();
    expect((await items()).map((i) => i.text.split(" ")[0])).toEqual(["newest", "first"]);
    expect((await briefs())[0]?.current.content?.length).toBeLessThanOrEqual(600);
  });

  it("gives an item the end of its sources, and drops it once past", async () => {
    const writer = new FakeWriter(ruleFromAll("Freeze merges."));
    const { run, add, items, clock } = make(writer);
    await add("freeze", { validTo: "2026-10-05" });
    await add("freeze again", { validTo: "2026-10-09" });
    await run();
    expect((await items())[0]?.validTo).toBe("2026-10-09T00:00:00.000Z");
    clock.day = "2026-10-10";
    await run();
    expect(writer.asked).toHaveLength(1);
    expect(await items()).toEqual([]);
  });

  it("drops an item whose sources were all forgotten", async () => {
    const writer = new FakeWriter(ruleFromAll("secretive"));
    const { run, add, ynm, briefs } = make(writer);
    const a = await add("a");
    const b = await add("b");
    await run();
    await ynm.forget({ memoryId: a.memoryId });
    await ynm.forget({ memoryId: b.memoryId });
    await run();
    expect((await briefs())[0]?.current.content).toBe("No items.");
    expect(writer.asked).toHaveLength(1);
  });

  it.each([
    ["rule", []],
    ["fact", ["gate first"]],
  ])(
    "checks a %s again on what is left when one of its sources is forgotten",
    async (kind, left) => {
      const writer = new FakeWriter((s) => [
        ...s.items.map((i) => ({ keep: i.id })),
        {
          text: s.memories.map((m) => m.content).join(" and "),
          kind,
          sources: s.memories.map((m) => m.id),
        },
      ]);
      const { run, add, ynm, items } = make(writer);
      const a = await add("codename ORCHID");
      await add("gate first");
      await run();
      await ynm.forget({ memoryId: a.memoryId });
      await run({});
      await run({});
      expect(writer.asked[1]?.memories.map((m) => m.content)).toEqual(["gate first"]);
      expect((await items()).map((i) => i.text)).toEqual(left);
    }
  );

  it.each(["writer fails", "there is no writer"])(
    "drops an item that lost a source when the %s, and reads the rest later",
    async (how) => {
      const writer = new FakeWriter(ruleFromAll("codename and gate"));
      const { run, add, ynm, items } = make(writer);
      const a = await add("a");
      const b = await add("b");
      await run();
      await ynm.forget({ memoryId: a.memoryId });
      if (how === "writer fails") writer.fail = true;
      else Object.assign(writer, { name: "none" });
      await run();
      expect(await items()).toEqual([]);
      expect((await ynm.find(b.memoryId))?.briefed).toBeFalsy();
      writer.fail = false;
      Object.assign(writer, { name: "fake" });
      writer.draft = () => [];
      await run();
      expect(writer.asked.at(-1)?.memories.map((m) => m.content)).toEqual(["b"]);
    }
  );

  it("reads a namespace again once its brief is forgotten", async () => {
    const writer = new FakeWriter(ruleFromAll("kept"));
    const { run, add, ynm, items, briefs } = make(writer);
    const a = await add("a");
    const b = await add("b");
    await run();
    const [first] = await briefs();
    await ynm.forget({ memoryId: first?.memoryId as string });
    await run({});
    await run({});
    expect(writer.asked.map((s) => s.memories.map((m) => m.content))).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
    expect((await items())[0]?.sources).toEqual([a.memoryId, b.memoryId]);
  });

  it("writes an empty brief when a second reading gives no items, and reads only once", async () => {
    const writer = new FakeWriter(ruleFromAll("kept"));
    const { run, add, ynm, briefs } = make(writer);
    await add("a");
    await add("b");
    await run();
    const [first] = await briefs();
    await ynm.forget({ memoryId: first?.memoryId as string });
    writer.draft = () => [];
    await run();
    await run();
    expect(writer.asked).toHaveLength(2);
    expect((await briefs()).map((m) => m.current.content)).toEqual(["No items."]);
  });

  it.each([
    ["with a writer", false],
    ["without one", true],
  ])("carries a second live brief's items over before retiring it, %s", async (_, none) => {
    const writer = new FakeWriter(ruleFromAll("first clone's rule"));
    const { run, add, ynm, items, briefs } = make(writer);
    const a = await add("a");
    const b = await add("b");
    await run();
    const [first] = await briefs();
    // What a sync brings in: another clone's first brief of the same namespace.
    const item = (text: string, rank: number, sources: string[]) => ({
      text,
      kind: "rule",
      rank,
      sources,
    });
    await ynm.remember({
      type: "reflective",
      level: "distributed",
      namespace: "team",
      subject: "brief:team",
      content: "another brief",
      data: {
        items: [
          item("second clone's rule", 1, [b.memoryId]),
          item("first clone's rule", 2, [b.memoryId]),
        ],
      },
      dataSchema: "ynm.brief/v1",
    });
    if (none) Object.assign(writer, { name: "none" });
    await run();
    expect(writer.asked).toHaveLength(1);
    expect(await briefs()).toHaveLength(1);
    expect((await briefs())[0]?.memoryId).not.toBe(first?.memoryId);
    expect((await items()).map((i) => [i.text, [...i.sources].sort()])).toEqual([
      ["second clone's rule", [b.memoryId]],
      ["first clone's rule", [a.memoryId, b.memoryId].sort()],
    ]);
  });

  it("takes no item from a personal brief into a shared one", async () => {
    const writer = new FakeWriter(ruleFromAll("drawn from private notes"));
    const { run, ynm, add, briefs } = make(writer);
    const mine = await ynm.remember({ type: "episodic", namespace: "team", content: "private a" });
    await ynm.remember({ type: "episodic", namespace: "team", content: "private b" });
    await run();
    await add("shared copy", { links: [{ rel: "derives-from", to: mine.memoryId }] });
    writer.draft = (s) => s.items.map((i) => ({ keep: i.id }));
    await run();
    // The personal one still holds it, on a personal source; the shared one took nothing over.
    expect((await briefs()).map((m) => [m.level, m.current.content]).sort()).toEqual([
      ["distributed", "No items."],
      ["personal", "1. drawn from private notes"],
    ]);
  });

  it.each(["writer", "judge"])(
    "keeps the last brief and leaves its sources unread when the %s fails",
    async (which) => {
      const writer = new FakeWriter(ruleFromAll("kept"));
      const judge = new FakeJudge();
      const { run, add, ynm, items, briefs } = make(writer, judge);
      await add("a");
      await add("b");
      await run();
      const [last] = await briefs();
      const c = await add("c");
      writer.draft = (st) => [
        ...st.items.map((i) => ({ keep: i.id })),
        { text: "never", kind: "fact", sources: ["m1"] },
      ];
      const original = judge.judge.bind(judge);
      if (which === "writer") writer.fail = true;
      else
        judge.judge = async (state, questions) => {
          if ("unsupported" in questions) throw new Error("judge down");
          return original(state, questions);
        };
      // A full run: the failed source is not marked dreamed either.
      const report = await run({});
      expect(report.passes.brief?.notes[0]).toContain(`${which} down`);
      expect((await briefs())[0]?.current.id).toBe(last?.current.id);
      expect((await ynm.find(c.memoryId))?.briefed).toBeUndefined();
      expect((await ynm.find(c.memoryId))?.dreamed).toBeUndefined();
      writer.fail = false;
      judge.judge = original;
      await run();
      expect((await items()).map((i) => i.text)).toEqual(["kept", "never"]);
      expect((await ynm.find(c.memoryId))?.briefed).toBeDefined();
    }
  );

  it("forgets no memory, and no other pass touches a brief", async () => {
    const writer = new FakeWriter(ruleFromAll("Yesterday is a word the brief keeps."));
    const { run, add, ynm, briefs } = make(writer);
    await add("a", { tags: ["occurrence"] });
    await add("b", { tags: ["occurrence"] });
    await run();
    const [first] = await briefs();
    await run({});
    await run({});
    expect((await briefs())[0]?.current.id).toBe(first?.current.id);
    expect(await ynm.list({ namespace: "team", includeTombstoned: false })).toHaveLength(3);
  });

  it("writes nothing without a writer, and a dry run calls no model", async () => {
    const none = make(new NoneWriter());
    await none.add("a");
    const report = await none.run();
    expect(report.passes.brief).toMatchObject({ skipped: 1, fallback: true, changed: [] });
    expect(await none.briefs()).toEqual([]);

    const writer = new FakeWriter(ruleFromAll("r"));
    const dry = make(writer);
    await dry.add("a");
    const listed = await dry.run({ passes: ["brief"], dryRun: true });
    expect(listed.passes.brief).toMatchObject({ candidates: 1, changed: [] });
    expect(writer.asked).toEqual([]);
  });
});

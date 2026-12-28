import { type Brief, BriefSchema, DreamConfigSchema } from "@ynm/model";
import {
  HeuristicJudge,
  type Judge,
  type Judgment,
  type Question,
  type WriteRequest,
  type Writer,
} from "@ynm/models";
import { MemoryLog } from "@ynm/store";
import { briefCorrect } from "./brief-correct.js";
import { DEFAULT_REDACTION } from "./config.js";
import { dream } from "./dream/engine.js";
import { IndexManager } from "./indexing.js";
import { Ynm } from "./ynm.js";

interface State {
  items: Array<{ id: string; kind: string; text: string }>;
  memories: Array<{ id: string; content: string }>;
  corrected?: Array<{ was: string; now: string | null }>;
}
type Draft = Array<Record<string, unknown>>;

/** A writer that stubbornly drafts from a script, corrections or not. */
class FakeWriter implements Writer {
  readonly name = "fake";
  readonly asked: State[] = [];
  readonly instructions: string[] = [];
  during?: () => Promise<unknown>;
  constructor(public draft: (state: State) => Draft) {}
  async write<T>(req: WriteRequest<T>) {
    const state = req.state as unknown as State;
    this.asked.push(state);
    this.instructions.push(req.instructions);
    await this.during?.();
    return { value: req.schema.parse({ items: this.draft(state) }), model: "fake" };
  }
}

/** Passes everything, except a restatement: any summary containing a word of `again`. */
class FakeJudge implements Judge {
  readonly name = "fake";
  readonly calibrated = true;
  readonly hosted = false;
  again = "never-matches";
  readonly seen: Array<{ summary: string; sources: string }> = [];
  limits() {
    return { stateTokens: 1e6, requestTokens: 1e6, maxChoices: 255 };
  }
  async judge<Q extends Record<string, Question>>(
    state: unknown,
    questions: Q
  ): Promise<Judgment<Q>> {
    const s = state as { summary?: string; sources?: string };
    if (s.summary) this.seen.push({ summary: s.summary, sources: s.sources ?? "" });
    const answers = Object.fromEntries(
      Object.keys(questions).map((id) => [
        id,
        id === "importance"
          ? { type: "score", score: 2, legend: {}, probabilities: {}, confidence: 0 }
          : {
              type: "noul",
              noul: id === "restatesCorrected" && s.summary?.includes(this.again) ? 0.9 : 0.01,
            },
      ])
    ) as Judgment<Q>["answers"];
    return { answers, model: "fake", calibrated: true };
  }
}

const RULE = "Run the gate before tagging.";

/** Keeps what is there and drafts one rule from every memory shown, the same words each time. */
const ruleFromAll =
  (text = RULE) =>
  (s: State): Draft => [
    ...s.items.map((i) => ({ keep: i.id })),
    { text, kind: "rule", sources: s.memories.map((m) => m.id) },
  ];

function make(writer: FakeWriter = new FakeWriter(ruleFromAll()), judge: Judge = new FakeJudge()) {
  let t = 0;
  const now = () => new Date(Date.parse("2026-09-29T00:00:00.000Z") + ++t * 1000);
  const config = DreamConfigSchema.parse({ judgeOnWrite: false });
  const ynm = new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "p", log: new MemoryLog("p", "personal") },
      {
        id: "project",
        level: "distributed",
        location: "d",
        log: new MemoryLog("d", "distributed"),
      },
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    models: { judge, writer, resolution: { judge: "test", writer: "test" } },
    dream: config,
    now,
  });
  const run = () => dream(ynm, { passes: ["brief"] }, { judge, writer, config, now });
  const add = (content: string, more: Record<string, unknown> = {}) =>
    ynm.remember({ type: "episodic", level: "distributed", namespace: "team", content, ...more });
  const memory = async (namespace = "team") =>
    (await ynm.list({ namespace, includeTombstoned: false })).find(
      (m) => m.subject === `brief:${namespace}`
    );
  const data = async (namespace = "team"): Promise<Brief> =>
    BriefSchema.parse((await memory(namespace))?.current.data);
  const texts = async () => (await data()).items.map((i) => i.text);
  const list = async () => (await briefCorrect(ynm, { action: "list", namespace: "team" })).briefs;
  const correct = async (
    action: "remove" | "rewrite",
    text?: string,
    of: string = RULE,
    namespace = "team"
  ) => {
    const { briefs } = await briefCorrect(ynm, { action: "list", namespace });
    const item = briefs.flatMap((b) => b.items).find((i) => i.text === of)?.id;
    return briefCorrect(ynm, { action, namespace, item, text, reason: "wrong" });
  };
  /** Two memories and a first dream over them. */
  const seeded = async () => {
    const a = await add("Release slipped: the gate was skipped.");
    const b = await add("Release slipped again without the gate.");
    await run();
    return { a, b };
  };
  const forgetBrief = async () =>
    ynm.forget({ memoryId: (await memory())?.memoryId as string, reason: "rebuild" });
  return { ynm, writer, judge, run, add, memory, data, texts, list, correct, seeded, forgetBrief };
}

describe("correcting a brief", () => {
  it("stays corrected over the same sources, and may return with a new one", async () => {
    const { seeded, correct, run, add, texts, forgetBrief, data, writer } = make();
    const { a, b } = await seeded();
    await correct("remove");
    expect(await texts()).toEqual([]);
    expect((await data()).corrections).toMatchObject([
      { action: "remove", sources: [a.memoryId, b.memoryId], was: RULE, reason: "wrong" },
    ]);

    // The same sources again: the brief is forgotten, so the next dream reads everything.
    await forgetBrief();
    await run();
    expect(writer.asked[1]?.memories).toHaveLength(2);
    expect(writer.asked[1]?.corrected).toEqual([{ was: RULE, now: null, date: "2026-09-29" }]);
    expect(writer.instructions[1]).toContain("corrected");
    expect(await texts()).toEqual([]);
    expect((await data()).corrections).toHaveLength(1);

    // A rule needs two sources as ever, or one that stands alone.
    const c = await add("The gate was skipped once more and the release broke.", {
      importance: 0.95,
    });
    await run();
    expect((await data()).items).toMatchObject([{ text: RULE, sources: [c.memoryId] }]);
  });

  it("checks a returning item against the new source alone", async () => {
    const judge = new FakeJudge();
    const { seeded, correct, run, add, forgetBrief, data } = make(undefined, judge);
    const { a, b } = await seeded();
    await correct("remove");
    const c = await add("A fresh slip.");
    // Everything is read again, so the writer cites the old sources along with the new one.
    await forgetBrief();
    await run();
    expect((await data()).items).toMatchObject([{ sources: [a.memoryId, b.memoryId, c.memoryId] }]);
    expect(judge.seen.at(-1)?.sources).toBe("[2026-09-29] A fresh slip.");
  });

  it("rewrites an item and does not let the old words come back", async () => {
    const { seeded, correct, run, add, texts, writer, list } = make();
    await seeded();
    const [before] = (await list())[0]?.items ?? [];
    expect(before?.sources.map((s) => s.content)).toEqual([
      "Release slipped: the gate was skipped.",
      "Release slipped again without the gate.",
    ]);
    await correct("rewrite", "Run the gate before tagging a release.");
    expect(await texts()).toEqual(["Run the gate before tagging a release."]);
    expect((await list())[0]?.items[0]?.id).not.toBe(before?.id);

    // The writer tries to put the old words back over the same sources.
    writer.draft = () => [{ text: RULE, kind: "rule", replaces: ["i1"] }];
    await add("Lunch was good.");
    await run();
    expect(await texts()).toEqual(["Run the gate before tagging a release."]);
  });

  it("keeps an item the owner rewrote and then put back", async () => {
    const { seeded, correct, run, add, texts, writer, ynm } = make();
    await seeded();
    const other = "Run the gate before tagging a release.";
    await correct("rewrite", other);
    await correct("rewrite", RULE, other);
    writer.draft = (s) => s.items.map((i) => ({ keep: i.id }));
    await add("Lunch was good.");
    await run();
    expect(await texts()).toEqual([RULE]);
    const item = (await briefCorrect(ynm, { action: "list", namespace: "team" })).briefs[0]
      ?.items[0];
    await expect(
      briefCorrect(ynm, {
        action: "rewrite",
        namespace: "team",
        item: item?.id,
        text: RULE,
        reason: "r",
      })
    ).rejects.toThrow("already");
  });

  it("lets a new memory build on a rewritten item, with the owner's words as support", async () => {
    const { seeded, correct, run, add, data, writer, judge } = make();
    await seeded();
    await correct("rewrite", "Run the gate before tagging a release.");
    writer.draft = (s) => [
      {
        text: "Run the gate, always.",
        kind: "rule",
        sources: [s.memories[0]?.id],
        replaces: ["i1"],
      },
    ];
    await add("The gate caught a bad tag.");
    await run();
    expect((await data()).items.map((i) => i.text)).toEqual(["Run the gate, always."]);
    expect((judge as FakeJudge).seen.at(-1)?.sources).toContain(
      "Run the gate before tagging a release."
    );
  });

  it("leaves out a restatement drawn from other old memories", async () => {
    const writer = new FakeWriter((s) => [
      { text: RULE, kind: "rule", sources: s.memories.slice(0, 2).map((m) => m.id) },
    ]);
    const judge = new FakeJudge();
    const { add, run, correct, forgetBrief, texts, ynm } = make(writer, judge);
    await add("a");
    await add("b");
    await add("c");
    await add("d");
    await run();
    await correct("remove");
    await forgetBrief();
    judge.again = "gate";
    writer.draft = (s) => [
      { text: "Always gate a tag.", kind: "rule", sources: s.memories.slice(2).map((m) => m.id) },
    ];
    await run();
    expect(await texts()).toEqual([]);
    expect(await ynm.list({ needsReview: true, includeTombstoned: false })).toEqual([]);
  });

  it("spots a restatement with no model, by its words", async () => {
    const judge = new HeuristicJudge();
    const answer = async (summary: string) =>
      (
        await judge.judge(
          { summary, sources: "", corrected: "Run the gate before tagging." },
          {
            restatesCorrected: {
              type: "noul",
              instructions: "",
              criteria: { true: "", false: "" },
            },
          }
        )
      ).answers.restatesCorrected.noul;
    expect(await answer("Run the gate before tagging")).toBeGreaterThan(0.5);
    expect(await answer("Lunch is at noon.")).toBeLessThan(0.5);
  });

  it("records counts without content: added, dropped, corrected", async () => {
    const { seeded, correct, run, add, data, writer } = make();
    await seeded();
    expect((await data()).counts).toEqual({ added: 1, dropped: 0, corrected: 0 });
    await correct("remove");
    writer.draft = (s) => [{ text: "Another fact.", kind: "fact", sources: [s.memories[0]?.id] }];
    await add("Another.");
    const report = await run();
    expect((await data()).counts).toEqual({ added: 1, dropped: 0, corrected: 1 });
    expect(report.passes.brief?.notes).toEqual([
      "brief team in project: 1 items, 1 added, 0 dropped, 1 corrected",
    ]);
    await add("More.");
    await run();
    expect((await data()).counts).toMatchObject({ corrected: 0 });
  });

  it("drops a correction's words once a source is forgotten", async () => {
    const { seeded, correct, run, data, ynm, forgetBrief } = make();
    const { a, b } = await seeded();
    await correct("remove");
    await ynm.forget({ memoryId: a.memoryId });
    await run();
    expect((await data()).corrections).toEqual([
      { action: "remove", sources: [b.memoryId], at: expect.any(String) },
    ]);
    // The forgotten brief's copy still has the words: they do not come back from it.
    await forgetBrief();
    await run();
    expect(JSON.stringify((await data()).corrections)).not.toContain(RULE);
    expect((await data()).corrections).toHaveLength(1);
    await ynm.forget({ memoryId: b.memoryId });
    await run();
    expect((await data()).corrections).toBeUndefined();
  });

  const REWRITTEN = "Run the gate before tagging a release.";

  it.each([
    ["remove", undefined, []],
    ["rewrite", REWRITTEN, [REWRITTEN]],
  ] as const)(
    "writes nothing over a %s made while the dream added an item, and adds it next time",
    async (action, text, stands) => {
      const { seeded, correct, run, add, texts, data, writer } = make();
      await seeded();
      writer.draft = (s) => [
        { text: "A new fact.", kind: "fact", sources: [s.memories[0]?.id] },
        ...s.items.map((i) => ({ keep: i.id })),
      ];
      writer.during = () => correct(action, text);
      await add("Something new.");
      const report = await run();
      expect(report.passes.brief?.changed).toEqual([]);
      expect(report.passes.brief?.notes.join()).toContain("corrected while the dream ran");
      expect(await texts()).toEqual(stands);

      writer.during = undefined;
      await run();
      expect(writer.asked.at(-1)?.memories.map((m) => m.content)).toEqual(["Something new."]);
      expect(await texts()).toEqual(["A new fact.", ...stands]);
      expect((await data()).corrections).toHaveLength(1);
    }
  );

  it.each([
    ["remove", undefined, []],
    ["rewrite", REWRITTEN, [REWRITTEN]],
  ] as const)(
    "keeps the old claim out when the dream reworded an item under a %s",
    async (action, text, stands) => {
      const { seeded, correct, run, add, texts, writer } = make();
      await seeded();
      const reworded = "Always run the gate first.";
      // Replaces the item, from its sources and the memory the dream is reading.
      writer.draft = (s) => [
        {
          text: reworded,
          kind: "rule",
          sources: s.memories.map((m) => m.id),
          replaces: s.items.map((i) => i.id),
        },
      ];
      writer.during = () => correct(action, text);
      await add("An older slip.");
      await run();
      expect(await texts()).toEqual(stands);

      // Read again, that memory is still older than the correction: no support.
      writer.during = undefined;
      await run();
      expect(await texts()).toEqual(stands);

      // Newer support brings it back.
      await add("The gate was skipped again.", { importance: 0.95 });
      await run();
      expect(await texts()).toContain(reworded);
    }
  );

  it("takes a forgotten source out without undoing a correction made while the dream ran", async () => {
    const { add, run, correct, texts, data, writer, ynm } = make();
    const a = await add("a", { importance: 0.95 });
    writer.draft = (s) => [{ text: "Fact of a.", kind: "fact", sources: [s.memories[0]?.id] }];
    await run();
    await add("b");
    writer.draft = (s) => [
      ...s.items.map((i) => ({ keep: i.id })),
      { text: RULE, kind: "fact", sources: [s.memories[0]?.id] },
    ];
    await run();
    await ynm.forget({ memoryId: a.memoryId });
    await add("c");
    writer.during = () => correct("rewrite", REWRITTEN);
    await run();
    expect(await texts()).toEqual([REWRITTEN]);
    expect((await data()).corrections).toHaveLength(1);
  });

  it("corrects both briefs of a namespace, with no personal words in the shared one", async () => {
    const writer = new FakeWriter((s) => [
      ...s.items.map((i) => ({ keep: i.id })),
      {
        text: s.memories.map((m) => m.content).join(" "),
        kind: "rule",
        sources: s.memories.map((m) => m.id),
      },
    ]);
    const { ynm, run, add, list, correct } = make(writer);
    await add("ours one");
    await add("ours two");
    for (const content of ["private one", "private two"])
      await ynm.remember({ type: "episodic", namespace: "team", content });
    await run();
    const texts = async () =>
      Object.fromEntries((await list()).map((b) => [b.level, b.items.map((i) => i.text)]));
    expect(await texts()).toEqual({
      distributed: ["ours one ours two"],
      personal: ["private one private two"],
    });
    await correct("rewrite", "private reworded", "private one private two");
    await correct("rewrite", "ours reworded", "ours one ours two");
    await correct("remove", undefined, "private reworded");
    await add("ours three");
    await add("ours four");
    await run();
    expect(await texts()).toEqual({
      distributed: ["ours reworded", "ours three ours four"],
      personal: [],
    });
    const shared = (await ynm.list({ namespace: "team", includeTombstoned: true })).filter(
      (m) => m.level === "distributed"
    );
    expect(JSON.stringify(shared.map((m) => m.current))).not.toContain("private");
  });

  it("refuses a correction with no item, no reason or no text, and a secret in shared text", async () => {
    const { ynm, seeded, list } = make();
    await seeded();
    const item = (await list())[0]?.items[0]?.id;
    const call = (input: Record<string, unknown>) =>
      briefCorrect(ynm, { namespace: "team", ...input });
    await expect(call({ action: "remove", reason: "r" })).rejects.toThrow("needs an item id");
    await expect(call({ action: "remove", item })).rejects.toThrow("needs a reason");
    await expect(call({ action: "rewrite", item, reason: "r" })).rejects.toThrow("new text");
    await expect(call({ action: "remove", item: "none", reason: "r" })).rejects.toThrow("no item");
    await expect(
      call({ action: "rewrite", item, reason: "r", text: "key AKIAIOSFODNN7EXAMPLE" })
    ).rejects.toThrow();
    expect((await call({ action: "list", namespace: "empty" })).briefs).toEqual([]);
  });

  it("does not hide what was written with an end date since the last dream", async () => {
    const { ynm, seeded, correct, add } = make();
    await seeded();
    await add("Freeze until Friday.", { validTo: "2027-01-01T00:00:00.000Z" });
    await correct("remove");
    const block = await ynm.context({ namespace: ["team"], size: "large" });
    expect(block.markdown).toContain("Freeze until Friday.");
    expect(block.markdown).not.toContain(RULE);
  });
});

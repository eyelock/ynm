import { DreamConfigSchema, isShareCandidate } from "@ynm/model";
import { HeuristicJudge, type Judge, type WriteRequest, type Writer } from "@ynm/models";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "../config.js";
import { IndexManager } from "../indexing.js";
import { Ynm } from "../ynm.js";
import { dream } from "./engine.js";
import { wordingProblem } from "./share.js";

interface State {
  minPlaces: number;
  groups: Array<{
    group: string;
    memories: Array<{ id: string; place: string; content: string }>;
  }>;
}

const IDEA = "Check the whole suite before shipping a release.";

/** A writer that says every memory mentioning the gate states one idea, and records its input. */
class FakeWriter implements Writer {
  readonly name = "fake";
  readonly asked: State[] = [];
  hosted = false;
  fail = false;
  text = IDEA;
  async write<T>(req: WriteRequest<T>) {
    if (req.schemaName !== "share") throw new Error(`unexpected write ${req.schemaName}`);
    if (this.fail) throw new Error("writer down");
    const state = req.state as unknown as State;
    this.asked.push(state);
    const ideas = state.groups.flatMap((g) => {
      const members = g.memories.filter((m) => m.content.includes("gate")).map((m) => m.id);
      return members.length ? [{ group: g.group, members, text: this.text }] : [];
    });
    return { value: req.schema.parse({ ideas }), model: "fake" };
  }
}

function make(writer: Writer = new FakeWriter(), share: object = { enabled: true }) {
  let t = 0;
  const now = () => new Date(Date.parse("2026-09-29T00:00:00.000Z") + ++t * 1000);
  const settings = DreamConfigSchema.parse({ judgeOnWrite: false, share });
  const judge: Judge = new HeuristicJudge();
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
    dream: settings,
    now,
  });
  const run = (input: Record<string, unknown> = { passes: ["share"] }) =>
    dream(ynm, input, { judge, writer, config: settings, now });
  const add = (namespace: string, content: string, more: Record<string, unknown> = {}) =>
    ynm.remember({ type: "semantic", level: "personal", namespace, content, ...more });
  const addGate = async (namespaces: string[]) => {
    const ids: string[] = [];
    for (const ns of namespaces)
      ids.push((await add(ns, `In ${ns} the release broke because the gate was skipped`)).memoryId);
    return ids;
  };
  const candidates = async () => (await ynm.reviewQueue()).filter(isShareCandidate);
  return { ynm, run, add, addGate, candidates };
}

const THREE = ["project/alpha", "project/bravo", "project/carol"];

describe("share pass", () => {
  it("is off by default", async () => {
    const writer = new FakeWriter();
    const { run, addGate, candidates } = make(writer, {});
    await addGate(THREE);
    const report = await run();
    expect(report.passes.share).toBeUndefined();
    expect(writer.asked).toEqual([]);
    expect(await candidates()).toEqual([]);
  });

  it("proposes an idea held in three namespaces, not in two", async () => {
    const writer = new FakeWriter();
    const { run, addGate, candidates } = make(writer);
    await addGate(THREE.slice(0, 2));
    await run();
    expect(await candidates()).toEqual([]);
    expect(writer.asked).toEqual([]);

    await addGate(THREE.slice(2));
    const report = await run();
    const [c, ...rest] = await candidates();
    expect(rest).toEqual([]);
    expect(report.passes.share?.changed).toEqual([c?.memoryId]);
    expect(c).toMatchObject({ level: "personal", namespace: "user/u", needsReview: true });
    expect(c?.current.content).toBe(IDEA);
    expect(c?.current.data).toEqual({ namespaces: 3 });
  });

  it("takes the threshold from config", async () => {
    const { run, addGate, candidates } = make(new FakeWriter(), {
      enabled: true,
      minNamespaces: 4,
    });
    await addGate(THREE);
    await run();
    expect(await candidates()).toEqual([]);
    await addGate(["project/delta"]);
    await run();
    expect((await candidates())[0]?.current.data).toEqual({ namespaces: 4 });
  });

  it("does not count namespaces across stores", async () => {
    const { run, add, addGate, candidates } = make();
    await addGate(THREE.slice(0, 2));
    await add("project/carol", "the release broke because the gate was skipped", {
      level: "distributed",
    });
    await run();
    expect(await candidates()).toEqual([]);
  });

  it("shows the writer no namespace and the reviewer no source", async () => {
    const writer = new FakeWriter();
    const { ynm, run, add, candidates } = make(writer);
    const ids: string[] = [];
    for (const ns of THREE)
      ids.push((await add(ns, "the release broke because the gate was skipped")).memoryId);
    await run();
    expect(JSON.stringify(writer.asked)).not.toMatch(/alpha|bravo|carol/);

    const shown = JSON.stringify(await candidates());
    for (const id of ids) expect(shown).not.toContain(id);
    expect(shown).not.toMatch(/alpha|bravo|carol/);
    // Approval still has them, in the stored record.
    const stored = (await ynm.list({ includeTombstoned: false })).find(isShareCandidate);
    expect([...((stored?.current.data?.sources ?? []) as string[])].sort()).toEqual(ids.sort());
  });

  it("leaves a candidate out of search and the context block", async () => {
    const { ynm, run, addGate } = make();
    await addGate(THREE);
    await run();
    const hits = await ynm.recall({ text: "suite shipping release", limit: 50 });
    expect(hits.map((h) => h.content)).not.toContain(IDEA);
    expect((await ynm.context({})).markdown).not.toContain(IDEA);
  });

  it.each([
    ["names a namespace", "The alpha release needs the suite run first."],
    ["quotes a source", "Note that the release broke because the gate was skipped."],
    ["holds a quotation", 'Always heed the "run the suite" rule.'],
    ["holds a secret", "Deploy with AKIAIOSFODNN7EXAMPLE after the suite."],
  ])("leaves out a draft that %s", async (_, text) => {
    const writer = new FakeWriter();
    writer.text = text;
    const { run, addGate, candidates } = make(writer);
    await addGate(THREE);
    const report = await run();
    expect(await candidates()).toEqual([]);
    expect(report.passes.share?.notes.join(" ")).toContain("1 drafts left out");
    expect(report.passes.share?.notes.join(" ")).not.toMatch(/alpha|gate/);
  });

  it("reads each memory once, and proposes an idea again only on new support", async () => {
    const writer = new FakeWriter();
    const { ynm, run, addGate, candidates } = make(writer);
    await addGate(THREE);
    await run();
    await run();
    expect(writer.asked).toHaveLength(1);

    // Waiting for review: a fourth namespace adds no second candidate.
    await addGate(["project/delta"]);
    await run();
    expect(writer.asked).toHaveLength(2);
    expect(await candidates()).toHaveLength(1);

    const [c] = await candidates();
    await ynm.forget({ memoryId: c?.memoryId ?? "", reason: "rejected" });
    await addGate(["project/echo"]);
    await run();
    expect(await candidates()).toHaveLength(1);
  });

  it("drops a waiting candidate when a memory it was drawn from is forgotten", async () => {
    const { ynm, run, addGate, candidates } = make();
    const [first] = await addGate(THREE);
    await run();
    await ynm.forget({ memoryId: first ?? "" });
    await run();
    expect(await candidates()).toEqual([]);
  });

  it("does not bring a rejected idea back when its sources go", async () => {
    const { ynm, run, addGate, candidates } = make();
    const [first, second] = await addGate([...THREE, "project/delta", "project/echo"]);
    await run();
    const [c] = await candidates();
    await ynm.forget({ memoryId: c?.memoryId ?? "", reason: "rejected" });
    await ynm.forget({ memoryId: first ?? "" });
    await ynm.supersede({ memoryId: second ?? "", content: "the gate caught it this time" });
    await run();
    expect(await candidates()).toEqual([]);
  });

  it("proposes again from what is left after it dropped a waiting candidate", async () => {
    const writer = new FakeWriter();
    const { ynm, run, addGate, candidates } = make(writer);
    const [first] = await addGate([...THREE, "project/delta"]);
    await run();
    await ynm.forget({ memoryId: first ?? "" });
    writer.fail = true;
    await run();
    writer.fail = false;
    await run();
    expect((await candidates()).map((c) => c.current.data)).toEqual([{ namespaces: 3 }]);
  });

  it("leaves out a draft that copies a memory the writer did not list", async () => {
    const writer = new FakeWriter();
    writer.text = "Always rerun flaky jobs twice before merging.";
    const { run, add, addGate, candidates } = make(writer);
    await addGate(THREE);
    await add("project/delta", "gate aside, we always rerun flaky jobs twice before merging");
    // The fake lists members by the word "gate"; this one is given to the writer but not listed.
    const write = writer.write.bind(writer);
    writer.write = async (req) => {
      const out = await write(req);
      const { ideas } = out.value as { ideas: Array<{ members: string[] }> };
      const groups = (req.state as unknown as State).groups;
      const unlisted = groups.flatMap((g) => g.memories).filter((m) => m.content.includes("flaky"));
      for (const idea of ideas)
        idea.members = idea.members.filter((id) => !unlisted.some((m) => m.id === id));
      expect(unlisted.length).toBeGreaterThan(0);
      return out;
    };
    await run();
    expect(await candidates()).toEqual([]);
  });

  it("keeps personal memories from a writer on another machine", async () => {
    const writer = new FakeWriter();
    writer.hosted = true;
    const { run, addGate } = make(writer);
    await addGate(THREE);
    await run();
    expect(writer.asked).toEqual([]);
  });

  it("calls no model on a dry run, and reads again after a failed call", async () => {
    const writer = new FakeWriter();
    const { run, addGate, candidates } = make(writer);
    await addGate(THREE);
    const dry = await run({ passes: ["share"], dryRun: true });
    expect(dry.passes.share?.candidates).toBeGreaterThan(0);
    expect(writer.asked).toEqual([]);

    writer.fail = true;
    expect((await run()).passes.share?.fallback).toBe(true);
    writer.fail = false;
    await run();
    expect(await candidates()).toHaveLength(1);
  });

  it("leaves the candidate to the other passes' and the brief's silence", async () => {
    const writer = new FakeWriter();
    const { run, addGate } = make(writer);
    await addGate(THREE);
    await run();
    const report = await run({ passes: ["dedupe", "reflect"] });
    expect(report.fresh).toBe(3);
  });
});

describe("wording check", () => {
  it("passes neutral words", () => {
    expect(wordingProblem(IDEA, ["the gate was skipped"], THREE)).toBeUndefined();
  });
  it.each([
    "At Acme, run the suite first.",
    "The payment gateway needs the suite first.",
    "The payment_gateway needs the suite first.",
  ])("rejects a middle segment or a spaced name: %s", (text) => {
    expect(wordingProblem(text, [], ["org/acme/project/payment-gateway"])).toBe("namespace");
  });
  it("matches a namespace as a whole word only", () => {
    expect(wordingProblem("Alphabetise the list.", [], THREE)).toBeUndefined();
    expect(wordingProblem("Bravo deploys need care.", [], THREE)).toBe("namespace");
  });
});

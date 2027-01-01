import {
  DreamConfigSchema,
  isShareCandidate,
  SHARE_CANDIDATE_SCHEMA,
  withoutShareSources,
} from "@ynm/model";
import { HeuristicJudge, type Judge, type WriteRequest, type Writer } from "@ynm/models";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "../config.js";
import { NOT_SUPPORTED, shareConsent, TOO_FEW_AGREE } from "../consent.js";
import { IndexManager } from "../indexing.js";
import { RedactionError } from "../redaction.js";
import { review } from "../review.js";
import { toolSpec } from "../tools.js";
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

function make(
  writer: Writer = new FakeWriter(),
  share: object = { enabled: true },
  judge: Judge = new HeuristicJudge()
) {
  let t = 0;
  let days = 0;
  const now = () =>
    new Date(Date.parse("2026-09-29T00:00:00.000Z") + days * 86_400_000 + ++t * 1000);
  const later = (n: number) => {
    days += n;
  };
  const settings = DreamConfigSchema.parse({ judgeOnWrite: false, share });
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
  return { ynm, run, add, addGate, candidates, later };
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

/** A judge that records what it is asked and says the sources support the summary, or not. */
class FakeJudge {
  readonly name = "fake-judge";
  readonly calibrated = false;
  readonly hosted = false;
  readonly asked: Array<{ summary: string; sources: string }> = [];
  unsupported = 0;
  limits() {
    return { stateTokens: 60_000, requestTokens: 100_000, maxChoices: 50 };
  }
  async judge(state: unknown) {
    this.asked.push(state as { summary: string; sources: string });
    return {
      answers: {
        unsupported: { type: "noul", noul: this.unsupported },
        wrongDate: { type: "noul", noul: 0 },
      },
      model: "fake",
    } as never;
  }
}

describe("share consent", () => {
  const FOUR = [...THREE, "project/delta"];

  async function asked(namespaces = FOUR, share: object = {}) {
    const judge = new FakeJudge();
    const made = make(new FakeWriter(), { enabled: true, consent: true, ...share }, judge);
    await made.addGate(namespaces);
    await made.run();
    const [c] = await made.candidates();
    const id = c?.memoryId ?? "";
    const answer = (action: "yes" | "no", namespace: string) =>
      shareConsent(made.ynm, { action, namespace, candidate: id });
    const list = async (namespace: string) =>
      (await shareConsent(made.ynm, { action: "list", namespace })).candidates;
    const stored = async () =>
      (await made.ynm.list({ includeTombstoned: true })).find((m) => m.memoryId === id);
    return { ...made, judge, id, answer, list, stored };
  }

  it("leaves a candidate waiting when nothing can check it, and reports a failed check", async () => {
    const writer = new FakeWriter();
    const { ynm, run, addGate, candidates } = make(writer, { enabled: true, consent: true });
    await addGate(FOUR);
    await run();
    const [c] = await candidates();
    await shareConsent(ynm, { action: "no", namespace: "project/alpha", candidate: c?.memoryId });
    // The heuristic judge cannot read support, and this store has a writer that only shares.
    const failed = await run();
    expect(failed.passes.share?.notes.join(" ")).toContain("a source check failed");
    Object.assign(writer, { name: "none" });
    const waiting = await run();
    expect(waiting.passes.share?.notes.join(" ")).toContain("waits for a source check");
    expect(await candidates()).toHaveLength(1);
  });

  it("answers through the tool", async () => {
    const { ynm, id } = await asked();
    const tool = toolSpec("memory_consent");
    const out = await tool?.run(ynm, { action: "yes", namespace: "project/alpha", candidate: id });
    expect(out?.data).toMatchObject({ asked: true, candidates: [{ id, answer: "yes" }] });
  });

  it("is off by default: nothing is asked and review counts no answers", async () => {
    const { ynm, run, addGate, candidates } = make();
    await addGate(THREE);
    await run();
    const [c] = await candidates();
    expect(c).not.toHaveProperty("answers");
    const listed = await shareConsent(ynm, { action: "list", namespace: "project/alpha" });
    expect(listed).toEqual({ namespace: "project/alpha", asked: false, candidates: [] });
    await expect(
      shareConsent(ynm, { action: "yes", namespace: "project/alpha", candidate: c?.memoryId })
    ).rejects.toThrow("consent is off");
  });

  it("shows a namespace the candidates it contributed to, beside its own sources only", async () => {
    const { list, id } = await asked();
    const [c, ...rest] = await list("project/alpha");
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ id, text: IDEA, until: "2026-10-29" });
    expect(c?.sources.map((s) => s.content)).toEqual([
      "In project/alpha the release broke because the gate was skipped",
    ]);
    expect(JSON.stringify(c)).not.toMatch(/bravo|carol|delta/);
    expect(await list("project/other")).toEqual([]);
  });

  it("takes yes or no, only from a namespace that was asked, and no is final", async () => {
    const { ynm, answer, list, id } = await asked();
    await expect(answer("yes", "project/other")).rejects.toThrow("no candidate");
    await expect(shareConsent(ynm, { action: "no", namespace: "project/alpha" })).rejects.toThrow(
      "needs a candidate id"
    );
    await answer("yes", "project/alpha");
    expect((await list("project/alpha"))[0]?.answer).toBe("yes");
    await answer("no", "project/alpha");
    await expect(answer("yes", "project/alpha")).rejects.toThrow("final");
    expect((await list("project/alpha"))[0]).toMatchObject({ id, answer: "no" });
  });

  it("shows the reviewer how many answered what, never which", async () => {
    const { ynm, answer, candidates } = await asked();
    await answer("yes", "project/alpha");
    await answer("no", "project/bravo");
    const [c] = await candidates();
    expect(c?.answers).toEqual({ yes: 1, no: 1, unanswered: 2, open: true });
    const shown = JSON.stringify([
      await ynm.reviewQueue(),
      (await ynm.list({ includeTombstoned: false }))
        .filter(isShareCandidate)
        .map(withoutShareSources),
    ]);
    expect(shown).not.toMatch(/alpha|bravo|carol|delta|consent/);
  });

  it("counts the same answers when the sources sit in another mount than the one listed", async () => {
    const { ynm, run, add } = make(new FakeWriter(), { enabled: true, consent: true });
    for (const namespace of THREE)
      await add(namespace, `In ${namespace} the release broke because the gate was skipped`, {
        level: "distributed",
      });
    await run();
    const [c] = (await ynm.reviewQueue()).filter(isShareCandidate);
    await shareConsent(ynm, { action: "yes", namespace: "project/alpha", candidate: c?.memoryId });

    const answers = { yes: 1, no: 0, unanswered: 2, open: true };
    expect((await ynm.reviewQueue()).map((m) => m.answers)).toEqual([answers]);
    expect((await ynm.reviewQueue("personal")).map((m) => m.answers)).toEqual([answers]);
    expect(await ynm.reviewQueue("project")).toEqual([]);
  });

  it("keeps a candidate the remaining namespaces still support, checked without the no", async () => {
    const { answer, candidates, judge, run } = await asked();
    await answer("no", "project/alpha");
    expect(await candidates()).toHaveLength(1);
    expect(judge.asked).toHaveLength(1);
    expect(judge.asked[0]?.summary).toBe(IDEA);
    expect(judge.asked[0]?.sources).toContain("project/bravo");
    expect(judge.asked[0]?.sources).not.toContain("project/alpha");
    // Checked once for each withdrawal.
    await run();
    expect(judge.asked).toHaveLength(1);
  });

  it("drops a candidate the remaining memories do not support, and does not propose it again", async () => {
    const { answer, candidates, judge, stored, run } = await asked();
    judge.unsupported = 1;
    await answer("no", "project/alpha");
    expect(await candidates()).toEqual([]);
    expect((await stored())?.tombstoneReason).toBe(NOT_SUPPORTED);
    await run();
    expect(await candidates()).toEqual([]);
  });

  it("drops a candidate when too few namespaces remain", async () => {
    const { answer, candidates, judge, stored } = await asked(THREE);
    await answer("no", "project/alpha");
    expect(await candidates()).toEqual([]);
    expect((await stored())?.tombstoneReason).toBe(TOO_FEW_AGREE);
    expect(judge.asked).toEqual([]);
  });

  it("counts no answer as withdrawn after 30 days, never as a yes", async () => {
    const { answer, candidates, later, run, stored, list } = await asked();
    for (const ns of THREE) await answer("yes", ns);
    later(29);
    await run();
    expect((await candidates())[0]?.answers).toEqual({ yes: 3, no: 0, unanswered: 1, open: true });
    later(2);
    expect((await candidates())[0]?.answers).toEqual({ yes: 3, no: 0, unanswered: 1, open: false });
    expect(await list("project/delta")).toEqual([]);
    await expect(answer("yes", "project/delta")).rejects.toThrow("no candidate");
    await run();
    // Three remain and support it: it stands, with the silent one withdrawn.
    expect(await candidates()).toHaveLength(1);
    expect((await stored())?.consentChecked).toBe(1);
  });

  it("drops a candidate nobody answered, after the configured time", async () => {
    const { candidates, later, run, stored } = await asked(FOUR, { consentDays: 2 });
    later(3);
    await run();
    expect(await candidates()).toEqual([]);
    expect((await stored())?.tombstoneReason).toBe(TOO_FEW_AGREE);
  });

  it("starts the time to answer for a candidate that was waiting before consent was on", async () => {
    const { ynm, run, addGate, candidates } = make();
    await addGate(THREE);
    await run();
    const settings = ynm.dreamSettings;
    if (!settings) throw new Error("no settings");
    expect(
      (await ynm.list({ includeTombstoned: false })).find(isShareCandidate)?.consentAsked
    ).toBe(undefined);
    settings.share.consent = true;
    await dream(
      ynm,
      { passes: ["share"] },
      {
        judge: new HeuristicJudge(),
        writer: new FakeWriter(),
        config: settings,
        now: () => ynm.clock(),
      }
    );
    expect(
      (await ynm.list({ includeTombstoned: false })).find(isShareCandidate)?.consentAsked
    ).toBeDefined();
    expect(await candidates()).toHaveLength(1);
  });
});

describe("approve and reject", () => {
  const FOUR = [...THREE, "project/delta"];

  async function proposedIn(namespaces = THREE, share: object = {}) {
    const made = make(new FakeWriter(), { enabled: true, ...share }, new FakeJudge());
    const sources = await made.addGate(namespaces);
    await made.run();
    const [c] = await made.candidates();
    const id = c?.memoryId ?? "";
    const all = () => made.ynm.list({ includeTombstoned: true });
    const byId = async (memoryId: string) => (await all()).find((m) => m.memoryId === memoryId);
    const sharedOnes = async () =>
      (await all()).filter((m) => m.level === "distributed" && !m.tombstoned);
    const decide = (input: Record<string, unknown>) => review(made.ynm, { memoryId: id, ...input });
    return { ...made, id, sources, byId, sharedOnes, decide };
  }

  it("shares nothing before approval", async () => {
    const { sharedOnes, byId, sources } = await proposedIn();
    expect(await sharedOnes()).toEqual([]);
    expect((await byId(sources[0] ?? ""))?.coveredBy).toBeUndefined();
  });

  it("writes one shared memory with no way back, and covers the sources", async () => {
    const { ynm, sources, decide, sharedOnes, byId, candidates, id } = await proposedIn();
    const before = (await byId(sources[0] ?? ""))?.updatedAt;
    const result = await decide({ action: "approve" });
    const [shared, ...rest] = await sharedOnes();
    expect(rest).toEqual([]);
    expect(result).toMatchObject({ memoryId: shared?.memoryId, namespace: "common", covered: 3 });
    expect(shared).toMatchObject({ namespace: "common", links: [] });
    expect(shared?.current.content).toBe(IDEA);
    const records = JSON.stringify(await ynm.records({ level: "distributed" } as never));
    for (const hidden of [...sources, id]) expect(records).not.toContain(hidden);
    for (const source of sources)
      expect(await byId(source)).toMatchObject({
        coveredBy: shared?.memoryId,
        tombstoned: false,
      });
    expect((await byId(sources[0] ?? ""))?.updatedAt).toBe(before);
    // The sources sit in namespaces of their own, so a recall has to ask for everything.
    const hits = await ynm.recall({ text: "gate was skipped", everywhere: true });
    expect(hits.map((h) => h.memoryId)).toEqual(expect.arrayContaining(sources));
    expect(await candidates()).toEqual([]);
    await expect(decide({ action: "approve" })).rejects.toThrow("no longer waits");
  });

  it("runs the secret check again, and changes nothing when it fails", async () => {
    const { ynm, decide, sharedOnes, candidates, byId, sources, id } = await proposedIn();
    await ynm.supersede({
      memoryId: id,
      content: `Use the key AKIA${"ABCDEFGH".repeat(2)}`,
      data: { namespaces: 3, sources },
      dataSchema: SHARE_CANDIDATE_SCHEMA,
    });
    await expect(decide({ action: "approve" })).rejects.toThrow(RedactionError);
    expect(await sharedOnes()).toEqual([]);
    expect(await candidates()).toHaveLength(1);
    expect((await byId(sources[0] ?? ""))?.coveredBy).toBeUndefined();
  });

  it("covers no new version of a source", async () => {
    const { ynm, sources, decide, byId } = await proposedIn();
    await decide({ action: "approve" });
    await ynm.supersede({ memoryId: sources[0] ?? "", content: "Something else entirely" });
    expect((await byId(sources[0] ?? ""))?.coveredBy).toBeUndefined();
  });

  it("covers no source changed since it was proposed", async () => {
    const { ynm, sources, decide, byId } = await proposedIn();
    await ynm.supersede({ memoryId: sources[0] ?? "", content: "Something else entirely" });
    expect(await decide({ action: "approve" })).toMatchObject({ covered: 2 });
    expect((await byId(sources[0] ?? ""))?.coveredBy).toBeUndefined();
    expect((await byId(sources[1] ?? ""))?.coveredBy).toBeDefined();
  });

  it("covers a source that was only annotated since", async () => {
    const { ynm, sources, decide } = await proposedIn();
    await ynm.annotate({ memoryId: sources[0] ?? "", tags: ["later"] });
    expect(await decide({ action: "approve" })).toMatchObject({ covered: 3 });
  });

  it.each([
    ["before", true],
    ["after", false],
  ])("proposes sources changed %s the approval again", async (_, before) => {
    const { ynm, sources, decide, run, candidates } = await proposedIn();
    const change = async () => {
      for (const [i, memoryId] of sources.entries())
        await ynm.supersede({
          memoryId,
          content: `In ${THREE[i]} the release broke because the gate was skipped again`,
        });
    };
    if (before) {
      await change();
      // The pass reads the new versions while the candidate still waits.
      await run();
      expect(await decide({ action: "approve" })).toMatchObject({ covered: 0 });
    } else {
      await decide({ action: "approve" });
      await change();
    }
    await run();
    expect(await candidates()).toHaveLength(1);
  });

  it("refuses when a source is gone", async () => {
    const { ynm, sources, decide, sharedOnes } = await proposedIn();
    await ynm.forget({ memoryId: sources[0] ?? "" });
    await expect(decide({ action: "approve" })).rejects.toThrow("is gone");
    expect(await sharedOnes()).toEqual([]);
  });

  it("with consent on, refuses while an answer is outstanding", async () => {
    const { ynm, id, decide, sharedOnes } = await proposedIn(THREE, { consent: true });
    await expect(decide({ action: "approve" })).rejects.toThrow("3 answers are outstanding");
    for (const namespace of THREE.slice(0, 2))
      await shareConsent(ynm, { action: "yes", namespace, candidate: id });
    await expect(decide({ action: "approve" })).rejects.toThrow("1 answers are outstanding");
    expect(await sharedOnes()).toEqual([]);
    await shareConsent(ynm, { action: "yes", namespace: "project/carol", candidate: id });
    expect(await decide({ action: "approve" })).toMatchObject({ covered: 3 });
  });

  it("with consent on, covers only the namespaces that did not withdraw", async () => {
    const { ynm, id, decide, sources, byId } = await proposedIn(FOUR, {
      consent: true,
      consentDays: 2,
    });
    for (const namespace of THREE)
      await shareConsent(ynm, { action: "yes", namespace, candidate: id });
    await shareConsent(ynm, { action: "no", namespace: "project/delta", candidate: id });
    expect(await decide({ action: "approve" })).toMatchObject({ covered: 3 });
    expect((await byId(sources[3] ?? ""))?.coveredBy).toBeUndefined();
  });

  it("with consent on, refuses when too few namespaces remain", async () => {
    const { later, decide, sharedOnes } = await proposedIn(THREE, {
      consent: true,
      consentDays: 2,
    });
    later(3);
    await expect(decide({ action: "approve" })).rejects.toThrow("dropped");
    expect(await sharedOnes()).toEqual([]);
  });

  it("rejects with a reason, and proposes again only when new memories support it", async () => {
    const { decide, byId, id, run, addGate, candidates, sharedOnes } = await proposedIn();
    await expect(decide({ action: "reject" })).rejects.toThrow("needs a reason");
    await decide({ action: "reject", reason: "too vague" });
    expect((await byId(id))?.tombstoneReason).toBe("rejected: too vague");
    await run();
    expect(await candidates()).toEqual([]);
    expect(await sharedOnes()).toEqual([]);
    await addGate(["project/echo", "project/foxtrot", "project/golf"]);
    await run();
    expect(await candidates()).toHaveLength(1);
  });

  it("is not cleared like a flag, and only a candidate is approved", async () => {
    const { decide, sources, ynm } = await proposedIn();
    await expect(decide({ action: "clear" })).rejects.toThrow("approve or reject");
    await expect(review(ynm, { action: "approve", memoryId: sources[0] })).rejects.toThrow(
      "not a proposed shared memory"
    );
  });

  it("decides through the tool", async () => {
    const { ynm, id } = await proposedIn();
    const out = await toolSpec("memory_review")?.run(ynm, { action: "approve", memoryId: id });
    expect(out?.data).toMatchObject({ candidate: id, covered: 3 });
  });
});

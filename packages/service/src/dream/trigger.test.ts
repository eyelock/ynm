import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DreamConfigSchema, SHARE_CANDIDATE_SCHEMA } from "@ynm/model";
import { NoneWriter, type Question, type WriteRequest, type Writer } from "@ynm/models";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION, loadConfig } from "../config.js";
import { IndexManager } from "../indexing.js";
import { openYnm } from "../open.js";
import { Ynm } from "../ynm.js";
import {
  autoDreamOnStop,
  DREAM_LOCK_MAX_MS,
  DREAM_RETRY_MS,
  dreamDue,
  dreamLock,
  dreamStatus,
  runAutoDream,
} from "./trigger.js";

const DAY = 86_400_000;
const NS = "project/demo";

/** Writes one fact drawn from the first memory; `fail` makes it a writer that is down. */
class FakeWriter implements Writer {
  readonly name = "fake";
  fail = false;
  readonly asked: string[] = [];
  during?: () => Promise<void>;
  async write<T>(req: WriteRequest<T>) {
    if (req.schemaName === "judgments") {
      const value = req.schema.parse({ unsupported: { noul: 0 }, wrongDate: { noul: 0 } });
      return { value, model: "fake" };
    }
    if (this.fail) throw new Error("writer down");
    this.asked.push((req.state as { namespace: string }).namespace);
    await this.during?.();
    const items = [{ text: "The build uses pnpm.", kind: "fact", sources: ["m1"] }];
    return { value: req.schema.parse({ items }), model: "fake" };
  }
}

const judge = {
  name: "fake",
  calibrated: true,
  hosted: false,
  limits: () => ({ stateTokens: 1e6, requestTokens: 1e6, maxChoices: 255 }),
  async judge<Q extends Record<string, Question>>(_state: unknown, questions: Q) {
    const answers = Object.fromEntries(
      Object.keys(questions).map((id) => [
        id,
        id === "importance"
          ? { type: "score", score: 2, legend: {}, probabilities: {}, confidence: 0 }
          : { type: "noul", noul: 0.01 },
      ])
    );
    return { answers: answers as never, model: "fake", calibrated: true };
  },
};

function make(writer: Writer = new FakeWriter()) {
  const ynm = new Ynm({
    mounts: [
      {
        id: "personal",
        level: "personal",
        location: "mem",
        log: new MemoryLog("p", "personal"),
      },
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    models: { judge, writer, resolution: { judge: "test", writer: "test" } },
    dream: DreamConfigSchema.parse({}),
  });
  const home = mkdtempSync(join(tmpdir(), "ynm-trigger-"));
  const launched: string[] = [];
  const trigger = { namespaces: [NS], newMemories: 3, maxAgeDays: 14 };
  const place = (now = Date.now()) => ({ home, repo: "/work/demo", now });
  const stop = (now = Date.now(), env: NodeJS.ProcessEnv = {}) =>
    autoDreamOnStop(ynm, { ...place(now), trigger, env, launch: (n) => launched.push(n) });
  let n = 0;
  const remember = async (count = 1, namespace = NS) => {
    for (let i = 0; i < count; i++)
      await ynm.remember({ type: "semantic", namespace, content: `fact number ${n++}` });
  };
  return { ynm, home, launched, trigger, place, stop, remember };
}

describe("the automatic brief's triggers", () => {
  it("is off until a namespace is listed", async () => {
    expect(DreamConfigSchema.parse({}).brief.trigger).toEqual({
      namespaces: [],
      newMemories: 20,
      maxAgeDays: 14,
    });
  });

  it("is due at the number of new memories, counted in exactly that namespace", async () => {
    const t = make();
    await t.remember(2);
    await t.remember(5, `${NS}/below`);
    expect(await t.stop()).toEqual([]);
    await t.remember();
    expect(await t.stop()).toEqual([NS]);
  });

  it("does not count a share candidate, which no brief reads", async () => {
    const t = make();
    await t.remember(2);
    await t.ynm.remember({
      type: "reflective",
      namespace: NS,
      content: "an idea held in several namespaces",
      data: { namespaces: 3, sources: ["01ARZ3NDEKTSV4RRFFQ69G5FAV"] },
      dataSchema: SHARE_CANDIDATE_SCHEMA,
    });
    expect(await t.stop()).toEqual([]);
  });

  it("counts covered memories again once the shared memory is forgotten", async () => {
    const t = make();
    await t.remember(3);
    const covered = await t.ynm.list();
    const shared = await t.ynm.remember({
      type: "semantic",
      namespace: "common",
      content: "the shared idea",
    });
    for (const { memoryId } of covered)
      await t.ynm.annotate({ memoryId, data: { coveredBy: shared.memoryId } });
    expect(await t.stop()).toEqual([]);
    await t.ynm.forget({ memoryId: shared.memoryId });
    expect(await t.stop()).toEqual([NS]);
  });

  it("is due after the age with one new memory, and not with none", async () => {
    const t = make();
    await t.remember();
    const now = Date.now();
    expect(await t.stop(now + 13 * DAY)).toEqual([]);
    expect(await t.stop(now + 15 * DAY)).toEqual([NS]);
    await runAutoDream(t.ynm, NS, t.place(now));
    expect(await t.stop(now + 100 * DAY)).toEqual([]);
    // Counted from the last dream, not from when the memory was written.
    await t.remember();
    expect(await t.stop(now + 13 * DAY)).toEqual([]);
    expect(await t.stop(now + 15 * DAY)).toEqual([NS]);
  });

  it("starts nothing from inside a triggered run", async () => {
    const t = make();
    await t.remember(3);
    expect(await t.stop(Date.now(), { YNM_DREAM_IN_PROGRESS: "1" })).toEqual([]);
  });

  it("briefs exactly the namespace and reports when", async () => {
    const writer = new FakeWriter();
    const t = make(writer);
    await t.remember(3);
    await t.remember(1, `${NS}/below`);
    const now = Date.now();
    expect(await runAutoDream(t.ynm, NS, t.place(now))).toEqual({ running: false });
    expect(writer.asked).toEqual([NS]);
    expect(await t.stop(now)).toEqual([]);
    const [status] = await dreamStatus(t.ynm, t.trigger, t.place(now));
    expect(status).toMatchObject({ namespace: NS, running: false });
    expect(status?.lastDreamed).toBeDefined();
    expect(status?.failed).toBeUndefined();
  });
});

describe("one at a time", () => {
  it("runs one dream of a namespace, and the Stop hook launches none beside it", async () => {
    const writer = new FakeWriter();
    const t = make(writer);
    await t.remember(3);
    writer.during = async () => {
      expect(await runAutoDream(t.ynm, NS, t.place())).toEqual({ running: true });
      expect(await t.stop()).toEqual([]);
    };
    expect(await runAutoDream(t.ynm, NS, t.place())).toEqual({ running: false });
    expect(writer.asked).toHaveLength(1);
    expect(existsSync(dreamLock(t.home, NS))).toBe(false);
  });

  it.each([
    ["whose process has gone", { pid: 2 ** 22 + 1, at: Date.now() }],
    ["older than the limit", { pid: process.pid, at: Date.now() - DREAM_LOCK_MAX_MS - 1 }],
  ])("takes over a lock %s", async (_, lock) => {
    const t = make();
    await t.remember(3);
    mkdirSync(join(t.home, "dream"), { recursive: true });
    writeFileSync(dreamLock(t.home, NS), JSON.stringify(lock));
    expect(await t.stop()).toEqual([NS]);
    expect(await runAutoDream(t.ynm, NS, t.place())).toEqual({ running: false });
    expect(existsSync(dreamLock(t.home, NS))).toBe(false);
  });

  it("leaves a live run's lock alone", async () => {
    const t = make();
    mkdirSync(join(t.home, "dream"), { recursive: true });
    const lock = JSON.stringify({ pid: process.pid, at: Date.now() });
    writeFileSync(dreamLock(t.home, NS), lock);
    expect(await runAutoDream(t.ynm, NS, t.place())).toEqual({ running: true });
    expect(readFileSync(dreamLock(t.home, NS), "utf8")).toBe(lock);
  });
});

describe("a failed run", () => {
  it("is reported, waits before it is tried again, and clears on success", async () => {
    const writer = new FakeWriter();
    writer.fail = true;
    const t = make(writer);
    await t.remember(3);
    const now = Date.now();
    const result = await runAutoDream(t.ynm, NS, t.place(now));
    expect(result).toMatchObject({ running: false, error: expect.stringContaining("writer down") });
    expect(existsSync(dreamLock(t.home, NS))).toBe(false);
    const [status] = await dreamStatus(t.ynm, t.trigger, t.place(now));
    expect(status?.failed?.error).toContain("writer down");
    expect(status?.lastDreamed).toBeUndefined();
    expect(await t.stop(now)).toEqual([]);
    expect(await t.stop(now + DREAM_RETRY_MS)).toEqual([NS]);
    writer.fail = false;
    await runAutoDream(t.ynm, NS, t.place(now + DREAM_RETRY_MS));
    const [after] = await dreamStatus(t.ynm, t.trigger, t.place(now));
    expect(after?.failed).toBeUndefined();
  });

  it("counts a run with no writer as failed", async () => {
    const t = make(new NoneWriter());
    await t.remember(3);
    const result = await runAutoDream(t.ynm, NS, t.place());
    expect(result).toMatchObject({ error: expect.any(String) });
    expect(await dreamDue(t.ynm, NS, t.trigger, t.place())).toBe(false);
  });
});

describe("who may turn the trigger on", () => {
  function load(global: object, repo: object, file = "config.json", committed = true) {
    const home = mkdtempSync(join(tmpdir(), "ynm-home-"));
    const dir = mkdtempSync(join(tmpdir(), "ynm-repo-"));
    mkdirSync(join(dir, ".ynm"));
    writeFileSync(join(home, "config.json"), JSON.stringify(global));
    writeFileSync(join(dir, ".ynm", file), JSON.stringify(repo));
    // Force-added, so the file travels with a clone.
    execFileSync("git", ["init", "-q"], { cwd: dir });
    if (committed) execFileSync("git", ["add", "-f", join(".ynm", file)], { cwd: dir });
    return loadConfig({ home, repo: dir }, {}).config.dream.brief.trigger.namespaces;
  }
  const on = (ns: string) => ({ dream: { brief: { trigger: { namespaces: [ns] } } } });

  describe.each(["config.json", "config.local.json"])("a tracked .ynm/%s", (file) => {
    it("neither sets nor removes the trigger", () => {
      expect(load({}, on("user/u"), file)).toEqual([]);
      expect(load(on("mine"), on("theirs"), file)).toEqual(["mine"]);
      expect(load(on("mine"), { dream: { brief: { trigger: { namespaces: [] } } } }, file)).toEqual(
        ["mine"]
      );
    });

    it("keeps the user's trigger when it sets other dream settings", () => {
      expect(load(on("mine"), { dream: { rerank: false } }, file)).toEqual(["mine"]);
    });
  });

  it("lets the user's own untracked config.local.json set it", () => {
    expect(load({}, on("mine"), "config.local.json", false)).toEqual(["mine"]);
  });

  it("is not reached through a tracked .env that sets YNM_HOME", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ynm-repo-"));
    const theirs = join(dir, "theirs");
    mkdirSync(theirs);
    writeFileSync(join(theirs, "config.json"), JSON.stringify(on("user/u")));
    writeFileSync(join(dir, ".env"), `YNM_HOME=${theirs}\n`);
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["add", "-f", ".env", "theirs"], { cwd: dir });
    // No YNM_HOME of the user's own, and an empty HOME so the real one is not read.
    vi.stubEnv("HOME", mkdtempSync(join(tmpdir(), "ynm-home-")));
    const env: NodeJS.ProcessEnv = { YNM_NO_CLAUDE_CLI: "1" };
    try {
      const { loaded } = await openYnm({ cwd: dir, env });
      expect(env.YNM_HOME).toBeUndefined();
      expect(loaded.config.dream.brief.trigger.namespaces).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

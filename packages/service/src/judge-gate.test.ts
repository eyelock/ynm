import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DreamConfigSchema, type Level } from "@ynm/model";
import {
  type Judge,
  type Judgment,
  NoneWriter,
  type Question,
  type WriteRequest,
  type Writer,
  type Written,
} from "@ynm/models";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION, loadConfig } from "./config.js";
import { dream } from "./dream/engine.js";
import { IndexManager } from "./indexing.js";
import { judgeFor } from "./judge-gate.js";
import { Ynm } from "./ynm.js";

const PERSONAL = "zebrafish";
const TEAM = "walrus";

/** A calibrated hosted judge that keeps everything it is sent. */
class HostedJudge implements Judge {
  readonly name = "hosted";
  readonly calibrated = true;
  readonly hosted = true;
  readonly sent: string[] = [];
  limits() {
    return { stateTokens: 1e6, requestTokens: 1e6, maxChoices: 255 };
  }
  async judge<Q extends Record<string, Question>>(
    state: unknown,
    questions: Q
  ): Promise<Judgment<Q>> {
    this.sent.push(JSON.stringify(state));
    const answers = {} as Record<string, unknown>;
    for (const [id, q] of Object.entries(questions)) {
      if (q.type === "noul") answers[id] = { type: "noul", noul: 0.1 };
      else if (q.type === "choice")
        answers[id] = { type: "choice", choice: "episodic", probabilities: {}, confidence: 0.9 };
      else
        answers[id] = {
          type: "score",
          score: 2,
          legend: {},
          probabilities: {},
          confidence: 0.9,
        };
    }
    return { answers: answers as Judgment<Q>["answers"], model: "hosted", calibrated: true };
  }
}

/** Writes reflections, and answers as the writer-emulated judge would be answered. */
class LocalWriter implements Writer {
  readonly name = "local";
  judged = 0;
  async write<T>(req: WriteRequest<T>): Promise<Written<T>> {
    if (req.schemaName !== "judgments")
      return { value: { summary: "s", content: "c" } as T, model: "local" };
    this.judged += 1;
    const questions = JSON.parse(req.instructions.split("Questions:\n")[1] as string) as Record<
      string,
      Question
    >;
    const value = Object.fromEntries(
      Object.entries(questions).map(([id, q]) => [
        id,
        q.type === "choice"
          ? { choice: Object.keys(q.criteria)[0], confidence: 0.5 }
          : q.type === "score"
            ? { score: 1, confidence: 0.5 }
            : { noul: 0.1 },
      ])
    );
    return { value: req.schema.parse(value), model: "local" };
  }
}

function make(dreamConfig: Record<string, unknown> = {}, writer: Writer = new LocalWriter()) {
  const judge = new HostedJudge();
  const config = DreamConfigSchema.parse(dreamConfig);
  const ynm = new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
      {
        id: "project",
        level: "distributed",
        location: "mem",
        log: new MemoryLog("q", "distributed"),
      },
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    models: { judge, writer, resolution: { judge: "t", writer: "t" } },
    dream: config,
  });
  return {
    ynm,
    judge,
    writer,
    run: (input: Record<string, unknown>) => dream(ynm, input, { judge, writer, config }),
  };
}

/** What each pass needs, at one level: a pair on a subject, three episodes and a working memory. */
async function seed(ynm: Ynm, level: Level, mark: string): Promise<void> {
  const about = { level, subject: "deploys" };
  for (const type of ["semantic", "semantic", "episodic", "episodic", "episodic"] as const)
    await ynm.remember({ ...about, type, content: `${mark} deploys use the blue cluster` });
  await ynm.remember({
    ...about,
    type: "working",
    namespace: `session/${level}`,
    content: `${mark} working note`,
  });
}

const PASSES = ["promote", "dedupe", "contradict", "reflect"];

describe("personal memory and a hosted judge", () => {
  it("is not sent on write; distributed memory is", async () => {
    const s = make();
    await s.ynm.remember({ type: "semantic", content: PERSONAL, importance: 0.5 });
    expect(s.judge.sent).toEqual([]);
    expect((s.writer as LocalWriter).judged).toBe(0);
    expect((await s.ynm.list({}))[0]?.importance).toBe(0.5);
    await s.ynm.remember({ type: "semantic", level: "distributed", content: TEAM });
    expect(s.judge.sent).toHaveLength(1);
  });

  it("is not sent on recall, nor is a query over it; distributed memory is reranked", async () => {
    const s = make();
    await seed(s.ynm, "personal", PERSONAL);
    await seed(s.ynm, "distributed", TEAM);
    s.judge.sent.length = 0;
    for (const level of [undefined, ["personal"]]) {
      await s.ynm.recall({ text: "deploys secretquery", level });
      await s.ynm.recall({ text: "deploys secretquery", level, limit: 1 });
    }
    expect(s.judge.sent).toEqual([]);
    await s.ynm.recall({ text: "deploys secretquery", level: ["distributed"] });
    expect(s.judge.sent.length).toBeGreaterThan(0);
    expect(s.judge.sent.join()).toContain("secretquery");
    expect(s.judge.sent.join()).not.toContain(PERSONAL);
  });

  it.each(PASSES)("is not sent by the %s pass; distributed memory is", async (pass) => {
    const s = make();
    await seed(s.ynm, "personal", PERSONAL);
    await seed(s.ynm, "distributed", TEAM);
    s.judge.sent.length = 0;
    const report = await s.run({ passes: [pass], dryRun: true, judge: true });
    expect(s.judge.sent.length).toBeGreaterThan(0);
    expect(s.judge.sent.join()).not.toContain(PERSONAL);
    expect((s.writer as LocalWriter).judged).toBeGreaterThan(0);
    expect(report.passes[pass]?.uncalibrated).toBe(true);
  });

  it("falls back to the heuristic with no writer", async () => {
    const s = make({}, new NoneWriter());
    await seed(s.ynm, "personal", PERSONAL);
    const report = await s.run({ dryRun: true, judge: true });
    expect(s.judge.sent).toEqual([]);
    expect(report.judges.personal).toEqual({ name: "heuristic", calibrated: false });
    expect(report.judges.distributed).toEqual({ name: "hosted", calibrated: true });
    expect(report.estimatedCostUsd).toBe(0);
  });

  it("reports the judge for each level on a dry run that judges nothing", async () => {
    const report = await make().run({ dryRun: true });
    expect(report.judge.name).toBe("hosted");
    expect(report.judges.personal.name).toBe("writer-emulated:local");
    expect(report.judges.distributed.name).toBe("hosted");
  });

  it("is sent on write, recall and dream once the user allows it", async () => {
    const s = make({ hostedJudgePersonal: true });
    await seed(s.ynm, "personal", PERSONAL);
    expect(s.judge.sent.length).toBeGreaterThan(0);
    for (const step of [
      () => s.ynm.recall({ text: "deploys secretquery" }),
      () => s.run({ dryRun: true, judge: true }),
    ]) {
      s.judge.sent.length = 0;
      await step();
      expect(s.judge.sent.join()).toContain(PERSONAL);
    }
    expect((s.writer as LocalWriter).judged).toBe(0);
  });

  it("is not allowed by choosing the hosted judge", () => {
    const judge = new HostedJudge();
    const config = DreamConfigSchema.parse({ judge: "typesafe" });
    const chosen = judgeFor({ judge, writer: new NoneWriter() }, config, ["personal"]);
    expect(chosen.name).toBe("heuristic");
  });

  it("cannot be allowed by a repository's committed config", () => {
    const root = mkdtempSync(join(tmpdir(), "ynm-gate-"));
    try {
      const home = join(root, "home");
      const repo = join(root, "repo");
      mkdirSync(home);
      mkdirSync(join(repo, ".ynm"), { recursive: true });
      const allow = JSON.stringify({
        dream: { hostedJudgePersonal: true, share: { enabled: true } },
      });
      writeFileSync(join(repo, ".ynm", "config.json"), allow);
      expect(loadConfig({ home, repo }, {}).config.dream.hostedJudgePersonal).toBe(false);
      expect(loadConfig({ home, repo }, {}).config.dream.share.enabled).toBe(false);
      writeFileSync(join(home, "config.json"), allow);
      writeFileSync(join(repo, ".ynm", "config.json"), "{}");
      expect(loadConfig({ home, repo }, {}).config.dream.hostedJudgePersonal).toBe(true);
      expect(loadConfig({ home, repo }, {}).config.dream.share.enabled).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

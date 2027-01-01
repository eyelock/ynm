import { DreamConfigSchema } from "@ynm/model";
import type { Judge, Judgment, Question, WriteRequest, Writer } from "@ynm/models";
import { GitNotesLog, git, MemoryLog } from "@ynm/store";
import { createRepo, rootCommit } from "@ynm/store/testing/git";
import { DEFAULT_REDACTION } from "../config.js";
import { IndexManager } from "../indexing.js";
import { Ynm } from "../ynm.js";
import { unreadForBrief } from "./brief.js";
import { dream } from "./engine.js";

/** One item from everything it is shown. */
const writer: Writer = {
  name: "fake",
  async write<T>(req: WriteRequest<T>) {
    if (req.schemaName === "judgments") {
      const value = req.schema.parse({ unsupported: { noul: 0 }, wrongDate: { noul: 0 } });
      return { value, model: "fake" };
    }
    const { memories } = req.state as { memories: Array<{ id: string; content: string }> };
    const text = memories.map((m) => m.content).join(" ");
    const items = [{ text, kind: "rule", sources: memories.map((m) => m.id) }];
    return { value: req.schema.parse({ items }), model: "fake" };
  },
};

/** A hosted judge that records everything sent to it. */
const sent: string[] = [];
const judge: Judge = {
  name: "hosted",
  calibrated: true,
  hosted: true,
  limits: () => ({ stateTokens: 1e6, requestTokens: 1e6, maxChoices: 255 }),
  async judge<Q extends Record<string, Question>>(state: unknown, questions: Q) {
    sent.push(JSON.stringify(state));
    const answers = Object.fromEntries(
      Object.keys(questions).map((id) => [id, { type: "noul", noul: 0.01 }])
    ) as Judgment<Q>["answers"];
    return { answers, model: "hosted", calibrated: true };
  },
};

describe("the briefs of a shared namespace", () => {
  it("sends no personal text to the synced ref or a hosted judge", async () => {
    const repo = await createRepo();
    const config = DreamConfigSchema.parse({ judgeOnWrite: false, hostedJudgePersonal: true });
    const ynm = new Ynm({
      mounts: [
        { id: "personal", level: "personal", location: "p", log: new MemoryLog("p", "personal") },
        {
          id: "project",
          level: "distributed",
          location: repo,
          log: new GitNotesLog("project", "distributed", {
            repo,
            anchor: await rootCommit(repo),
          }),
        },
      ],
      actor: "t",
      userId: "u",
      redaction: DEFAULT_REDACTION,
      index: new IndexManager("memory", { fileFor: () => ":memory:" }),
      models: { judge, writer, resolution: { judge: "test", writer: "test" } },
      dream: config,
    });
    const add = (content: string, level: "personal" | "distributed") =>
      ynm.remember({ type: "episodic", level, namespace: "team", content });
    await add("zebra one", "personal");
    await add("zebra two", "personal");
    await add("ours one", "distributed");
    await add("ours two", "distributed");
    const unread = async () => {
      const all = await ynm.list({ namespace: "team" });
      return unreadForBrief("team", all, Date.now(), () => true).length;
    };
    expect(await unread()).toBe(4);
    await dream(ynm, { passes: ["brief"] }, { judge, writer, config });
    expect(await unread()).toBe(0);
    await add("zebra three", "personal");
    expect(await unread()).toBe(1);

    // Every version of every note that was ever on the ref a sync would push.
    const refs = await git(["for-each-ref", "--format=%(refname)", "refs/notes"], { cwd: repo });
    const patches = await Promise.all(
      refs
        .trim()
        .split("\n")
        .map((ref) => git(["log", "-p", ref], { cwd: repo }))
    );
    expect(patches.join("\n")).toContain("ours one ours two");
    expect(patches.join("\n")).not.toContain("zebra");
    expect(sent.join("\n")).toContain("ours one");
    expect(sent.join("\n")).not.toContain("zebra");
  });
});

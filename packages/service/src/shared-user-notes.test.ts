import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import { type RemoteStore, RemoteToolError } from "./remote/store.js";
import { Ynm } from "./ynm.js";

/* Who a shared store's user/ notes load for (ADR-024). */

function store(remotes: RemoteStore[] = []) {
  return new Ynm({
    mounts: [
      {
        id: "project",
        level: "distributed",
        location: "mem",
        log: new MemoryLog("project", "distributed"),
      },
    ],
    remotes,
    actor: "user:u",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
  });
}

describe("a shared caller, who is no person", () => {
  it("gets no user/ notes, the server's own included", async () => {
    const ynm = store();
    for (const [content, namespace] of [
      ["codeword walrus server", "user/u"],
      ["codeword otter ada", "user/ada"],
      ["codeword heron team", "common"],
    ])
      await ynm.remember({ type: "semantic", level: "distributed", content, namespace });
    const shared = ynm.asShared("token:static");
    const loaded = [JSON.stringify(await shared.recall({})), (await shared.context({})).markdown];
    for (const text of loaded) {
      expect(text).toContain("heron");
      expect(text).not.toContain("walrus");
      expect(text).not.toContain("otter");
    }
  });
});

describe("everywhere against a hosted store older than ADR-022", () => {
  it("is asked again without the key it refuses, and still answers", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const refuseEverywhere = (args: Record<string, unknown>) => {
      asked.push(args);
      if ("everywhere" in args) throw new RemoteToolError("team", 'Unrecognized key: "everywhere"');
    };
    const older = {
      id: "team",
      level: "distributed",
      async call(_tool: string, args: Record<string, unknown>) {
        refuseEverywhere(args);
        return [{ memoryId: "m", score: 1, content: "codeword otter", updatedAt: "" }];
      },
      async context(args: Record<string, unknown>) {
        refuseEverywhere(args);
        return { markdown: "## Memory\n- codeword otter\n", included: ["m"], tokens: 8 };
      },
    } as unknown as RemoteStore;
    const ynm = store([older]);
    expect(JSON.stringify(await ynm.recall({ everywhere: true }))).toContain("otter");
    expect((await ynm.context({ everywhere: true })).markdown).toContain("otter");
    expect(asked.map((a) => "everywhere" in a)).toEqual([true, false, true, false]);
    expect(ynm.remoteIssues.size).toBe(0);
  });
});

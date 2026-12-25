import { DreamConfigSchema } from "@ynm/model";
import { resolveModels } from "@ynm/models";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import { Lifecycle } from "./lifecycle.js";
import type { RemoteStore } from "./remote/store.js";
import { toolSpec } from "./tools.js";
import { Ynm } from "./ynm.js";

/** A hosted mount that keeps every call it is given. */
function hosted(id: string) {
  const calls: Array<{ tool: string; args: unknown }> = [];
  const store = {
    id,
    call: async (tool: string, args: Record<string, unknown>) => {
      calls.push({ tool, args });
      if (tool === "memory_recall") return [];
      return {
        memoryId: "01JABCDEFGHJKMNPQRSTVWXYZ0",
        namespace: "common",
        level: "distributed",
      };
    },
  } as unknown as RemoteStore;
  return { store, calls };
}

function make(remotes: RemoteStore[], { project = false } = {}): Ynm {
  return new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
      ...(project
        ? [
            {
              id: "project",
              level: "distributed" as const,
              location: "mem",
              log: new MemoryLog("d", "distributed"),
            },
          ]
        : []),
    ],
    remotes,
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    models: resolveModels({ judge: "heuristic", writer: "none" }, {}, { claudeCli: false }),
    dream: DreamConfigSchema.parse({}),
  });
}

async function remember(y: Ynm, input: Record<string, unknown>) {
  const spec = toolSpec("memory_remember");
  if (!spec) throw new Error("missing");
  return spec.run(y, spec.input.parse({ type: "semantic", ...input }));
}

describe("the similar-memory lookup stays where the memory was written", () => {
  const content = "zebra my salary is private";

  it("asks no hosted store after a personal write, and still finds a personal duplicate", async () => {
    const team = hosted("team");
    const y = make([team.store]);
    await remember(y, { content });
    const second = await remember(y, { content });
    expect(second.guidance).toMatch(/similar memory exists/);
    expect(team.calls).toEqual([]);
  });

  it("asks no hosted store that borrows the personal mount's id", async () => {
    const borrowed = hosted("personal");
    const y = make([borrowed.store]);
    await remember(y, { content });
    expect(borrowed.calls).toEqual([]);
  });

  it("asks no hosted store after a write to the local project mount", async () => {
    const team = hosted("team");
    const y = make([team.store], { project: true });
    await remember(y, { content, level: "distributed" });
    expect(team.calls).toEqual([]);
  });

  it("asks only the hosted store that took the write", async () => {
    const team = hosted("team");
    const other = hosted("other");
    const y = make([team.store, other.store]);
    await remember(y, { content, level: "distributed" });
    expect(team.calls.map((c) => c.tool)).toEqual(["memory_remember", "memory_recall"]);
    expect(other.calls).toEqual([]);
  });

  it("a dream's candidate lookup over personal memory asks no hosted store", async () => {
    const borrowed = hosted("personal");
    const y = make([borrowed.store]);
    await y.remember({ type: "semantic", content });
    await y.remember({ type: "semantic", content: `${content} indeed` });
    const report = await new Lifecycle(y).consolidate({ passes: ["dedupe"], dryRun: true });
    expect(report.passes.dedupe?.candidates).toBe(1);
    expect(borrowed.calls).toEqual([]);
  });
});

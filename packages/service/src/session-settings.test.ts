import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import type { SessionSettings } from "./session-settings.js";
import { Ynm } from "./ynm.js";

function make(settings: SessionSettings): Ynm {
  return new Ynm({
    mounts: [
      {
        id: "distributed",
        level: "distributed",
        location: "mem",
        log: new MemoryLog("d", "distributed"),
      },
    ],
    actor: "t",
    userId: "u",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    settings,
  });
}

const note = (content: string) => ({
  type: "semantic" as const,
  level: "distributed" as const,
  content,
});

describe("session settings are the process's own", () => {
  it("never apply to a hosted store's signed-in or shared callers", async () => {
    const y = make({ saveNamespace: "team/operator", contextNamespaces: "team/operator" });
    const views = [y.as({ person: "ada" }), y.asShared("token:static")];
    await y.remember(note("operator codeword"));
    for (const [i, view] of views.entries()) {
      const saved = await view.remember(note(`caller codeword ${i}`));
      expect(saved.namespace).not.toBe("team/operator");
      expect(await view.recall({})).toHaveLength(2 + i);
      expect(view.loadList()).toBeUndefined();
    }
    expect(await y.recall({})).toHaveLength(1);
  });

  it("do not narrow a consolidation pass that searches the whole store", async () => {
    const y = make({ contextNamespaces: "team/a" });
    await y.remember({ ...note("codeword one"), namespace: "team/a" });
    await y.remember({ ...note("codeword two"), namespace: "team/b" });
    expect(await y.recall({})).toHaveLength(1);
    expect(await y.recall({}, { everywhere: true })).toHaveLength(2);
  });
});

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import { Ynm } from "./ynm.js";

/**
 * A store with an index on disk that another connection can take the write lock of, as a second
 * process saving does. Waits the full time a busy index is waited for.
 */
function setup() {
  const file = join(mkdtempSync(join(tmpdir(), "ynm-busy-")), "personal.sqlite");
  const mount = {
    id: "personal",
    level: "personal" as const,
    location: "mem",
    log: new MemoryLog("personal", "personal"),
  };
  const ynm = new Ynm({
    mounts: [mount],
    actor: "test",
    userId: "david",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("sqlite-fts", { fileFor: () => file }),
  });
  const save = (content: string) => ynm.remember({ type: "semantic", content });
  const writeLock = () => {
    const db = new DatabaseSync(file);
    db.exec("BEGIN IMMEDIATE");
    return db;
  };
  return { ynm, save, writeLock };
}

describe("an index another process holds", () => {
  it("keeps a save and answers reads from the index as it is", async () => {
    const { ynm, save, writeLock } = setup();
    await save("saved first");
    const held = writeLock();
    try {
      await expect(save("saved while held")).resolves.toMatchObject({ mount: "personal" });
      const { markdown } = await ynm.context({});
      expect(markdown).toContain("saved first");
      expect(markdown).not.toContain("saved while held");
    } finally {
      held.close();
    }
    expect((await ynm.context({})).markdown).toContain("saved while held");
  }, 60_000);

  it("reads the store when the index holds nothing yet", async () => {
    const { ynm, save, writeLock } = setup();
    await ynm.context({});
    const held = writeLock();
    try {
      await save("only in the store");
      expect((await ynm.context({})).markdown).toContain("only in the store");
    } finally {
      held.close();
    }
  }, 60_000);
});

import { mkdtempSync, writeFileSync } from "node:fs";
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
function setup(
  file = join(mkdtempSync(join(tmpdir(), "ynm-busy-")), "personal.sqlite"),
  log = new MemoryLog("personal", "personal")
) {
  const mount = { id: "personal", level: "personal" as const, location: "mem", log };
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
  return { ynm, log, save, writeLock };
}

describe("an index another process holds", () => {
  it("keeps a save and answers reads with it", async () => {
    const { ynm, save, writeLock } = setup();
    await save("saved first");
    const held = writeLock();
    try {
      await expect(save("saved while held")).resolves.toMatchObject({ mount: "personal" });
      const { markdown } = await ynm.context({});
      expect(markdown).toContain("saved first");
      expect(markdown).toContain("saved while held");
    } finally {
      held.close();
    }
    expect((await ynm.context({})).markdown).toContain("saved while held");
  }, 60_000);

  it("never answers with a memory purged since the index was built", async () => {
    const { ynm, log, save, writeLock } = setup();
    await save("the release is on friday");
    const { memoryId } = await save("the release password is hunter2");
    await ynm.context({});
    // Purged over the same store by a process with its own index, as another clone is.
    const other = setup(undefined, log);
    await other.ynm.purge({ memoryId, reason: "secret" });
    const held = writeLock();
    try {
      const { markdown } = await ynm.context({});
      expect(markdown).toContain("friday");
      expect(markdown).not.toContain("hunter2");
      const hits = await ynm.recall({ text: "release" });
      expect(JSON.stringify(hits)).toContain("friday");
      expect(JSON.stringify(hits)).not.toContain("hunter2");
    } finally {
      held.close();
    }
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

describe("an index folder that cannot be made", () => {
  it("saves, changes and reads from the store", async () => {
    const plain = join(mkdtempSync(join(tmpdir(), "ynm-noindex-")), "index");
    writeFileSync(plain, "");
    const { ynm, save } = setup(join(plain, "personal.sqlite"));
    const { memoryId } = await save("saved without an index");
    await ynm.supersede({ memoryId, content: "changed without an index" });
    expect((await ynm.context({})).markdown).toContain("changed without an index");
    expect((await ynm.recall({ text: "changed" })).length).toBe(1);
  });
});

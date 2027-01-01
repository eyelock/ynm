import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ftsQuery, SqliteIndex } from "./sqlite-index.js";
import { doc, runIndexConformance } from "./testing/conformance.js";

runIndexConformance("sqlite-fts", async () => {
  const ix = new SqliteIndex(join(mkdtempSync(join(tmpdir(), "ynm-ix-")), "index.sqlite"));
  await ix.open();
  return ix;
});

describe("SqliteIndex specifics", () => {
  it("builds a safe FTS query from free text", () => {
    expect(ftsQuery('root "commit" anchor')).toBe('"root" OR "commit" OR "anchor"');
    expect(ftsQuery("!!!")).toBeNull();
  });
  it("persists across open and close", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "ynm-ix-")), "index.sqlite");
    const a = new SqliteIndex(file);
    await a.open();
    await a.upsert([doc({ content: "persisted root" })]);
    await a.close();
    const b = new SqliteIndex(file);
    await b.open();
    expect(await b.count()).toBe(1);
    expect((await b.search({ text: "persisted", limit: 5 })).length).toBe(1);
    await b.close();
  });

  /** Another process that holds the file for `ms`: a wait here blocks this one's event loop. */
  async function holdElsewhere(file: string, ms: number) {
    const script = `
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(process.argv[1]);
      db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; CREATE TABLE held (x); COMMIT;");
      process.stdout.write("held");
      setTimeout(() => db.close(), Number(process.argv[2]));`;
    const child = spawn(process.execPath, ["-e", script, file, String(ms)]);
    await once(child.stdout, "data");
    return child;
  }

  it("waits for a lock when opening, and fails once the wait is over", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "ynm-ix-")), "index.sqlite");
    const held = await holdElsewhere(file, 1500);
    await expect(new SqliteIndex(file, 100).open()).rejects.toThrow("database is locked");
    const waiting = new SqliteIndex(file, 10_000);
    await waiting.open();
    expect(await waiting.count()).toBe(0);
    await waiting.close();
    held.kill();
  }, 30_000);
});

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bin, testEnv, testYnmHome, ynm, ynmWith, ynmWithInput } from "../../test/helpers.js";

/** One `ynm` process, not waited on: its stdout and stderr. */
function run(
  cwd: string,
  args: string[],
  input = "",
  env: NodeJS.ProcessEnv = {}
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd, env: testEnv(env) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("close", () => resolve({ stdout, stderr }));
    child.stdin.end(input);
  });
}

const start = (cwd: string) =>
  run(cwd, ["hook", "session-start", "--namespace", "project/lock"], JSON.stringify({ cwd }));

/** A store big enough that building its index takes a moment. */
function store(): string {
  const cwd = mkdtempSync(join(tmpdir(), "ynm-lock-"));
  const records = Array.from({ length: 600 }, (_, i) => {
    const id = `01J00000000000000000000${String(i).padStart(3, "0")}`;
    return JSON.stringify({
      v: 1,
      id,
      memoryId: id,
      op: "create",
      type: "semantic",
      level: "personal",
      namespace: "project/lock",
      tags: [],
      content: `remembered ${i} ${"word ".repeat(80)}`,
      summary: `remembered ${i}`,
      importance: 0.5,
      confidence: 1,
      recordedAt: "2026-01-01T00:00:00.000Z",
      provenance: { actor: "user:tester" },
      links: [],
    });
  });
  expect(ynmWithInput(cwd, records.join("\n"), "import").status).toBe(0);
  return cwd;
}

const dropIndex = () => rmSync(join(testYnmHome, "index"), { recursive: true, force: true });

describe("session start while the index is busy", () => {
  it("never starts with no memory: no index, many starts at once", async () => {
    const cwd = store();
    const failed: string[] = [];
    for (let round = 0; round < 25; round++) {
      dropIndex();
      for (const r of await Promise.all(Array.from({ length: 12 }, () => start(cwd))))
        if (!r.stdout.includes("remembered")) failed.push(r.stderr.trim() || r.stdout.trim());
    }
    expect(failed).toEqual([]);
  }, 600_000);

  it("never starts with no memory while others save", async () => {
    const cwd = store();
    expect(ynm(cwd, "context", "--namespace", "project/lock").status).toBe(0);
    const failed: string[] = [];
    for (let round = 0; round < 25; round++) {
      const saves = Array.from({ length: 4 }, (_, i) =>
        run(cwd, [
          "remember",
          "--type",
          "semantic",
          "--namespace",
          "project/lock",
          "--content",
          `saved ${round} ${i}`,
        ])
      );
      const starts = Array.from({ length: 8 }, () => start(cwd));
      for (const r of await Promise.all(starts))
        if (!r.stdout.includes("remembered") && !r.stdout.includes("saved"))
          failed.push(r.stderr.trim() || r.stdout.trim());
      await Promise.all(saves);
    }
    expect(failed).toEqual([]);
  }, 600_000);

  /** Holds a database file so that no other process can read or write it. */
  function hold(file: string): DatabaseSync {
    const db = new DatabaseSync(file);
    db.exec(
      "PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS held (x);"
    );
    db.exec("INSERT INTO held VALUES (1); COMMIT;");
    return db;
  }

  it("reads the store when the index stays locked longer than the wait", async () => {
    const cwd = store();
    expect(ynm(cwd, "context", "--namespace", "project/lock").status).toBe(0);
    const held = hold(join(testYnmHome, "index", "personal.sqlite"));
    try {
      const r = await start(cwd);
      expect(r.stdout).toContain("remembered");
      expect(r.stderr).toContain("index of personal not brought up to date");
    } finally {
      held.close();
    }
  });

  it("says in one line that memory couldn't be read when the store is locked too", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "ynm-lock-line-"));
    const file = join(cwd, "store.sqlite");
    mkdirSync(join(cwd, "home"));
    writeFileSync(
      join(cwd, "home", "config.json"),
      JSON.stringify({
        mounts: [{ id: "personal", level: "personal", provider: "sqlite", path: file }],
      })
    );
    const env = { YNM_HOME: join(cwd, "home") };
    const args = ["hook", "session-start", "--namespace", "project/lock"];
    expect(ynmWith(cwd, { env }, "context").status).toBe(0);
    const held = hold(file);
    try {
      const r = await run(cwd, args, JSON.stringify({ cwd }), env);
      const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
      expect(text).toContain("Memory couldn't be read at session start (database is locked)");
      expect(text).toContain("`ynm context --namespace project/lock`");
    } finally {
      held.close();
    }
  });
});

describe("session start with an index folder that cannot be made", () => {
  it("answers from the store", async () => {
    const cwd = store();
    dropIndex();
    writeFileSync(join(testYnmHome, "index"), "");
    try {
      const r = await start(cwd);
      expect(r.stdout).toContain("remembered");
      expect(r.stdout).not.toContain("couldn't be read");
    } finally {
      dropIndex();
    }
  }, 60_000);
});

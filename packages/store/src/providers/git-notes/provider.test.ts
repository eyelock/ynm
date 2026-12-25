import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ulid } from "@ynm/model";
import { collect, makeRecord, runRecordLogConformance } from "../../testing/conformance.js";
import {
  clone,
  cloneMirror,
  createBare,
  createRepo,
  fx,
  rootCommit,
} from "../../testing/git-fixtures.js";
import { selectAnchor } from "./anchor.js";
import { git, gitStats } from "./git.js";
import { GitNotesLog } from "./provider.js";
import { refFor } from "./refs.js";
import { pushedRefs } from "./sync.js";

const writer = fileURLToPath(new URL("../../../test/fixtures/git-writer.mjs", import.meta.url));

async function personalLog(): Promise<GitNotesLog> {
  const repo = await createRepo(2);
  return new GitNotesLog("p", "personal", { repo, anchor: await rootCommit(repo) });
}

runRecordLogConformance("git-notes", {
  create: async (level) => {
    const repo = await createRepo(2);
    return new GitNotesLog(`git-${level}`, level, { repo, anchor: await rootCommit(repo) });
  },
  corrupt: async (log, record) => {
    const g = log as GitNotesLog;
    const ref = refFor({
      level: record.level,
      namespace: record.namespace,
      type: record.type,
      bucket: record.recordedAt.slice(0, 7),
    });
    await fx(g.repo, "notes", `--ref=${ref}`, "append", "-m", "{broken", g.anchor);
  },
  concurrentWriters: async (log, n, perWriter) => {
    const g = log as GitNotesLog;
    await Promise.all(
      Array.from({ length: n }, (_, i) => {
        return new Promise<void>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [writer, g.repo, g.anchor, String(i), String(perWriter)],
            { stdio: ["ignore", "ignore", "pipe"] }
          );
          let err = "";
          child.stderr.on("data", (d) => {
            err += d;
          });
          child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(err))));
        });
      })
    );
  },
});

describe("GitNotesLog specifics (ADR-003)", () => {
  it("attaches every shard to the anchor and never touches branches", async () => {
    const log = await personalLog();
    const before = await fx(log.repo, "rev-parse", "HEAD");
    await log.append([makeRecord()]);
    expect(await fx(log.repo, "rev-parse", "HEAD")).toBe(before);
    const refs = await fx(log.repo, "for-each-ref", "--format=%(refname)", "refs/notes/ynm/");
    expect(refs).toMatch(/^refs\/notes\/ynm\/personal\/user\/test\/semantic\/\d{4}-\d{2}$/);
    const listed = await fx(log.repo, "notes", `--ref=${refs}`, "list");
    expect(listed.split(" ")[1]).toBe(log.anchor);
  });

  it("makes the ref history a transaction log with structured messages", async () => {
    const log = await personalLog();
    await log.append([makeRecord()]);
    await log.append([makeRecord(), makeRecord()]);
    const [ref] = (await log.shards()).map((s) => refFor(s));
    const messages = await fx(log.repo, "log", "--format=%s", ref as string);
    expect(messages.split("\n")).toEqual([
      expect.stringMatching(/^ynm: 2 records /),
      expect.stringMatching(/^ynm: 1 record /),
    ]);
  });

  it("retries the compare-and-swap when the ref moves underneath it", async () => {
    const repo = await createRepo(1);
    const anchor = await rootCommit(repo);
    let intruded = false;
    const log = new GitNotesLog("p", "personal", {
      repo,
      anchor,
      beforeUpdateRef: async (ref) => {
        if (intruded) return;
        intruded = true;
        // Another writer lands a record on the same ref via porcelain before our update-ref.
        const other = makeRecord();
        await fx(repo, "notes", `--ref=${ref}`, "append", "-m", JSON.stringify(other), anchor);
      },
    });
    const mine = makeRecord();
    await log.append([mine]);
    const ids = (await collect(log)).map((r) => r.id);
    expect(ids).toContain(mine.id);
    expect(ids).toHaveLength(2);
  });

  it("loads any number of shards with two git processes", async () => {
    const log = await personalLog();
    const records = Array.from({ length: 60 }, (_, i) =>
      makeRecord({ namespace: `ns${i % 20}`, recordedAt: `2026-0${1 + (i % 9)}-01T00:00:00.000Z` })
    );
    await log.append(records);
    expect((await log.shards()).length).toBeGreaterThan(40);
    const before = gitStats.spawned;
    expect((await collect(log)).length).toBe(60);
    expect(gitStats.spawned - before).toBe(2);
  });

  it("reads a shard of multi-byte text whole, and every shard after it in the same batch", async () => {
    const log = await personalLog();
    const wide = makeRecord({
      namespace: "ns-a",
      content: `“quoted” — ${"é—🙂".repeat(100)} — end`,
    });
    const after = [
      makeRecord({ namespace: "ns-b" }),
      makeRecord({ namespace: "ns-c", content: "plain — with a dash" }),
    ];
    await log.append([wide, ...after]);
    const problems: unknown[] = [];
    const read = [];
    for await (const r of log.scan(undefined, (p) => problems.push(p))) read.push(r);
    expect(problems).toEqual([]);
    expect(read.map((r) => [r.id, r.content]).sort()).toEqual(
      [wide, ...after].map((r) => [r.id, r.content]).sort()
    );
    expect((await log.health()).ok).toBe(true);
  });

  it("reads notes written by porcelain, including fanned-out trees", async () => {
    const log = await personalLog();
    const r = makeRecord();
    const ref = refFor({
      level: "personal",
      namespace: r.namespace,
      type: r.type,
      bucket: r.recordedAt.slice(0, 7),
    });
    await fx(log.repo, "notes", `--ref=${ref}`, "add", "-m", JSON.stringify(r), log.anchor);
    expect((await collect(log)).map((x) => x.id)).toEqual([r.id]);
  });

  it("works against a bare repo with no work tree", async () => {
    const bare = await createBare();
    const log = new GitNotesLog("bare", "distributed", {
      repo: bare,
      anchor: await rootCommit(bare),
    });
    const r = makeRecord({ level: "distributed", namespace: "common" });
    await log.append([r]);
    expect((await collect(log)).map((x) => x.id)).toEqual([r.id]);
  });

  it("works against a bare store under safe.bareRepository=explicit (ynm #112)", async () => {
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "safe.bareRepository");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "explicit");
    try {
      const bare = await createBare();
      const log = new GitNotesLog("bare", "distributed", {
        repo: bare,
        anchor: await rootCommit(bare),
      });
      const r = makeRecord({ level: "distributed", namespace: "common" });
      await log.append([r]);
      expect((await collect(log)).map((x) => x.id)).toEqual([r.id]);
      expect((await log.health()).ok).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("purge keeps ref history unless asked to forget it", async () => {
    const log = await personalLog();
    const r = makeRecord();
    await log.append([r]);
    await log.append([makeRecord()]);
    const [ref] = (await log.shards()).map((s) => refFor(s));
    expect((await fx(log.repo, "rev-list", "--count", ref as string)).trim()).toBe("2");
    await log.purge(r.memoryId);
    expect((await fx(log.repo, "rev-list", "--count", ref as string)).trim()).toBe("3");
    expect(await fx(log.repo, "log", "--format=%s", "-1", ref as string)).toMatch(/purge/);
    await log.purge((await collect(log))[0]?.memoryId as string, { forgetHistory: true });
    expect((await fx(log.repo, "rev-list", "--count", ref as string)).trim()).toBe("1");
  });

  it("reports health with anchor presence and bad lines", async () => {
    const log = await personalLog();
    const h = await log.health();
    expect(h.ok).toBe(true);
    expect(h.details.anchorPresent).toBe(true);
  });
});

describe("anchor selection (ADR-003)", () => {
  it("picks the oldest root when a repo has several", async () => {
    const repo = await createRepo(1);
    const first = await rootCommit(repo);
    await fx(repo, "checkout", "-q", "--orphan", "other");
    await git(
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "second root",
      ],
      {
        cwd: repo,
        env: {
          GIT_COMMITTER_DATE: "2030-01-01T00:00:00Z",
          GIT_AUTHOR_DATE: "2030-01-01T00:00:00Z",
        },
      }
    );
    await fx(repo, "checkout", "-q", "main");
    const sel = await selectAnchor(repo);
    expect(sel).toMatchObject({ sha: first, source: "root-commit", present: true });
  });

  it("never mistakes a notes commit for the root, even in the same second", async () => {
    const repo = await createRepo(1);
    const root = await rootCommit(repo);
    const log = new GitNotesLog("p", "personal", { repo, anchor: root });
    await log.append([makeRecord()]);
    expect(await selectAnchor(repo)).toMatchObject({ sha: root, source: "root-commit" });
    const again = new GitNotesLog("p2", "personal", {
      repo,
      anchor: (await selectAnchor(repo)).sha,
    });
    expect((await collect(again)).length).toBe(1);
  });

  it("honours a configured anchor", async () => {
    const repo = await createRepo(2);
    const head = await fx(repo, "rev-parse", "HEAD");
    expect(await selectAnchor(repo, { configured: head })).toMatchObject({
      sha: head,
      source: "config",
    });
  });

  it("creates a root commit for an empty repo when asked, and refuses otherwise", async () => {
    const repo = await createRepo(0);
    await expect(selectAnchor(repo)).rejects.toThrow(/no commits/);
    const sel = await selectAnchor(repo, {
      create: true,
      env: {
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
      },
    });
    expect(sel.source).toBe("created");
    expect(await fx(repo, "rev-parse", "HEAD")).toBe(sel.sha);
  });

  it("refuses to guess on a shallow clone but works with a configured anchor", async () => {
    const source = await createRepo(3);
    const anchor = await rootCommit(source);
    const shallow = await (async () => {
      const dir = await createRepo(0);
      await fx(dir, "remote", "add", "origin", source);
      await fx(dir, "fetch", "-q", "--depth=1", "origin", "main");
      await fx(dir, "checkout", "-q", "-B", "main", "origin/main");
      return dir;
    })();
    await expect(selectAnchor(shallow)).rejects.toThrow(/shallow/);
    const sel = await selectAnchor(shallow, { configured: anchor });
    expect(sel.present).toBe(false);
    const log = new GitNotesLog("s", "personal", { repo: shallow, anchor });
    const r = makeRecord();
    await log.append([r]);
    expect((await collect(log)).map((x) => x.id)).toEqual([r.id]);
  });
});

describe("sync between clones (ADR-003, ADR-007)", () => {
  it("reports a missing remote instead of failing", async () => {
    const repo = await createRepo(1);
    const log = new GitNotesLog("s", "distributed", { repo, anchor: await rootCommit(repo) });
    const r = await log.sync();
    expect(r.conflicts[0]).toMatch(/remote "origin" is not configured/);
  });

  async function pair() {
    const origin = await createBare();
    const anchor = await rootCommit(origin);
    const a = await clone(origin);
    const b = await clone(origin);
    const logA = new GitNotesLog("a", "distributed", { repo: a, anchor });
    const logB = new GitNotesLog("b", "distributed", { repo: b, anchor });
    return { origin, anchor, logA, logB };
  }
  const distributed = (over = {}) =>
    makeRecord({
      level: "distributed",
      namespace: "common",
      recordedAt: "2026-09-10T00:00:00.000Z",
      ...over,
    });

  it("runs the push outside the store lock (ynm #166)", async () => {
    const { logA } = await pair();
    const repo = (logA as unknown as { repo: string }).repo;
    const seen = join(repo, "lock-seen");
    const hook = join(repo, ".git", "hooks", "pre-push");
    await mkdir(join(repo, ".git", "hooks"), { recursive: true });
    await writeFile(
      hook,
      `#!/bin/sh\nif [ -e "$(git rev-parse --git-common-dir)/ynm.lock" ]; then echo held > "${seen}"; else echo free > "${seen}"; fi\n`,
      { mode: 0o755 }
    );
    await logA.append([distributed()]);
    const r = await logA.sync();
    expect(r.conflicts).toEqual([]);
    expect(r.pushed.length).toBeGreaterThan(0);
    expect((await readFile(seen, "utf8")).trim()).toBe("free");
  });

  it("skips the push, and so the pre-push hook, when nothing differs from the remote (ynm #233)", async () => {
    const { logA } = await pair();
    const repo = (logA as unknown as { repo: string }).repo;
    const ran = join(repo, "hook-ran");
    const hook = join(repo, ".git", "hooks", "pre-push");
    await mkdir(join(repo, ".git", "hooks"), { recursive: true });
    await writeFile(hook, `#!/bin/sh\necho ran >> "${ran}"\n`, { mode: 0o755 });
    await logA.append([distributed()]);
    expect((await logA.sync()).pushed.length).toBeGreaterThan(0);
    await rm(ran);
    const again = await logA.sync();
    expect(again.pushed).toEqual([]);
    expect(again.conflicts).toEqual([]);
    await expect(readFile(ran, "utf8")).rejects.toThrow();
  });

  it("still fails a no-op sync when the remote is unreachable", async () => {
    const { logA } = await pair();
    const repo = (logA as unknown as { repo: string }).repo;
    await logA.append([distributed()]);
    await logA.sync();
    await fx(repo, "remote", "set-url", "origin", join(repo, "no-such-remote.git"));
    await expect(logA.sync()).rejects.toThrow(/push/);
  });

  it("pushes a ref the remote no longer holds, and to a new empty remote", async () => {
    const { origin, logA } = await pair();
    const repo = (logA as unknown as { repo: string }).repo;
    await logA.append([distributed()]);
    await logA.sync();
    const refs = (await fx(origin, "for-each-ref", "--format=%(refname)", "refs/notes/"))
      .split("\n")
      .filter(Boolean);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) await fx(origin, "update-ref", "-d", ref);
    expect((await logA.sync()).pushed.length).toBeGreaterThan(0);
    expect(
      (await fx(origin, "for-each-ref", "--format=%(refname)", "refs/notes/")).trim()
    ).not.toBe("");
    const fresh = await createBare();
    await fx(repo, "remote", "set-url", "origin", fresh);
    expect((await logA.sync()).pushed.length).toBeGreaterThan(0);
    expect((await fx(fresh, "for-each-ref", "--format=%(refname)", "refs/notes/")).trim()).not.toBe(
      ""
    );
  });

  it("records the pushed object, so a write landing during the push stays unpushed (ynm #166)", async () => {
    const { logA } = await pair();
    const repo = (logA as unknown as { repo: string }).repo;
    const hook = join(repo, ".git", "hooks", "pre-push");
    await mkdir(join(repo, ".git", "hooks"), { recursive: true });
    // The push has already chosen what to send when this hook runs, so the commit it adds to the
    // notes ref is a write that lands after the push.
    await writeFile(
      hook,
      [
        "#!/bin/sh",
        'ref=$(git for-each-ref --format="%(refname)" refs/notes/ynm/distributed | head -n 1)',
        'new=$(git commit-tree "$ref^{tree}" -p "$ref" -m late)',
        'git update-ref "$ref" "$new"',
        "",
      ].join("\n"),
      { mode: 0o755 }
    );
    await logA.append([distributed()]);
    const r = await logA.sync();
    expect(r.conflicts).toEqual([]);
    expect(r.pushed.length).toBeGreaterThan(0);
    expect(await logA.unpushed()).toBe(true);
  });

  it("records a push in as many git processes for 12 shards as for 2 (ynm #278)", async () => {
    const spawnedBySync = async (shards: number): Promise<number> => {
      const { logA } = await pair();
      const records = Array.from({ length: shards }, (_, i) =>
        distributed({ namespace: `ns${i}` })
      );
      await logA.append(records);
      const before = gitStats.spawned;
      expect((await logA.sync()).pushed).toHaveLength(shards);
      const spawned = gitStats.spawned - before;
      expect(await logA.unpushed()).toBe(false);
      return spawned;
    };
    expect(await spawnedBySync(12)).toBe(await spawnedBySync(2));
  });

  it("records the other refs when git refuses one of the batch", async () => {
    const { logA } = await pair();
    const repo = (logA as unknown as { repo: string }).repo;
    await logA.append([distributed({ namespace: "held" }), distributed({ namespace: "free" })]);
    const refs = (await fx(repo, "for-each-ref", "--format=%(refname)", "refs/notes/ynm/"))
      .split("\n")
      .filter(Boolean);
    const tracked = refs.map((r) => r.replace("refs/notes/ynm/", "refs/notes/ynm-remote/origin/"));
    const held = tracked.findIndex((r) => r.includes("/held/"));
    // A lock left by another process: git refuses to update this one ref.
    const lock = join(repo, ".git", `${tracked[held]}.lock`);
    await mkdir(dirname(lock), { recursive: true });
    await writeFile(lock, "");
    expect((await logA.sync()).conflicts).toEqual([]);
    const recorded = await fx(
      repo,
      "for-each-ref",
      "--format=%(refname)",
      "refs/notes/ynm-remote/"
    );
    expect(recorded.split("\n")).toContain(tracked[1 - held]);
    expect(recorded.split("\n")).not.toContain(tracked[held]);
  });

  it("syncs a bare store with a bare remote under safe.bareRepository=explicit (ynm #112)", async () => {
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "safe.bareRepository");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "explicit");
    try {
      const { origin, anchor, logA } = await pair();
      const ra = distributed();
      await logA.append([ra]);
      expect((await logA.sync()).conflicts).toEqual([]);
      const mirror = await cloneMirror(origin);
      const logM = new GitNotesLog("m", "distributed", { repo: mirror, anchor });
      const rm = distributed();
      await logM.append([rm]);
      const s = await logM.sync();
      expect(s.conflicts).toEqual([]);
      expect(s.pushed.length).toBeGreaterThan(0);
      await logA.sync();
      expect((await collect(logA)).map((r) => r.id).sort()).toEqual([ra.id, rm.id].sort());
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("syncs a `clone --mirror` store without explicit refspecs", async () => {
    const { origin, anchor, logA } = await pair();
    const ra = distributed();
    await logA.append([ra]);
    await logA.sync();
    const mirror = await cloneMirror(origin);
    expect(await fx(mirror, "config", "--get", "remote.origin.mirror")).toBe("true");
    const logM = new GitNotesLog("m", "distributed", { repo: mirror, anchor });
    expect((await collect(logM)).map((r) => r.id)).toEqual([ra.id]);
    const rm = distributed();
    await logM.append([rm]);
    const other = await clone(origin);
    await fx(other, "commit", "-q", "--allow-empty", "-m", "moved on");
    await fx(other, "push", "-q", "origin", "HEAD:main");
    const moved = await fx(other, "rev-parse", "HEAD");
    const s = await logM.sync();
    expect(s.conflicts).toEqual([]);
    expect(s.pushed.length).toBeGreaterThan(0);
    // the stale mirror must not rewind a branch that moved on the remote
    expect(await fx(origin, "rev-parse", "main")).toBe(moved);
    await logA.sync();
    expect((await collect(logA)).map((r) => r.id).sort()).toEqual([ra.id, rm.id].sort());
    // a second sync with nothing new is clean
    expect((await logM.sync()).conflicts).toEqual([]);
  });

  it("knows locally what has not been pushed, and clears after a sync", async () => {
    const { origin, anchor, logA, logB } = await pair();
    // nothing written yet
    expect(await logA.unpushed()).toBe(false);
    await logA.append([distributed()]);
    expect(await logA.unpushed()).toBe(true);
    await logA.sync();
    expect(await logA.unpushed()).toBe(false);
    // a named document is unpushed until a sync too
    await logA.writeDocument("people", "{}", null);
    expect(await logA.unpushed()).toBe(true);
    await logA.sync();
    expect(await logA.unpushed()).toBe(false);
    // the other seat pushes first: B merges, pushes, and is clean afterwards
    await logB.append([distributed()]);
    expect(await logB.unpushed()).toBe(true);
    await logB.sync();
    expect(await logB.unpushed()).toBe(false);
    // a clone-mirror pushes by URL, which updates no tracking ref by itself
    const mirror = await cloneMirror(origin);
    const logM = new GitNotesLog("m", "distributed", { repo: mirror, anchor });
    await logM.append([distributed()]);
    expect(await logM.unpushed()).toBe(true);
    await logM.sync();
    expect(await logM.unpushed()).toBe(false);
  });

  it("is never unpushed with no remote to push to", async () => {
    const repo = await createRepo(1);
    const log = new GitNotesLog("s", "distributed", { repo, anchor: await rootCommit(repo) });
    await log.append([distributed()]);
    expect(await log.unpushed()).toBe(false);
  });

  it("moves records both ways with zero loss", async () => {
    const { logA, logB } = await pair();
    const ra = distributed();
    await logA.append([ra]);
    const s1 = await logA.sync();
    expect(s1.pushed.length).toBe(1);
    const s2 = await logB.sync();
    expect(s2.merged.length).toBe(1);
    expect((await collect(logB)).map((r) => r.id)).toEqual([ra.id]);
    const rb = distributed();
    await logB.append([rb]);
    await logB.sync();
    await logA.sync();
    expect((await collect(logA)).map((r) => r.id).sort()).toEqual([ra.id, rb.id].sort());
  });

  it("counts only what a sync moved, so a sync with nothing new reports nothing", async () => {
    const { logA, logB } = await pair();
    await logA.append([distributed()]);
    const first = await logA.sync();
    expect([first.fetched, first.pushed.length]).toEqual([0, 1]);
    const again = await logA.sync();
    expect([again.fetched, again.merged, again.pushed]).toEqual([0, [], []]);
    const b = await logB.sync();
    expect([b.fetched, b.merged.length, b.pushed]).toEqual([1, 1, []]);
    expect((await logB.sync()).fetched).toBe(0);
  });

  it("reads the refs a push changed from its porcelain output", () => {
    const out = [
      "To /tmp/remote.git",
      "=\trefs/notes/a:refs/notes/a\t[up to date]",
      " \trefs/notes/b:refs/notes/b\t1a2b3c4..5d6e7f8",
      "*\trefs/ynm/distributed/documents/people:refs/ynm/distributed/documents/people\t[new reference]",
      "+\trefs/notes/c:refs/notes/c\t1a2b3c4...5d6e7f8 (forced update)",
      "!\trefs/notes/d:refs/notes/d\t[rejected] (fetch first)",
      "Done",
    ].join("\n");
    expect(pushedRefs(out)).toEqual([
      "refs/notes/b",
      "refs/ynm/distributed/documents/people",
      "refs/notes/c",
    ]);
  });

  it("merges diverged shards with cat_sort_uniq and retries the rejected push", async () => {
    const { logA, logB } = await pair();
    const ra = distributed();
    const rb = distributed();
    await logA.append([ra]);
    await logB.append([rb]);
    await logA.sync();
    const s = await logB.sync();
    expect(s.conflicts).toEqual([]);
    expect(s.merged.length).toBe(1);
    await logA.sync();
    const idsA = (await collect(logA)).map((r) => r.id).sort();
    const idsB = (await collect(logB)).map((r) => r.id).sort();
    expect(idsA).toEqual([ra.id, rb.id].sort());
    expect(idsB).toEqual(idsA);
  });

  it("never forces the fetch into working refs: an unpushed local record survives a sync", async () => {
    const { logA, logB } = await pair();
    await logA.append([distributed()]);
    await logA.sync();
    const local = distributed();
    await logB.append([local]);
    await logB.sync({ push: false });
    expect((await collect(logB)).map((r) => r.id)).toContain(local.id);
  });

  it("personal logs are never part of a distributed sync", async () => {
    const { origin, anchor } = await pair();
    const a = await clone(origin);
    const personal = new GitNotesLog("p", "personal", { repo: a, anchor });
    await personal.append([makeRecord()]);
    const distributedLog = new GitNotesLog("s", "distributed", { repo: a, anchor });
    await distributedLog.sync();
    const remoteRefs = await fx(origin, "for-each-ref", "--format=%(refname)", "refs/notes/");
    expect(remoteRefs).not.toMatch(/personal/);
  });

  it("dry run reports without changing anything", async () => {
    const { logA, logB } = await pair();
    await logA.append([distributed()]);
    await logA.sync();
    const s = await logB.sync({ dryRun: true });
    expect(s.merged.length).toBe(1);
    expect(await collect(logB)).toEqual([]);
  });

  describe("named documents", () => {
    const union = (ours: string, theirs: string) =>
      JSON.stringify([...new Set([...JSON.parse(ours), ...JSON.parse(theirs)])].sort());

    it("stores a document as a commit outside refs/notes, never as records", async () => {
      const { logA } = await pair();
      const version = await logA.writeDocument("people", '["a"]', null);
      expect(await fx(logA.repo, "rev-parse", "refs/ynm/distributed/documents/people")).toBe(
        version
      );
      expect(await fx(logA.repo, "for-each-ref", "refs/notes/")).toBe("");
      expect(await collect(logA)).toEqual([]);
      expect(await logA.shards()).toEqual([]);
    });

    it("syncs a document created on one clone to the other", async () => {
      const { logA, logB } = await pair();
      await logA.writeDocument("people", '["a"]', null);
      const s1 = await logA.sync();
      expect(s1.pushed).toContain("refs/ynm/distributed/documents/people");
      const s2 = await logB.sync();
      expect(s2.merged).toContain("documents/people");
      expect((await logB.readDocument("people"))?.text).toBe('["a"]');
      expect(await collect(logB)).toEqual([]);
    });

    it("fast-forwards an edit made on the other clone", async () => {
      const { logA, logB } = await pair();
      const v1 = (await logA.writeDocument("people", '["a"]', null)) as string;
      await logA.sync();
      await logB.sync();
      await logA.writeDocument("people", '["a","b"]', v1);
      await logA.sync();
      await logB.sync();
      expect(await logB.readDocument("people")).toEqual(await logA.readDocument("people"));
    });

    it("merges a document edited on both clones with its merger", async () => {
      const { logA, logB } = await pair();
      const v1 = (await logA.writeDocument("people", '["a"]', null)) as string;
      await logA.sync();
      await logB.sync();
      await logA.writeDocument("people", '["a","x"]', v1);
      await logB.writeDocument("people", '["a","y"]', v1);
      await logA.sync();
      const s = await logB.sync({ mergeDocuments: { people: union } });
      expect(s.conflicts).toEqual([]);
      expect(s.merged).toContain("documents/people");
      const merged = await logB.readDocument("people");
      expect(merged?.text).toBe('["a","x","y"]');
      const parents = await fx(
        logB.repo,
        "rev-list",
        "--parents",
        "-n",
        "1",
        merged?.version ?? ""
      );
      expect(parents.split(" ")).toHaveLength(3);
      await logA.sync();
      expect(await logA.readDocument("people")).toEqual(merged);
    });

    it("keeps the local copy and reports a conflict without a merger", async () => {
      const { logA, logB } = await pair();
      const v1 = (await logA.writeDocument("people", '["a"]', null)) as string;
      await logA.sync();
      await logB.sync();
      await logA.writeDocument("people", '["a","x"]', v1);
      const vb = await logB.writeDocument("people", '["a","y"]', v1);
      await logA.append([distributed()]);
      await logA.sync();
      const rb = distributed();
      await logB.append([rb]);
      const s = await logB.sync();
      expect(s.conflicts).toEqual(["documents/people"]);
      expect(s.retries).toBe(0);
      expect(await logB.readDocument("people")).toEqual({ text: '["a","y"]', version: vb });
      // records still moved despite the document conflict
      await logA.sync();
      expect((await collect(logA)).map((r) => r.id)).toContain(rb.id);
      expect((await logA.readDocument("people"))?.text).toBe('["a","x"]');
    });
  });

  it("supports a sync with ulid-ordered records across many shards", async () => {
    const { logA, logB } = await pair();
    const recs = Array.from({ length: 30 }, (_, i) =>
      distributed({ id: ulid(1_700_000_000_000 + i), type: i % 2 ? "episodic" : "semantic" })
    ).map((r) => ({ ...r, memoryId: r.id }));
    await logA.append(recs);
    await logA.sync();
    await logB.sync();
    expect((await collect(logB)).length).toBe(30);
  });
});

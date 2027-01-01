import {
  BRIEF_DATA_SCHEMA,
  briefSubject,
  briefSummary,
  isBrief,
  type MemoryRecord,
  MOVES_DOCUMENT,
  ulid,
} from "@ynm/model";
import { GitNotesLog, MemoryLog, type RecordLog } from "@ynm/store";
import { clone, createBare, rootCommit } from "@ynm/store/testing/git";
import { briefCorrect } from "./brief-correct.js";
import { DEFAULT_REDACTION } from "./config.js";
import { IndexManager } from "./indexing.js";
import { TargetNotEmptyError } from "./move.js";
import { Ynm } from "./ynm.js";

function open(personal: RecordLog, project: RecordLog): Ynm {
  return new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "p", log: personal },
      { id: "project", level: "distributed", location: "d", log: project },
    ],
    actor: "user:t",
    userId: "t",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
  });
}

const inMemory = () =>
  open(new MemoryLog("personal", "personal"), new MemoryLog("project", "distributed"));

const note = (y: Ynm, namespace: string, content: string, level = "personal") =>
  y.remember({ type: "semantic", namespace, content, level });

/** What loading a namespace gives, by both routes a session uses. */
async function loads(y: Ynm, namespace: string): Promise<string[]> {
  const listed = (await y.list({ namespace, includeTombstoned: false })).map(
    (m) => `${m.level}:${m.current.content}`
  );
  const recalled = (await y.recall({ namespace, limit: 200 })).map(
    (h) => `${h.level}:${h.content}`
  );
  expect(recalled.sort()).toEqual([...listed].sort());
  return listed.sort();
}

describe("moving a namespace (ADR-020)", () => {
  it("says what would move and writes nothing until told to", async () => {
    const y = inMemory();
    await note(y, "seat/al", "al personal");
    await note(y, "seat/al/x", "al deeper");
    await note(y, "seat/al", "al shared", "distributed");
    const before = await y.records({ includeTombstoned: true });
    const plan = await y.moveNamespace({ from: "seat/al", to: "wheel/seat/al" });
    expect(plan.applied).toBe(false);
    expect(plan.mounts.map((m) => [m.mount, m.memories, m.records])).toEqual([
      ["personal", 2, 2],
      ["project", 1, 1],
    ]);
    expect(plan.mounts[0]?.namespaces).toEqual([
      { from: "seat/al", to: "wheel/seat/al", memories: 1 },
      { from: "seat/al/x", to: "wheel/seat/al/x", memories: 1 },
    ]);
    expect(await y.records({ includeTombstoned: true })).toEqual(before);
    for (const m of y.mounts) expect(await m.log.readDocument?.(MOVES_DOCUMENT)).toBeNull();
  });

  it("widens nothing: every other namespace loads what it loaded before", async () => {
    const y = inMemory();
    for (const ns of ["seat/al", "seat/alpha", "seat/bo", "seat", "common", "user/t", "other/al"])
      for (const level of ["personal", "distributed"]) await note(y, ns, `${ns} ${level}`, level);
    const others = ["seat/alpha", "seat/bo", "common", "user/t", "other/al"];
    const before = await Promise.all(others.map((ns) => loads(y, ns)));
    const moved = await loads(y, "seat/al");
    const everything = (await y.list()).map((m) => `${m.level}:${m.current.content}`).sort();

    await y.moveNamespace({ from: "seat/al", to: "wheel/al", apply: true });

    expect(await Promise.all(others.map((ns) => loads(y, ns)))).toEqual(before);
    expect(await loads(y, "wheel/al")).toEqual(moved);
    expect(await loads(y, "seat/al")).toEqual([]);
    // Each note stays in the store and level it was in.
    expect((await y.list()).map((m) => `${m.level}:${m.current.content}`).sort()).toEqual(
      everything
    );
  });

  it("refuses a target with notes, in any store, unless told to merge", async () => {
    const y = inMemory();
    await note(y, "old", "moving");
    await note(y, "new/kept", "already there", "distributed");
    const before = await y.records({ includeTombstoned: true });
    await expect(y.moveNamespace({ from: "old", to: "new", apply: true })).rejects.toThrow(
      TargetNotEmptyError
    );
    await expect(y.moveNamespace({ from: "old", to: "new" })).rejects.toThrow(/1 in project/);
    expect(await y.records({ includeTombstoned: true })).toEqual(before);
    await y.moveNamespace({ from: "old", to: "new", merge: true, apply: true });
    expect(await loads(y, "new")).toEqual(["distributed:already there", "personal:moving"]);
  });

  it("is safe to run twice, and takes later stragglers without merge", async () => {
    const y = inMemory();
    await note(y, "old", "first");
    await y.moveNamespace({ from: "old", to: "new", apply: true });
    const after = await y.records({ includeTombstoned: true });
    const again = await y.moveNamespace({ from: "old", to: "new", apply: true });
    expect(again.mounts.reduce((n, m) => n + m.memories, 0)).toBe(0);
    expect(await y.records({ includeTombstoned: true })).toEqual(after);
    await note(y, "old", "straggler");
    await y.moveNamespace({ from: "old", to: "new", apply: true });
    expect(await loads(y, "new")).toEqual(["personal:first", "personal:straggler"]);
  });

  it("finishes a move that stopped between the two stores", async () => {
    const personal = new MemoryLog("personal", "personal");
    const project = new MemoryLog("project", "distributed");
    const y = open(personal, project);
    await note(y, "old", "mine");
    await note(y, "old", "ours", "distributed");
    const relocate = project.relocate.bind(project);
    project.relocate = async () => {
      throw new Error("disk full");
    };
    await expect(y.moveNamespace({ from: "old", to: "new", apply: true })).rejects.toThrow(
      "disk full"
    );
    project.relocate = relocate;
    await y.moveNamespace({ from: "old", to: "new", apply: true });
    expect(await loads(y, "new")).toEqual(["distributed:ours", "personal:mine"]);
    expect(await loads(y, "old")).toEqual([]);
  });

  it("refuses overlapping names, working memory outside session, and hosted callers", async () => {
    const y = inMemory();
    await y.remember({ type: "working", namespace: "session/s1", content: "scratch" });
    await note(y, "a/b", "x");
    for (const [from, to] of [
      ["a", "a"],
      ["a", "a/b"],
      ["a/b", "a"],
    ])
      await expect(y.moveNamespace({ from, to, apply: true })).rejects.toThrow(/may contain/);
    await expect(y.moveNamespace({ from: "session", to: "kept", apply: true })).rejects.toThrow(
      /nothing moved/
    );
    await expect(y.asShared("token:static").moveNamespace({ from: "a", to: "z" })).rejects.toThrow(
      /forbidden_namespace/
    );
    expect(await loads(y, "a")).toEqual(["personal:x"]);
  });

  it("keeps a no to sharing when the namespace that said it is renamed", async () => {
    const y = inMemory();
    const source = await note(y, "team/a", "the idea");
    const candidate = await note(y, "common", "a candidate");
    for (const [namespace, answer] of [
      ["team/a", "no"],
      ["team/b", "yes"],
    ])
      await y.annotate({ memoryId: candidate.memoryId, data: { consent: { namespace, answer } } });
    await y.moveNamespace({ from: "team/a", to: "crew/a", apply: true });
    expect((await y.find(candidate.memoryId))?.consent).toMatchObject({ "crew/a": "no" });
    expect((await y.find(source.memoryId))?.namespace).toBe("crew/a");
    const count = (await y.records({ includeTombstoned: true })).length;
    await y.moveNamespace({ from: "team/a", to: "crew/a", apply: true });
    expect(await y.records({ includeTombstoned: true })).toHaveLength(count);
  });
});

/** A brief holding one item, and one the owner took out. */
async function brief(y: Ynm, namespace: string, level = "personal") {
  const source = await note(y, namespace, `source of ${level}`, level);
  const sources = [source.memoryId];
  return y.remember({
    type: "reflective",
    level,
    namespace,
    content: "- kept",
    subject: briefSubject(namespace),
    summary: briefSummary(namespace),
    dataSchema: BRIEF_DATA_SCHEMA,
    data: {
      items: [{ text: `kept ${level}`, kind: "rule", rank: 1, sources }],
      corrections: [{ action: "remove", sources, at: "2027-01-01T00:00:00.000Z", was: "gone" }],
    },
  });
}

/** The namespace's briefs as every reader of one finds them, with what the owner corrected. */
async function briefs(y: Ynm, namespace: string) {
  const held = (await y.list({ namespace })).filter((m) => m.namespace === namespace && isBrief(m));
  const listed = await briefCorrect(y, { action: "list", namespace });
  expect(listed.briefs).toHaveLength(held.length);
  return held
    .map((m) => {
      const data = m.current.data as {
        items: Array<{ text: string }>;
        corrections: Array<{ was?: string }>;
      };
      expect(m.subject).toBe(briefSubject(namespace));
      expect(m.current.summary).toBe(briefSummary(namespace));
      return [...data.items.map((i) => i.text), ...data.corrections.map((c) => `-${c.was}`)];
    })
    .sort();
}

describe("a moved namespace's brief (ADR-020)", () => {
  it("is found under the new name with its corrections, sub-namespaces too, and again on a re-run", async () => {
    const y = inMemory();
    await brief(y, "seat/al");
    await brief(y, "seat/al", "distributed");
    await brief(y, "seat/al/x");
    const before = await briefs(y, "seat/al");
    expect(before).toHaveLength(2);

    for (let run = 0; run < 2; run++) {
      await y.moveNamespace({ from: "seat/al", to: "w/seat/al", apply: true });
      expect(await briefs(y, "w/seat/al")).toEqual(before);
      expect(await briefs(y, "w/seat/al/x")).toEqual([["kept personal", "-gone"]]);
    }
    const block = (await y.context({ namespace: ["w/seat/al"] })).markdown;
    expect(block).toContain("kept personal");
  });

  it("follows when another clone rewrote or first wrote it under the old name", async () => {
    const remote = await createBare();
    const [a, b] = [await clone(remote), await clone(remote)];
    const anchor = await rootCommit(a);
    const at = async (repo: string) =>
      open(
        new MemoryLog("personal", "personal"),
        new GitNotesLog("project", "distributed", { repo, anchor })
      );
    const [one, two] = [await at(a), await at(b)];
    await brief(one, "old", "distributed");
    await one.sync();
    await two.sync();

    // The second clone corrects the brief, and writes another, before it hears of the move.
    const [shared] = (await briefCorrect(two, { action: "list", namespace: "old" })).briefs;
    await briefCorrect(two, {
      action: "rewrite",
      namespace: "old",
      item: shared?.items[0]?.id as string,
      text: "corrected there",
      reason: "no",
    });
    await brief(two, "old/x", "distributed");
    await one.moveNamespace({ from: "old", to: "new", apply: true });
    await one.sync();
    await two.sync();
    await one.sync();
    for (const y of [one, two])
      expect(await briefs(y, "new")).toEqual([["corrected there", "-gone", "-kept distributed"]]);

    await two.moveNamespace({ from: "old", to: "new", apply: true });
    await two.sync();
    await one.sync();
    expect(await briefs(one, "new/x")).toEqual([["kept distributed", "-gone"]]);
  });
});

/** A made-up record; `n` spreads ids and times across two months. */
function made(n: number, level: MemoryRecord["level"], over: Partial<MemoryRecord>): MemoryRecord {
  const at = Date.parse("2026-08-01T00:00:00.000Z") + n * 1_500_000;
  const id = ulid(at);
  return {
    v: 1,
    id,
    memoryId: id,
    op: "create",
    type: n % 5 === 0 ? "episodic" : "semantic",
    level,
    namespace: `seat/s${n % 20}`,
    tags: [`t${n % 3}`],
    links: [],
    content: `note ${n}, naïve ✓`,
    recordedAt: new Date(at).toISOString(),
    provenance: { actor: "test" },
    ...over,
  };
}

/** 1,650 memories for a level: some pinned, edited, forgotten, and linked to the one before. */
function madeStore(level: MemoryRecord["level"]): MemoryRecord[] {
  const out: MemoryRecord[] = [];
  let previous: MemoryRecord | undefined;
  for (let n = 0; n < 1650; n++) {
    const first = made(n * 2, level, {
      ...(n % 11 === 0 ? { pinned: true } : {}),
      ...(previous ? { links: [{ rel: "about", to: previous.memoryId }] } : {}),
    });
    out.push(first);
    const edit = {
      memoryId: first.memoryId,
      namespace: first.namespace,
      type: first.type,
    };
    if (n % 7 === 0)
      out.push(
        made(n * 2 + 1, level, {
          ...edit,
          op: "supersede",
          links: [{ rel: "supersedes", to: first.id }],
        })
      );
    else if (n % 13 === 0) out.push(made(n * 2 + 1, level, { ...edit, op: "tombstone" }));
    previous = first;
  }
  return out;
}

const renamed = (ns: string) => ns.replace(/^seat\//, "wheelhouse/w/seat/");

describe("a store of 3,300 memories, in both git stores", () => {
  it("loses no record, id, history, pin or link", async () => {
    const personalRepo = await createBare();
    const projectRepo = await clone(await createBare());
    const personal = new GitNotesLog("personal", "personal", {
      repo: personalRepo,
      anchor: await rootCommit(personalRepo),
    });
    const project = new GitNotesLog("project", "distributed", {
      repo: projectRepo,
      anchor: await rootCommit(projectRepo),
    });
    await personal.append(madeStore("personal"));
    await project.append(madeStore("distributed"));
    const y = open(personal, project);
    const snapshot = async () => {
      const records = (await y.records({ includeTombstoned: true })).sort((a, b) =>
        `${a.mount}${a.id}`.localeCompare(`${b.mount}${b.id}`)
      );
      const memories = (await y.list({ includeTombstoned: true })).sort((a, b) =>
        `${a.mount}${a.memoryId}`.localeCompare(`${b.mount}${b.memoryId}`)
      );
      return {
        records,
        memories: memories.map((m) => ({
          id: m.memoryId,
          mount: m.mount,
          namespace: m.namespace,
          versions: m.versions,
          current: m.current.id,
          pinned: m.pinned,
          links: m.links,
          tombstoned: m.tombstoned,
        })),
      };
    };
    const before = await snapshot();
    expect(before.memories).toHaveLength(3300);

    const report = await y.moveNamespace({ from: "seat", to: "wheelhouse/w/seat", apply: true });
    expect(report.mounts.map((m) => m.memories)).toEqual([1650, 1650]);

    const after = await snapshot();
    expect(after.records).toEqual(
      before.records.map((r) => ({ ...r, namespace: renamed(r.namespace) }))
    );
    expect(after.memories).toEqual(
      before.memories.map((m) => ({ ...m, namespace: renamed(m.namespace) }))
    );
    expect(await y.list({ namespace: "seat", includeTombstoned: true })).toEqual([]);
  }, 180_000);
});

describe("a move and a sync (ADR-020)", () => {
  it("stays moved, and takes along an edit another clone made under the old name", async () => {
    const remote = await createBare();
    const [a, b] = [await clone(remote), await clone(remote)];
    const anchor = await rootCommit(a);
    const at = async (repo: string) =>
      open(
        new MemoryLog("personal", "personal"),
        new GitNotesLog("project", "distributed", { repo, anchor })
      );
    const [one, two] = [await at(a), await at(b)];
    const shared = await note(one, "old", "v1", "distributed");
    await one.sync();
    await two.sync();

    // The second clone edits and adds under the old name, before it hears of the move.
    await two.supersede({ memoryId: shared.memoryId, content: "v2" });
    await note(two, "old", "written after", "distributed");
    await one.moveNamespace({ from: "old", to: "new", apply: true });
    await one.sync();
    expect(await loads(one, "old")).toEqual([]);
    await two.sync();
    await one.sync();

    for (const y of [one, two]) {
      expect(await loads(y, "new")).toEqual(["distributed:v2"]);
      expect((await y.find(shared.memoryId))?.versions).toBe(2);
      // A note first written under the old name stays, for the move to be run again.
      expect(await loads(y, "old")).toEqual(["distributed:written after"]);
    }
    await two.moveNamespace({ from: "old", to: "new", apply: true });
    await two.sync();
    await one.sync();
    expect(await loads(one, "new")).toEqual(["distributed:v2", "distributed:written after"]);
    expect(await loads(one, "old")).toEqual([]);
  });
});

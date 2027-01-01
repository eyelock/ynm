import { MemoryLog } from "@ynm/store";
import { DEFAULT_REDACTION } from "./config.js";
import { sessionStartHook } from "./hooks/index.js";
import { IndexManager } from "./indexing.js";
import type { Mount } from "./mounts.js";
import type { SessionSettings } from "./session-settings.js";
import { Ynm } from "./ynm.js";

/** One personal store, opened from two projects, each with its own store (ADR-022). */
function twoProjects(settings: SessionSettings = {}) {
  const personal = new MemoryLog("p", "personal");
  const open = (project: string) => {
    const mounts: Mount[] = [
      { id: "personal", level: "personal", location: "mem", log: personal },
      {
        id: "project",
        level: "distributed",
        location: "mem",
        log: new MemoryLog(project, "distributed"),
      },
    ];
    return new Ynm({
      mounts,
      actor: "user:u",
      userId: "u",
      redaction: DEFAULT_REDACTION,
      index: new IndexManager("memory", { fileFor: () => ":memory:" }),
      settings,
    });
  };
  return { one: open("one"), two: open("two") };
}

async function seeded(settings?: SessionSettings) {
  const { one, two } = twoProjects(settings);
  const save = (y: Ynm, content: string, extra: Record<string, unknown> = {}) =>
    y.remember({ type: "semantic", content, ...extra });
  await save(one, "codeword walrus mine", { namespace: "user/u" });
  await save(one, "codeword heron project one", { level: "distributed" });
  await save(two, "codeword otter project two", { level: "distributed" });
  // Personal notes filed elsewhere: opened by every project, so loaded only when asked.
  await save(one, "codeword badger filed elsewhere", { namespace: "team/a" });
  await save(one, "codeword ferret another user", { namespace: "user/other" });
  await save(one, "codeword stoat user prefix", { namespace: "user/uu" });
  return { one, two };
}

const words = (text: string) =>
  ["walrus", "heron", "otter", "badger", "ferret", "stoat"].filter((w) => text.includes(w));

const recalled = async (y: Ynm, q: Record<string, unknown> = {}) =>
  words((await y.recall({ limit: 50, ...q })).map((h) => h.content).join(" "));

describe("a load with nothing named and no setting (ADR-022)", () => {
  it("recall reads the user's own and this project's notes, and no other", async () => {
    const { one, two } = await seeded();
    expect(await recalled(one)).toEqual(["walrus", "heron"]);
    expect(await recalled(two)).toEqual(["walrus", "otter"]);
    expect(await recalled(one, { text: "codeword" })).toEqual(["walrus", "heron"]);
  });

  it("the context block, unsized or sized, does the same, pinned notes included", async () => {
    const { one } = await seeded();
    const hidden = await one.remember({
      type: "semantic",
      content: "codeword badger pinned",
      namespace: "team/a",
    });
    await one.pin(hidden.memoryId);
    expect(words((await one.context({})).markdown)).toEqual(["walrus", "heron"]);
    const sized = await one.context({ size: "small" });
    expect(words(sized.markdown)).toEqual(["walrus", "heron"]);
    // What is out of scope is not counted as left out either.
    expect(sized.leftOut).toBe(0);
  });

  it("the session-start hook does the same", async () => {
    const { one } = await seeded();
    const out = await sessionStartHook(one, {});
    expect(words(JSON.stringify(out))).toEqual(["walrus", "heron"]);
  });

  it("loads personal notes filed elsewhere when named, or with everywhere", async () => {
    const { one } = await seeded();
    expect(await recalled(one, { namespace: "team/a" })).toEqual(["badger"]);
    const all = ["walrus", "heron", "badger", "ferret", "stoat"];
    expect((await recalled(one, { everywhere: true })).sort()).toEqual([...all].sort());
    expect(words((await one.context({ everywhere: true })).markdown).sort()).toEqual(
      [...all].sort()
    );
    const hook = await sessionStartHook(one, {}, undefined, "large", undefined, true);
    expect(words(JSON.stringify(hook)).sort()).toEqual([...all].sort());
  });

  it("everywhere reaches past the load setting, and refuses a named namespace", async () => {
    const { one } = await seeded({ contextNamespaces: "team/a" });
    expect(await recalled(one)).toEqual(["badger"]);
    expect(await recalled(one, { everywhere: true })).toContain("walrus");
    await expect(one.recall({ everywhere: true, namespace: "team/a" })).rejects.toThrow(/not both/);
    await expect(one.context({ everywhere: true, namespace: "team/a" })).rejects.toThrow(
      /not both/
    );
  });

  it("a hosted store's signed-in person takes only their own from a personal mount", async () => {
    const { one } = await seeded();
    await one.remember({ type: "semantic", content: "codeword ferret ada", namespace: "user/ada" });
    const hits = await one.as({ person: "ada" }).recall({ limit: 50 });
    expect(hits.filter((h) => h.level === "personal").map((h) => h.namespace)).toEqual([
      "user/ada",
    ]);
  });
});

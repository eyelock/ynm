import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTEXT_SIZES, type ContextSize } from "@ynm/model";
import {
  cli,
  closeServers,
  LOAD_ROUTES,
  type LoadRoute,
  load,
  personalStore,
  project,
  type Route,
  SAVE_ROUTES,
  type SaveRoute,
  type Session,
  save,
  tmp,
  worktreeOf,
} from "../../test/routes.js";

/**
 * The isolation matrix (ynm #338): each session loads and saves only its own memory. Every case
 * names every route; a cell that cannot apply is a written reason, shown as a skipped test.
 * `cells` checks the names when the tests run (test files are not type-checked): a route with no
 * cell, or a cell for no route, is a failing test.
 */
type Cells = Record<Route, (() => Promise<void>) | string>;

function cells(given: Cells): void {
  const routes: readonly string[] = [...LOAD_ROUTES, ...SAVE_ROUTES];
  for (const name of Object.keys(given))
    if (!routes.includes(name)) it(name, () => expect.fail(`a cell for no route: ${name}`));
  for (const route of [...LOAD_ROUTES, ...SAVE_ROUTES]) {
    const cell = given[route];
    // An empty reason is no reason, so it counts as no cell.
    if (!cell) it(route, () => expect.fail(`no cell for ${route}`));
    else if (typeof cell === "string") it.skip(`${route}: ${cell}`, () => {});
    else it(route, cell);
  }
}

const loads = (cell: (route: LoadRoute) => Promise<void>) =>
  Object.fromEntries(LOAD_ROUTES.map((r) => [r, () => cell(r)])) as Record<
    LoadRoute,
    () => Promise<void>
  >;
const saves = (cell: (route: SaveRoute) => Promise<void>) =>
  Object.fromEntries(SAVE_ROUTES.map((r) => [r, () => cell(r)])) as Record<
    SaveRoute,
    () => Promise<void>
  >;
const noSaves = (reason: string): Record<SaveRoute, string> => ({
  memory_remember: reason,
  remember: reason,
});

/** A session's settings: where it saves, and what it loads when nothing is named. */
const settings = (saveTo: string, ...loadList: string[]): NodeJS.ProcessEnv => ({
  YNM_NAMESPACE: saveTo,
  YNM_CONTEXT_NAMESPACES: (loadList.length ? loadList : [saveTo]).join(","),
});

function expectOnly(text: string, present: string[], absent: string[]): void {
  for (const word of present) expect(text, `should load ${word}`).toContain(word);
  for (const word of absent) expect(text, `should not load ${word}`).not.toContain(word);
}

afterAll(closeServers);

describe("1. two projects, one personal store", () => {
  const store = personalStore();
  const of = (name: string): Session => ({
    cwd: project(),
    env: { ...store, ...settings(`project/${name}`, `project/${name}`, "common", "@me") },
  });
  const a = of("a");
  const b = of("b");
  const word = (name: string) => [
    `${name}-personal`,
    `${name}-pinned`,
    `${name}-shared`,
    `${name}-common`,
  ];

  beforeAll(async () => {
    for (const [name, s] of [
      ["alpha", a],
      ["bravo", b],
    ] as const) {
      await save("remember", s, `codeword ${name}-personal`);
      await save("remember", s, `codeword ${name}-pinned`, { pinned: true });
      await save("remember", s, `codeword ${name}-shared`, { level: "distributed" });
      await save("remember", s, `codeword ${name}-common`, {
        level: "distributed",
        namespace: "common",
      });
    }
    await save("remember", a, "codeword everywhere-mine", { namespace: "@me" });
  }, 120_000);

  cells({
    ...loads(async (route) => {
      expectOnly(await load(route, a), [...word("alpha"), "everywhere-mine"], word("bravo"));
      expectOnly(await load(route, b), [...word("bravo"), "everywhere-mine"], word("alpha"));
    }),
    ...saves(async (route) => {
      await save(route, a, `codeword ${route}-kept`);
      await save(route, a, `codeword ${route}-team`, { level: "distributed" });
      await save(route, a, `codeword ${route}-own`, { namespace: "@me" });
      expectOnly(await load("recall", a), [`${route}-kept`, `${route}-team`], []);
      expectOnly(await load("recall", b), [`${route}-own`], [`${route}-kept`, `${route}-team`]);
    }),
  });
});

describe("2. two groups with a member of the same name, one personal store", () => {
  const store = personalStore();
  const cwd = tmp("ynm-iso-two-groups-");
  const of = (group: string): Session => ({
    cwd,
    env: {
      ...store,
      ...settings(`team/${group}/sam`, `team/${group}/sam`, `team/${group}/shared`),
    },
  });
  const red = of("red");
  const blue = of("blue");
  const word = (g: string) => [`${g}-note`, `${g}-pinned`, `${g}-group`];

  beforeAll(async () => {
    for (const [g, s] of [
      ["red", red],
      ["blue", blue],
    ] as const) {
      await save("remember", s, `codeword ${g}-note`);
      await save("remember", s, `codeword ${g}-pinned`, { pinned: true });
      await save("remember", s, `codeword ${g}-group`, { namespace: `team/${g}/shared` });
    }
    // A name that starts the same is another member.
    await save("remember", red, "codeword longer-name", {
      namespace: "team/red/sam-two",
      pinned: true,
    });
  }, 120_000);

  cells({
    ...loads(async (route) => {
      expectOnly(await load(route, red), word("red"), [...word("blue"), "longer-name"]);
      expectOnly(await load(route, blue), word("blue"), [...word("red"), "longer-name"]);
    }),
    ...saves(async (route) => {
      expect(await save(route, red, `codeword ${route}-from-red`)).toBe("team/red/sam");
      expectOnly(await load("recall", red), [`${route}-from-red`], []);
      expectOnly(await load("recall", blue), [], [`${route}-from-red`]);
    }),
  });
});

describe("3. two sessions in one project with different settings", () => {
  const store = personalStore();
  const cwd = project();
  const of = (name: string): Session => ({
    cwd,
    env: { ...store, ...settings(`team/${name}`) },
  });
  const x = of("x");
  const y = of("y");
  const word = (n: string) => [`${n}-note`, `${n}-pinned`, `${n}-shared`, `${n}-held`];

  beforeAll(async () => {
    for (const [n, s] of [
      ["xray", x],
      ["yankee", y],
    ] as const) {
      await save("remember", s, `codeword ${n}-note`);
      await save("remember", s, `codeword ${n}-pinned`, { pinned: true });
      await save("remember", s, `codeword ${n}-shared`, { level: "distributed" });
      await save("remember", s, `codeword ${n}-held`, { level: "distributed", pinned: true });
    }
  }, 120_000);

  cells({
    ...loads(async (route) => {
      expectOnly(await load(route, x), word("xray"), word("yankee"));
      expectOnly(await load(route, y), word("yankee"), word("xray"));
    }),
    ...saves(async (route) => {
      expect(await save(route, x, `codeword ${route}-x-saved`)).toBe("team/x");
      expect(await save(route, y, `codeword ${route}-y-saved`)).toBe("team/y");
      expectOnly(await load("recall", x), [`${route}-x-saved`], [`${route}-y-saved`]);
      expectOnly(await load("recall", y), [`${route}-y-saved`], [`${route}-x-saved`]);
    }),
  });
});

describe("4. loading a shared namespace never brings in a private one", () => {
  const store = personalStore();
  const cwd = project();
  const plain: Session = { cwd, env: store };
  const shared: Session = {
    cwd,
    env: { ...store, YNM_CONTEXT_NAMESPACES: "team/shared" },
  };
  const hidden = ["private-note", "private-pinned", "private-team", "own-note"];

  beforeAll(async () => {
    const at = (namespace: string) => ({ namespace });
    await save("remember", plain, "codeword open-note", at("team/shared"));
    await save("remember", plain, "codeword open-team", {
      ...at("team/shared"),
      level: "distributed",
    });
    await save("remember", plain, "codeword private-note", at("team/sam"));
    await save("remember", plain, "codeword private-pinned", { ...at("team/sam"), pinned: true });
    await save("remember", plain, "codeword private-team", {
      ...at("team/sam"),
      level: "distributed",
      pinned: true,
    });
    await save("remember", plain, "codeword own-note", { namespace: "@me", pinned: true });
  }, 120_000);

  cells({
    ...loads(async (route) => {
      const present = ["open-note", "open-team"];
      expectOnly(await load(route, shared), present, hidden);
      expectOnly(await load(route, plain, { namespace: ["team/shared"] }), present, hidden);
    }),
    ...noSaves("a save loads nothing"),
  });
});

describe("5. no settings: the safe default", () => {
  const store = personalStore();
  const here: Session = { cwd: project(), env: store };
  const there: Session = { cwd: project(), env: store };
  const filed = ["elsewhere-note", "elsewhere-pinned"];

  beforeAll(async () => {
    await save("remember", here, "codeword own-note");
    await save("remember", here, "codeword project-note", {
      level: "distributed",
      namespace: "team/filed",
      pinned: true,
    });
    await save("remember", there, "codeword elsewhere-note", { namespace: "team/filed" });
    await save("remember", there, "codeword elsewhere-pinned", {
      namespace: "user/grace",
      pinned: true,
    });
  }, 60_000);

  cells({
    ...loads(async (route) => {
      expectOnly(await load(route, here), ["own-note", "project-note"], filed);
      expectOnly(await load(route, there), ["own-note"], [...filed, "project-note"]);
    }),
    ...saves(async (route) => {
      expect(await save(route, here, `codeword ${route}-mine`)).toBe("user/tester");
      const shared = { level: "distributed" } as const;
      expect(await save(route, here, `codeword ${route}-ours`, shared)).toBe("common");
      expectOnly(await load("recall", here), [`${route}-mine`, `${route}-ours`], []);
      expectOnly(await load("recall", there), [`${route}-mine`], [`${route}-ours`]);
    }),
  });
});

describe("6. a named namespace wins over the setting", () => {
  const store = personalStore();
  const s: Session = { cwd: project(), env: { ...store, ...settings("team/set") } };

  beforeAll(async () => {
    await save("remember", s, "codeword from-setting", { pinned: true });
    await save("remember", s, "codeword from-name", { namespace: "team/named", pinned: true });
  }, 60_000);

  cells({
    ...loads(async (route) => {
      const text = await load(route, s, { namespace: ["team/named"] });
      expectOnly(text, ["from-name"], ["from-setting"]);
    }),
    ...saves(async (route) => {
      const used = await save(route, s, `codeword ${route}-elsewhere`, {
        namespace: "team/named",
      });
      expect(used).toBe("team/named");
      expectOnly(await load("recall", s), [], [`${route}-elsewhere`]);
    }),
  });
});

describe("7. each block size holds own and shared notes, no others", () => {
  const store = personalStore();
  const cwd = tmp("ynm-iso-sizes-");
  const s: Session = {
    cwd,
    env: { ...store, ...settings("team/own", "team/own", "team/shared=15%") },
  };
  // More of its own than the largest size holds, a few shared, and many that are neither.
  const OWN = 60;
  const SHARED = 20;

  beforeAll(() => {
    let n = 0;
    const record = (namespace: string, word: string, pinned = false) => {
      const id = `01J${String(++n).padStart(23, "0")}`;
      const content = `${word} ${String(n).padStart(3, "0")} ${"x".repeat(230)}`;
      return JSON.stringify({
        v: 1,
        id,
        memoryId: id,
        op: "create",
        type: "semantic",
        level: "personal",
        namespace,
        tags: [],
        content,
        summary: content,
        pinned,
        importance: 0.5,
        confidence: 1,
        recordedAt: "2026-01-01T00:00:00.000Z",
        provenance: { actor: "user:tester" },
        links: [],
      });
    };
    const records = [
      ...Array.from({ length: OWN }, () => record("team/own", "mine")),
      ...Array.from({ length: SHARED }, () => record("team/shared", "ours")),
      ...Array.from({ length: 30 }, (_, i) => record("team/other", "theirs", i < 5)),
      record("user/tester", "unlisted", true),
    ];
    expect(cli(s, ["import"], records.join("\n"))).toContain(`imported ${n} record(s)`);
  }, 60_000);

  const holds = async (route: LoadRoute) => {
    for (const [size, chars] of Object.entries(CONTEXT_SIZES) as [ContextSize, number][]) {
      const text = await load(route, s, { size });
      const block = `${text.slice(text.indexOf("## Memory")).trimEnd()}\n`;
      const lines = block.trimEnd().split("\n");
      const items = lines.filter((l) => l.startsWith("- "));
      const count = (word: string) => items.filter((l) => l.includes(` ${word} `)).length;
      expect(count("mine"), `${size}: own`).toBeGreaterThan(0);
      expect(count("ours"), `${size}: shared`).toBeGreaterThan(0);
      expect(count("mine") + count("ours"), `${size}: no others`).toBe(items.length);
      // A few percent over a size passes.
      expect(block.length, size).toBeLessThanOrEqual(chars * 1.05);
      expect(lines.at(-1), size).toBe(
        `${OWN + SHARED - items.length} memories left out; \`ynm recall --text "<words>"\` finds them.`
      );
    }
  };
  const unsized = "a recall is bounded by --limit, not by a block size";

  cells({
    hook: () => holds("hook"),
    context: () => holds("context"),
    memory_context: () => holds("memory_context"),
    memory_recall: unsized,
    recall: unsized,
    ...noSaves("a save has no block"),
  });
});

describe("8. started in a worktree, in another repository and outside any", () => {
  const store = personalStore();
  const repo = project();
  const env = { ...store, ...settings("project/p") };
  const main: Session = { cwd: repo, env };
  const worktree: Session = { cwd: worktreeOf(repo), env };
  const other: Session = { cwd: project(), env };
  const outside: Session = { cwd: tmp("ynm-iso-outside-"), env };

  beforeAll(async () => {
    await save("remember", main, "codeword kept-personal");
    await save("remember", main, "codeword repo-shared", { level: "distributed", pinned: true });
    await save("remember", other, "codeword other-shared", { level: "distributed", pinned: true });
    await save("remember", main, "codeword unlisted-note", {
      namespace: "project/unlisted",
      pinned: true,
    });
  }, 120_000);

  cells({
    ...loads(async (route) => {
      expectOnly(
        await load(route, worktree),
        ["kept-personal", "repo-shared"],
        ["other-shared", "unlisted-note"]
      );
      expectOnly(
        await load(route, other),
        ["kept-personal", "other-shared"],
        ["repo-shared", "unlisted-note"]
      );
      expectOnly(
        await load(route, outside),
        ["kept-personal"],
        ["repo-shared", "other-shared", "unlisted-note"]
      );
    }),
    ...saves(async (route) => {
      const shared = { level: "distributed" } as const;
      await save(route, worktree, `codeword ${route}-from-worktree`, shared);
      await save(route, other, `codeword ${route}-from-other`, shared);
      // Outside any repository there is no project store to share into.
      await expect(save(route, outside, `codeword ${route}-lost`, shared)).rejects.toThrow();
      expect(await save(route, outside, `codeword ${route}-from-outside`)).toBe("project/p");
      expectOnly(
        await load("recall", main),
        [`${route}-from-worktree`, `${route}-from-outside`],
        [`${route}-from-other`, `${route}-lost`]
      );
      expectOnly(
        await load("recall", other),
        [`${route}-from-other`],
        [`${route}-from-worktree`, `${route}-lost`]
      );
    }),
  });
});

describe("9. a child process with its own settings never uses its parent's", () => {
  const store = personalStore();
  const cwd = tmp("ynm-iso-child-");
  const parentSettings = settings("team/parent");
  const parent: Session = { cwd, env: { ...store, ...parentSettings } };
  // The child inherits the parent's environment and sets its own over it.
  const child: Session = { cwd, env: { ...parent.env, ...settings("team/child") } };

  beforeAll(async () => {
    await save("remember", parent, "codeword parent-note", { pinned: true });
    await save("remember", child, "codeword child-note", { pinned: true });
    // The parent's settings are also in the user's env file, which every process reads.
    writeFileSync(
      join(store.YNM_HOME as string, "env"),
      Object.entries(parentSettings)
        .map(([k, v]) => `${k}=${v}\n`)
        .join("")
    );
  }, 60_000);

  cells({
    ...loads(async (route) => {
      expectOnly(await load(route, child), ["child-note"], ["parent-note"]);
    }),
    ...saves(async (route) => {
      expect(await save(route, child, `codeword ${route}-by-child`)).toBe("team/child");
      expectOnly(await load("recall", parent), [], [`${route}-by-child`]);
    }),
  });
});

describe("10. two people's user/ notes in one shared store", () => {
  const repo = project();
  const person = (name: string): Session => ({
    cwd: repo,
    env: { ...personalStore(), YNM_USER: name, ...settings("@me") },
  });
  const ada = person("ada");
  const ben = person("ben");
  const shared = { level: "distributed" } as const;

  beforeAll(async () => {
    await save("remember", ada, "codeword ada-note", shared);
    await save("remember", ada, "codeword ada-pinned", { ...shared, pinned: true });
    await save("remember", ben, "codeword ben-note", shared);
    await save("remember", ben, "codeword ben-pinned", { ...shared, pinned: true });
  }, 60_000);

  const ofAda = ["ada-note", "ada-pinned"];
  const ofBen = ["ben-note", "ben-pinned"];

  cells({
    ...loads(async (route) => {
      expectOnly(await load(route, ada), ofAda, ofBen);
      expectOnly(await load(route, ben), ofBen, ofAda);
    }),
    ...saves(async (route) => {
      expect(await save(route, ada, `codeword ${route}-ada`, shared)).toBe("user/ada");
      expect(await save(route, ben, `codeword ${route}-ben`, shared)).toBe("user/ben");
      expectOnly(await load("recall", ada), [`${route}-ada`], [`${route}-ben`]);
    }),
  });

  const unnamed: Session = { cwd: repo, env: { ...ada.env, YNM_CONTEXT_NAMESPACES: undefined } };

  describe("named as @me", () => {
    cells({
      ...loads(async (route) => {
        expectOnly(await load(route, unnamed, { namespace: ["@me"] }), ofAda, ofBen);
      }),
      ...saves(async (route) => {
        const used = await save(route, ada, `codeword ${route}-spelt`, {
          ...shared,
          namespace: "@me",
        });
        expect(used).toBe("user/ada");
      }),
    });
  });

  it("user/@me, which is not a spelling of @me, never loads another person's notes", async () => {
    for (const route of LOAD_ROUTES) {
      // Refusing the name or finding nothing both pass: only what comes back is checked.
      const text = await load(route, unnamed, { namespace: ["user/@me"] }).catch(String);
      for (const word of ofBen)
        expect(text, `${route} should not load ${word}`).not.toContain(word);
    }
  }, 60_000);
});

describe("installing again over a start hook the user changed (ynm #340)", () => {
  it("adds no second hook, so a session still starts with only what the changed one loads", async () => {
    const cwd = project();
    const s: Session = { cwd, env: { ...personalStore(), HOME: tmp("ynm-iso-user-") } };
    await save("remember", s, "codeword kept-note", { namespace: "team/own", pinned: true });
    await save("remember", s, "codeword unlisted-note", { pinned: true });
    const file = join(cwd, ".claude", "settings.local.json");
    mkdirSync(join(cwd, ".claude"));
    const changed = "ynm hook session-start --namespace team/own";
    const group = { hooks: [{ type: "command", command: changed }] };
    writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [group] } }));

    cli(s, ["client", "install", "claude-code"]);

    const installed = JSON.parse(readFileSync(file, "utf8")) as {
      hooks: { SessionStart: (typeof group)[] };
    };
    // What the client would do: run every start hook and take all they print.
    const loaded = installed.hooks.SessionStart.flatMap((g) => g.hooks)
      .map((h) => cli(s, h.command.split(" ").slice(1), JSON.stringify({ cwd })))
      .join("\n");
    expectOnly(loaded, ["kept-note"], ["unlisted-note"]);
  }, 60_000);
});

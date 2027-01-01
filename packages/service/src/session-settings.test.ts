import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryLog } from "@ynm/store";
import { claudeCode } from "./clients/claude-code.js";
import { applyChanges, changeIsNoop } from "./clients/index.js";
import type { ClientAdapter, InstallTarget } from "./clients/types.js";
import { ynh } from "./clients/ynh.js";
import { DEFAULT_REDACTION } from "./config.js";
import { REMEMBER_NUDGE, rememberNudge } from "./hooks/intent.js";
import { IndexManager } from "./indexing.js";
import { passSettingsOn, type SessionSettings, settingsVariables } from "./session-settings.js";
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
    // Each reads the operator's note and what it saved itself; ada's is not the shared caller's
    // to load (ADR-024).
    for (const [i, view] of views.entries()) {
      const saved = await view.remember(note(`caller codeword ${i}`));
      expect(saved.namespace).not.toBe("team/operator");
      expect(await view.recall({})).toHaveLength(2);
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

const tmp = () => mkdtempSync(join(tmpdir(), "ynm-settings-"));
const stdio = { kind: "stdio" as const, command: "ynm", args: ["serve"] };
const settings = { saveNamespace: "team/a", loadNamespaces: ["team/a", "@me=20%"] };
const variables = { YNM_NAMESPACE: "team/a", YNM_CONTEXT_NAMESPACES: "team/a,@me=20%" };

describe("the settings as variables", () => {
  it("are checked, and empty when none was asked for", () => {
    expect(settingsVariables()).toEqual({});
    expect(settingsVariables(settings)).toEqual(variables);
    expect(() => settingsVariables({ saveNamespace: "No Name" })).toThrow(/YNM_NAMESPACE/);
    expect(() => settingsVariables({ loadNamespaces: [" "] })).toThrow(/YNM_CONTEXT_NAMESPACES/);
  });

  it("are passed on to the client's env file only when it has one", () => {
    const file = join(tmp(), "env");
    passSettingsOn(variables);
    expect(existsSync(file)).toBe(false);
    passSettingsOn({ ...variables, CLAUDE_ENV_FILE: file });
    expect(readFileSync(file, "utf8")).toBe(
      "export YNM_NAMESPACE='team/a'\nexport YNM_CONTEXT_NAMESPACES='team/a,@me=20%'\n"
    );
  });

  it.each([
    ["save", { YNM_NAMESPACE: "team/a", YNM_CONTEXT_NAMESPACES: "Bad!" }],
    ["load", { YNM_NAMESPACE: "Bad!", YNM_CONTEXT_NAMESPACES: "team/a" }],
  ])("are passed on each on its own when only the %s one is good", (_, values) => {
    const file = join(tmp(), "env");
    expect(() => passSettingsOn({ ...values, CLAUDE_ENV_FILE: file })).toThrow(/YNM_/);
    expect(readFileSync(file, "utf8")).toBe(
      `export YNM_NAMESPACE='${values.YNM_NAMESPACE}'\nexport YNM_CONTEXT_NAMESPACES='${values.YNM_CONTEXT_NAMESPACES}'\n`
    );
  });

  it("are named in the remember nudge only when they read as a namespace", () => {
    expect(rememberNudge("@me")).toContain("the user's own namespace (@me)");
    expect(rememberNudge("team/a")).toContain("namespace team/a");
    expect(rememberNudge("a b")).toBe(REMEMBER_NUDGE);
  });
});

describe("client installs write the settings", () => {
  const plan = (adapter: ClientAdapter, cwd: string, extra: Partial<InstallTarget> = {}) =>
    adapter.plan({ cwd, home: tmp(), scope: "project", transport: stdio, settings, ...extra });

  it("into Claude Code's settings env", async () => {
    const cwd = tmp();
    await applyChanges(await plan(claudeCode, cwd, { cleanTree: true }));
    const file = join(cwd, ".claude", "settings.local.json");
    expect(JSON.parse(readFileSync(file, "utf8")).env).toEqual(variables);
  });

  it("but never into a settings file git tracks", async () => {
    const cwd = tmp();
    mkdirSync(join(cwd, ".claude"));
    writeFileSync(join(cwd, ".claude", "settings.local.json"), "{}\n");
    const git = (...args: string[]) => execFileSync("git", args, { cwd });
    git("init", "-q");
    git("add", "-f", ".claude/settings.local.json");
    await expect(plan(claudeCode, cwd, { cleanTree: true })).rejects.toThrow(/tracked by git/);
  });

  it("onto a ynh harness's server and hook lines, keeping the user's own", async () => {
    const cwd = tmp();
    mkdirSync(join(cwd, ".agents", "harness"), { recursive: true });
    const file = join(cwd, ".agents", "harness", "plugin.json");
    writeFileSync(
      file,
      JSON.stringify({
        mcp_servers: { ynm: { command: "ynm", args: ["serve"], env: { KEEP: "1" } } },
        hooks: {
          on_session_start: [
            { command: "YNM_NAMESPACE=old ynm hook session-start --memory small" },
            { command: "other" },
          ],
        },
      })
    );
    await applyChanges(await plan(ynh, cwd));
    const m = JSON.parse(readFileSync(file, "utf8"));
    expect(m.mcp_servers.ynm.env).toEqual({ KEEP: "1", ...variables });
    expect(m.hooks.on_session_start.map((h: { command: string }) => h.command)).toEqual([
      "YNM_NAMESPACE=team/a YNM_CONTEXT_NAMESPACES=team/a,@me=20% ynm hook session-start --memory small",
      "other",
    ]);
    // Already there: nothing left to write.
    expect((await plan(ynh, cwd)).filter((c) => !changeIsNoop(c) && c.kind !== "note")).toEqual([]);
  });

  it("and refuses a harness with a hook line they are not sure to reach", async () => {
    const cwd = tmp();
    mkdirSync(join(cwd, ".agents", "harness"), { recursive: true });
    const file = join(cwd, ".agents", "harness", "plugin.json");
    const hooks = {
      on_session_start: [{ command: "cd . && ynm hook session-start" }],
      on_stop: [{ command: "ynm hook stop" }],
    };
    writeFileSync(file, JSON.stringify({ hooks }));
    await expect(plan(ynh, cwd)).rejects.toThrow(
      /nothing was written.*this hook line of .*plugin\.json[\s\S]*on_session_start: "cd \. && ynm/
    );
    writeFileSync(
      file,
      JSON.stringify({ hooks: { ...hooks, on_stop: [{ command: "true; ynm hook stop" }] } })
    );
    await expect(plan(ynh, cwd)).rejects.toThrow(/these hook lines/);
  });

  it("and refuses where there is no harness to write them into", async () => {
    await expect(plan(ynh, tmp())).rejects.toThrow(/no harness manifest/);
  });
});

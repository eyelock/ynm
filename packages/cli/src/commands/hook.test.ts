import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REMEMBER_NUDGE, SESSION_START_PREFIX } from "@ynm/service";
import { testYnmHome, ynm, ynmWith, ynmWithInput } from "../../test/helpers.js";

const hookJson = (o: Record<string, unknown>) => JSON.stringify(o);

/** Every hook run must exit 0 and print exactly one JSON line on stdout. */
function hook(cwd: string, event: string, input: string | undefined) {
  const r = ynmWithInput(cwd, input, "hook", event);
  expect(r.status).toBe(0);
  const lines = r.stdout.trim().split("\n");
  expect(lines).toHaveLength(1);
  return { out: JSON.parse(lines[0] as string) as Record<string, unknown>, stderr: r.stderr };
}

describe("ynm hook", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ynm-hook-"));

  it("session-start returns the context block as additionalContext, prefixed", () => {
    expect(
      ynm(cwd, "remember", "--type", "semantic", "--content", "The user likes to be called Dee")
        .status
    ).toBe(0);
    const { out } = hook(
      cwd,
      "session-start",
      hookJson({
        session_id: "11111111-2222-3333-4444-555555555555",
        cwd,
        hook_event_name: "SessionStart",
        source: "startup",
      })
    );
    const hso = out.hookSpecificOutput as { hookEventName: string; additionalContext: string };
    expect(hso.hookEventName).toBe("SessionStart");
    expect(hso.additionalContext.startsWith(SESSION_START_PREFIX)).toBe(true);
    expect(hso.additionalContext).toContain("called Dee");
  });

  it("context --json lists the hook's memories for the same namespaces and size, with why", () => {
    const dir = mkdtempSync(join(tmpdir(), "ynm-hook-why-"));
    const args = ["--namespace", "project/why", "--memory", "small"];
    expect(
      ynm(
        dir,
        "remember",
        "--type",
        "semantic",
        "--namespace",
        "project/why",
        "--content",
        "Why me"
      ).status
    ).toBe(0);
    const r = ynmWithInput(dir, hookJson({ cwd: dir }), "hook", "session-start", ...args);
    const printed = JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
    const block = JSON.parse(ynm(dir, "context", ...args, "--json").stdout);
    expect(printed.endsWith(block.markdown.trim())).toBe(true);
    expect(block.reasons).toEqual([{ id: block.included[0], reason: "newest" }]);
  });

  it("session-start and context take a size from the flag, the environment, then config", () => {
    const dir = mkdtempSync(join(tmpdir(), "ynm-hook-size-"));
    // Config under .ynm/ is read only inside a repository.
    expect(spawnSync("git", ["init", "-q", dir]).status).toBe(0);
    // One import stores them all: a process a memory made this test slow enough to time out.
    const records = Array.from({ length: 28 }, (_, i) => {
      const n = String(i).padStart(2, "0");
      const id = `01J000000000000000000000${n}`;
      return JSON.stringify({
        v: 1,
        id,
        memoryId: id,
        op: "create",
        type: "semantic",
        level: "personal",
        namespace: "project/sized",
        tags: [],
        content: `${n} ${"x".repeat(420)}`,
        summary: `${n} ${"x".repeat(274)}...`,
        importance: 0.5,
        confidence: 1,
        recordedAt: `2026-01-01T00:00:${n}.000Z`,
        provenance: { actor: "user:tester" },
        links: [],
      });
    });
    const imported = ynmWithInput(dir, records.join("\n"), "import");
    expect(imported.stdout).toContain("imported 28 record(s)");
    const ns = ["--namespace", "project/sized"];
    const input = hookJson({ cwd: dir });
    const block = (env: NodeJS.ProcessEnv, ...args: string[]) => {
      const r = ynmWith(dir, { input, env }, "hook", "session-start", ...ns, ...args);
      expect(r.status).toBe(0);
      const text = (JSON.parse(r.stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
      expect(text).toContain("left out; `ynm recall");
      return { length: text.slice(text.indexOf("## Memory")).length, stderr: r.stderr };
    };
    const near = (length: number, size: number) => {
      expect(length).toBeLessThanOrEqual(size);
      expect(length).toBeGreaterThan(size - 500);
    };
    near(block({}).length, 10_000);
    mkdirSync(join(dir, ".ynm"), { recursive: true });
    writeFileSync(join(dir, ".ynm", "config.local.json"), '{"context":{"size":"small"}}');
    near(block({}).length, 3000);
    near(block({ AGENT_MEMORY_SIZE: "medium" }).length, 6000);
    near(block({ AGENT_MEMORY_SIZE: "medium" }, "--memory", "small").length, 3000);
    near(block({ AGENT_MEMORY_SIZE: "medium" }, "--memory=large").length, 10_000);
    const bad = block({ AGENT_MEMORY_SIZE: "medium" }, "--memory", "huge");
    near(bad.length, 6000);
    expect(bad.stderr).toContain('--memory "huge"');

    const context = ynmWith(dir, { env: { AGENT_MEMORY_SIZE: "medium" } }, "context", ...ns);
    near(context.stdout.trimEnd().length + 1, 6000);
    near(ynm(dir, "context", ...ns, "--memory", "large").stdout.trimEnd().length + 1, 10_000);
    // An explicit token budget stands against a size from config or the environment.
    const tokens = ynm(dir, "context", ...ns, "--budget-tokens", "200");
    expect(tokens.stdout.length).toBeLessThanOrEqual(801);
    expect(ynm(dir, "context", "--memory", "small", "--budget-tokens", "200").status).toBe(2);

    // The old name is not a flag: context refuses it, and a hook answers nothing without failing.
    expect(ynm(dir, "context", "--size", "small").status).not.toBe(0);
    for (const args of [["--size", "small"], ["--size=small"]]) {
      const old = ynmWith(dir, { input }, "hook", "session-start", ...ns, ...args);
      expect(old.status).toBe(0);
      expect(old.stdout).toBe("{}\n");
      expect(old.stderr).toContain("--size");
    }
  });

  it("session-start and context take --namespace more than once", () => {
    const dir = mkdtempSync(join(tmpdir(), "ynm-hook-ns-"));
    for (const [namespace, content] of [
      ["project/one", "Alpha note"],
      ["project/two", "Beta note"],
      ["project/three", "Gamma note"],
    ] as const)
      expect(
        ynm(dir, "remember", "--type", "semantic", "--namespace", namespace, "--content", content)
          .status
      ).toBe(0);
    const flags = ["--namespace", "project/one", "--namespace=project/two=30%"];
    // --cwd after the event is the fast path; a global flag first goes through oclif.
    for (const args of [
      ["hook", "session-start", ...flags],
      ["hook", "session-start", "--cwd", dir, ...flags],
    ]) {
      const r = ynmWithInput(dir, hookJson({ cwd: dir }), ...args);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("Alpha note");
      expect(r.stdout).toContain("Beta note");
      expect(r.stdout).not.toContain("Gamma note");
    }
    const context = ynm(dir, "context", ...flags);
    expect(context.status).toBe(0);
    expect(context.stdout).toContain("Beta note");
    expect(context.stdout).not.toContain("Gamma note");
    expect(ynm(dir, "context", "--namespace", "a=200%").status).toBe(2);
    const bad = ynmWithInput(dir, "{}", "hook", "session-start", "--namespace=");
    expect(bad.stdout.trim()).toBe("{}");
  });

  it("prompt nudges on a remember intent and is silent otherwise", () => {
    const yes = hook(
      cwd,
      "prompt",
      hookJson({ session_id: "s", hook_event_name: "UserPromptSubmit", prompt: "Call me Dee." })
    );
    expect(yes.out).toEqual({
      hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: REMEMBER_NUDGE },
    });
    const no = hook(
      cwd,
      "prompt",
      hookJson({ prompt: "make parse() always return a list", hook_event_name: "UserPromptSubmit" })
    );
    expect(no.out).toEqual({});
  });

  it("stop expires the session's due working memory, idempotently", async () => {
    const session = "stop-test-session";
    const r = ynm(
      cwd,
      "remember",
      "--type",
      "working",
      "--namespace",
      `session/${session}`,
      "--ttl",
      "PT1S",
      "--content",
      "scratch for this turn",
      "--json"
    );
    expect(r.status).toBe(0);
    await new Promise((res) => setTimeout(res, 1100));
    expect(hook(cwd, "stop", hookJson({ session_id: session, cwd })).out).toEqual({});
    const listed = JSON.parse(
      ynm(cwd, "list", "--type", "working", "--namespace", `session/${session}`, "--json").stdout
    ) as unknown[];
    expect(listed).toHaveLength(0);
    expect(existsSync(join(testYnmHome, "hooks", `stop-${session}`))).toBe(true);
    expect(hook(cwd, "stop", hookJson({ session_id: session, cwd })).out).toEqual({});
  });

  it("tolerates empty, non-JSON and unknown input with {} and exit 0", () => {
    for (const event of ["session-start", "prompt", "stop"]) {
      expect(hook(cwd, event, "").out).toBeTypeOf("object");
      expect(hook(cwd, event, "not json").out).toBeTypeOf("object");
    }
    expect(hook(cwd, "prompt", "").out).toEqual({});
    expect(hook(cwd, "stop", "[1,2]").out).toEqual({});
    const unknown = hook(cwd, "bogus", "{}");
    expect(unknown.out).toEqual({});
    expect(unknown.stderr).toMatch(/unknown event/);
    const missing = ynmWithInput(cwd, "{}", "hook");
    expect(missing.status).toBe(0);
    expect(JSON.parse(missing.stdout)).toEqual({});
  });

  it("goes through oclif when the fast path declines, and still answers", () => {
    const viaOclif = ynmWithInput(
      cwd,
      hookJson({ prompt: "Call me Dee." }),
      "hook",
      "--",
      "prompt"
    );
    expect(viaOclif.status).toBe(0);
    expect(JSON.parse(viaOclif.stdout)).toEqual({
      hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: REMEMBER_NUDGE },
    });
    const rejected = ynmWithInput(cwd, "{}", "hook", "prompt", "--bogus");
    expect(rejected.status).toBe(0);
    expect(rejected.stdout.trim()).toBe("{}");
    expect(rejected.stderr).toMatch(/^ynm hook: Nonexistent flag: --bogus/);
  });

  it("stop prunes day-old session stamps", () => {
    const dir = join(testYnmHome, "hooks");
    mkdirSync(dir, { recursive: true });
    const old = join(dir, "stop-ancient");
    writeFileSync(old, "");
    const twoDaysAgo = new Date(Date.now() - 48 * 3600_000);
    utimesSync(old, twoDaysAgo, twoDaysAgo);
    expect(hook(cwd, "stop", hookJson({ session_id: "prune-test", cwd })).out).toEqual({});
    expect(existsSync(old)).toBe(false);
    expect(existsSync(join(dir, "stop-prune-test"))).toBe(true);
  });

  it("stop still answers when it cannot write a stamp", () => {
    const home = mkdtempSync(join(tmpdir(), "ynm-hook-home-"));
    writeFileSync(join(home, "hooks"), "not a directory");
    const r = ynmWith(
      cwd,
      { input: hookJson({ session_id: "s", cwd }), env: { YNM_HOME: home } },
      "hook",
      "stop"
    );
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({});
  });

  it("stop with sync.auto syncs an unpushed write in the background", async () => {
    const root = mkdtempSync(join(tmpdir(), "ynm-hook-autosync-"));
    const git = (dir: string, ...args: string[]) => {
      const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout;
    };
    const remote = join(root, "remote.git");
    const repo = join(root, "repo");
    git(root, "init", "-q", "--bare", "-b", "main", remote);
    git(root, "init", "-q", "-b", "main", repo);
    git(repo, "remote", "add", "origin", remote);
    git(
      repo,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@x",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "first"
    );
    git(repo, "push", "-q", "-u", "origin", "main");
    expect(ynm(repo, "init").status).toBe(0);
    const config = join(repo, ".ynm", "config.json");
    writeFileSync(
      config,
      JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), sync: { auto: true } })
    );
    const remembered = ynm(
      repo,
      "remember",
      "--type",
      "semantic",
      "--level",
      "distributed",
      "--content",
      "Auto-sync carries this to the remote."
    );
    expect(remembered.status).toBe(0);
    const remoteRefs = () => git(remote, "for-each-ref", "refs/notes/ynm/distributed").trim();
    expect(remoteRefs()).toBe("");

    expect(hook(repo, "stop", hookJson({ session_id: "autosync-test", cwd: repo })).out).toEqual(
      {}
    );
    const stamps = readdirSync(join(testYnmHome, "hooks")).filter((f) => f.startsWith("autosync-"));
    expect(stamps.length).toBeGreaterThan(0);
    for (let i = 0; i < 100 && !remoteRefs(); i++) await new Promise((r) => setTimeout(r, 100));
    expect(remoteRefs()).toMatch(/refs\/notes\/ynm\/distributed\//);
  }, 30_000);

  it("an error opening the store says at session start that memory could not be read", () => {
    const home = mkdtempSync(join(tmpdir(), "ynm-hook-home-"));
    writeFileSync(join(home, "config.json"), "{bad");
    const r = ynmWith(cwd, { input: "{}", env: { YNM_HOME: home } }, "hook", "session-start");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Memory couldn't be read at session start");
    expect(r.stderr).toMatch(/^ynm hook: .*JSON/);
  });
});

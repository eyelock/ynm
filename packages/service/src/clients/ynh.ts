import { type Dirent, existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { withVariables } from "./hook-line.js";
import { stringifyLike } from "./json-style.js";
import { OLD_SKILL_NAME, OLD_SKILLS_PATH, SKILL_NAME, SKILLS_PATH, ynmSkill } from "./skill.js";
import type { Change, ClientAdapter, ClientStatus, Detection, InstallTarget } from "./types.js";
import { detectBySignals, runsSameHook } from "./types.js";

/**
 * The harness's name, which ynh also uses for the launcher it writes to `~/.ynh/bin/`. It must
 * not be `ynm`: that launcher would shadow the ynm CLI on a PATH with `~/.ynh/bin` first, so
 * `ynm status` (and the harness's own `ynm serve` and `ynm hook`) would start a vendor session.
 */
export const YNH_HARNESS_NAME = "ynm-agent";
/** The first name it installed under; its launcher shadows the CLI. */
export const YNH_LEGACY_HARNESS_NAME = "ynm";
/** The name it installed under up to v0.6.6; it includes the skill from a path that is gone. */
export const YNH_OLD_HARNESS_NAME = "ynm-memory";

export const YNH_SCHEMA = "https://eyelock.github.io/ynh/schema/plugin.schema.json";

export interface YnhPluginOptions {
  version: string;
  transport: InstallTarget["transport"];
}

import { settingsVariables } from "../session-settings.js";

/**
 * ynh's canonical hook events and the `ynm hook` command each runs (ADR-016). ynh translates
 * them per vendor: on Claude Code and Codex, `on_session_start` is SessionStart,
 * `before_prompt` is UserPromptSubmit and `on_stop` is Stop.
 */
export const YNH_HOOKS = {
  on_session_start: "ynm hook session-start",
  before_prompt: "ynm hook prompt",
  on_stop: "ynm hook stop",
} as const;

/**
 * The environment ynh's worker keeps. ynh filters a worker's environment to the manifest's
 * top-level `env_passthrough` plus a process minimum, so without these the MCP server and hooks
 * lose the settings that choose the store and the person and silently fall back to `~/.ynm`, the
 * user's real personal store. These are the `YNM_*` variables that select the store, the identity
 * or the configuration. Not here: API keys (ynm loads those from `$YNM_HOME/env` itself),
 * `YNM_STORE` (names the bare repository only the container image serves), and the telemetry
 * variables (`OTEL_*`, `YNR_SPOOL`), which change where spans go, not which store is used; ynh
 * supplies `YNR_SPOOL` itself when its telemetry is on.
 */
export const YNH_ENV_PASSTHROUGH = [
  "YNM_HOME",
  "YNM_USER",
  "YNM_ACTOR",
  "YNM_ANCHOR",
  "YNM_REMOTE",
  "YNM_PROVIDER",
  "YNM_PERSONAL_STORE",
  "YNM_INDEX",
  "YNM_MOUNTS",
] as const;

/** Set by ynh in an agent worker's environment (`ynh agent run`); absent in an interactive run. */
export const YNH_WORKER_SIGNAL = "YNH_AGENT_SESSION";

function ynhServer(t: InstallTarget["transport"]): Record<string, unknown> {
  return t.kind === "stdio"
    ? { command: t.command, args: t.args }
    : { url: t.url, ...(t.bearer ? { headers: { Authorization: `Bearer ${t.bearer}` } } : {}) };
}

/** The harness manifest ynh reads; also the checked-in `.agents/harness/plugin.json` (ADR-013). */
export function ynhPlugin(opts: YnhPluginOptions): Record<string, unknown> {
  return {
    $schema: YNH_SCHEMA,
    name: YNH_HARNESS_NAME,
    version: opts.version,
    description: "Your named memory: agent memory in git notes over MCP",
    author: { name: "eyelock", url: "https://github.com/eyelock" },
    keywords: ["memory", "mcp", "git-notes", "agents"],
    default_vendor: "claude",
    includes: [{ ...SKILL_INCLUDE, pick: [...SKILL_INCLUDE.pick] }],
    env_passthrough: [...YNH_ENV_PASSTHROUGH],
    mcp_servers: { ynm: ynhServer(opts.transport) },
    hooks: Object.fromEntries(
      Object.entries(YNH_HOOKS).map(([event, command]) => [event, [{ command }]])
    ),
    profiles: {
      hosted: { mcp_servers: { ynm: { url: "http://localhost:3000/mcp" } } },
    },
    focuses: {
      recall: {
        prompt:
          "Before answering, call memory_recall with the key terms of my question and use what comes back.",
      },
      remember: {
        prompt:
          "Review this conversation and record, with memory_remember, any decision, preference, procedure or gotcha worth keeping. One memory per fact. Then summarise what you stored.",
      },
    },
    sensors: {
      "memory-context": {
        category: "behaviour",
        source: { command: "ynm context" },
        output: { format: "markdown" },
      },
    },
  };
}

/** The skill ynh gets is ynm's one skill (skill.ts), included from `.agents/skills`. */
export const ynhSkill = ynmSkill;

export const YNH_SOURCE = "github.com/eyelock/ynm";

/** ynh's canonical manifest location: `.agents/harness/plugin.json`. */
export const HARNESS_DIR = join(".agents", "harness");
export const canonicalManifestPath = (cwd: string): string => join(cwd, HARNESS_DIR, "plugin.json");
/** The deprecated location ynh still reads as a fallback; ynm never writes it. */
export const LEGACY_HARNESS_DIR = ".ynh-plugin";
export const legacyManifestPath = (cwd: string): string =>
  join(cwd, LEGACY_HARNESS_DIR, "plugin.json");
/** The manifest that is there: the canonical one, else the legacy one; canonical when neither. */
export const harnessManifestPath = (cwd: string): string =>
  !existsSync(canonicalManifestPath(cwd)) && existsSync(legacyManifestPath(cwd))
    ? legacyManifestPath(cwd)
    : canonicalManifestPath(cwd);
/** A copy of the skill in the harness's own `skills/`, under its name now or its old one. */
const harnessSkillCopy = (cwd: string): string | undefined =>
  [SKILL_NAME, OLD_SKILL_NAME]
    .map((name) => join(cwd, "skills", name, "SKILL.md"))
    .find((p) => existsSync(p));

/** Where ynm's ynh harness lives in its repository (`ynh install ... --path`, include `path`). */
export const YNH_PATH = "integrations/ynh";

/**
 * How a harness gets ynm's guidance: an include of the skill from ynm's repository, resolved and
 * kept current by ynh, the same way a harness pulls any other skill. Nothing is copied into the
 * harness's own `skills/`. The path makes `.agents/` the root of the include, so nothing else of
 * ynm's repository (its AGENTS.md, its development harness's sensors) comes with the skill.
 */
export const SKILL_INCLUDE = {
  git: "https://github.com/eyelock/ynm",
  path: SKILLS_PATH,
  pick: [`skills/${SKILL_NAME}`],
} as const;

interface GuidanceInclude {
  path?: string;
  pick: string;
  ref?: string;
  /** It names the skill where it no longer is, with no fixed ref to an older ynm that has it. */
  moved: boolean;
}

/** The minor version of a `v0.x.y` tag; any later major counts as later. Undefined for no tag. */
function tagMinor(ref: string | undefined): number | undefined {
  const v = /^v(\d+)\.(\d+)\.\d+/.exec(ref ?? "");
  if (!v) return undefined;
  return v[1] === "0" ? Number(v[2]) : Number.POSITIVE_INFINITY;
}

/**
 * Whether ynm at `ref` has the old skill under `path`: the repository root in v0.1, `integrations`
 * from v0.2 to v0.6. A commit cannot be checked from here, so it is taken on trust; a branch moves.
 */
function oldSkillAt(path: string | undefined, ref: string | undefined): boolean {
  if (ref !== undefined && /^[0-9a-f]{40}$/.test(ref)) return true;
  const minor = tagMinor(ref);
  if (minor === undefined) return false;
  return path === undefined ? minor === 1 : minor >= 2 && minor <= 6;
}

/** Reads one include entry: undefined unless it brings ynm's skill, from where it is or was. */
function guidanceInclude(entry: unknown): GuidanceInclude | undefined {
  const inc = (entry ?? {}) as { git?: unknown; path?: unknown; pick?: unknown; ref?: unknown };
  if (typeof inc.git !== "string" || !/github\.com\/eyelock\/ynm(\.git)?\/?$/.test(inc.git))
    return undefined;
  const path = typeof inc.path === "string" ? inc.path : undefined;
  const ref = typeof inc.ref === "string" ? inc.ref : undefined;
  const picks = (name: string) => !Array.isArray(inc.pick) || inc.pick.includes(`skills/${name}`);
  // With no path the root is included, and ynh 0.19 and later reads its skills from `.agents/`.
  if ((path === undefined || path === SKILLS_PATH) && picks(SKILL_NAME))
    return { path, ref, pick: `skills/${SKILL_NAME}`, moved: false };
  if ((path === undefined || path === OLD_SKILLS_PATH) && picks(OLD_SKILL_NAME))
    return { path, ref, pick: `skills/${OLD_SKILL_NAME}`, moved: !oldSkillAt(path, ref) };
  return undefined;
}

/** A moved include's other picks, which are the user's own. */
function otherPicks(entry: unknown): unknown[] {
  const pick = (entry as { pick?: unknown }).pick;
  return Array.isArray(pick) ? pick.filter((p) => p !== `skills/${OLD_SKILL_NAME}`) : [];
}

/** ynm's include for a harness; a moved include's pin is kept when that release has the skill. */
function skillInclude(replaced: GuidanceInclude | undefined): Record<string, unknown> {
  const pin = (tagMinor(replaced?.ref) ?? 0) >= 7 ? { ref: replaced?.ref } : {};
  return { ...SKILL_INCLUDE, pick: [...SKILL_INCLUDE.pick], ...pin };
}

const includeList = (m: Manifest): unknown[] => (Array.isArray(m.includes) ? m.includes : []);

/** The harness's include of ynm's skill; one that resolves is preferred to one that moved. */
function includeOf(m: Manifest): GuidanceInclude | undefined {
  const found = includeList(m).flatMap((i) => guidanceInclude(i) ?? []);
  return found.find((i) => !i.moved) ?? found[0];
}

function describeInclude(i: GuidanceInclude): string {
  const what = `${i.path ? `path ${i.path} ` : ""}pick ${i.pick}${i.ref ? ` ref ${i.ref}` : ""}`;
  return i.moved
    ? `missing: the include (${what}) names a skill ynm's repository no longer has there; run \`ynm client install ynh\``
    : `includes ${SKILL_INCLUDE.git} ${what}`;
}

type Manifest = Record<string, unknown> & {
  env_passthrough?: unknown;
  includes?: unknown;
  mcp_servers?: Record<string, Record<string, unknown>>;
  hooks?: Record<string, Array<{ command?: string; matcher?: string }>>;
};

function readManifest(cwd: string): Manifest | null {
  try {
    const v = JSON.parse(readFileSync(harnessManifestPath(cwd), "utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Manifest) : null;
  } catch {
    return null;
  }
}

/** Whether the harness lets `YNM_HOME` reach the worker; without it ynm uses `~/.ynm`. */
function envPassed(m: Manifest): boolean {
  return Array.isArray(m.env_passthrough) && m.env_passthrough.includes("YNM_HOME");
}

/** The harness's command that runs the same ynm hook as `command`, as the user wrote it. */
function hookCommand(m: Manifest, event: string, command: string): string | undefined {
  const entries = m.hooks?.[event];
  return Array.isArray(entries)
    ? entries.find((h) => runsSameHook(h?.command, command))?.command
    : undefined;
}

/**
 * The harness's ynm hooks with `env` set on each, and the lines it is not sure to reach ynm on,
 * which are left as they are.
 */
function withSettings(
  hooks: Manifest["hooks"],
  env: Record<string, string>
): { hooks: NonNullable<Manifest["hooks"]>; refused: Array<{ event: string; line: string }> } {
  const out = { ...hooks };
  const refused: Array<{ event: string; line: string }> = [];
  for (const [event, command] of Object.entries(YNH_HOOKS)) {
    const entries = out[event];
    if (!Array.isArray(entries)) continue;
    out[event] = entries.map((h) => {
      if (!runsSameHook(h?.command, command)) return h;
      const line = h.command as string;
      const set = withVariables(line, env);
      if (set === undefined) refused.push({ event, line });
      return set === undefined ? h : { ...h, command: set };
    });
  }
  return { hooks: out, refused };
}

/** Why an install with session settings wrote nothing, and what to do about it. */
function refusal(
  file: string,
  env: Record<string, string>,
  lines: Array<{ event: string; line: string }>
): Error {
  const vars = Object.entries(env)
    .map(([name, value]) => `${name}=${value}`)
    .join(" ");
  return new Error(
    [
      `nothing was written: session settings are not sure to reach ynm on ${lines.length === 1 ? "this hook line" : "these hook lines"} of ${file}`,
      ...lines.map(({ event, line }) => `  ${event}: ${JSON.stringify(line)}`),
      `Either make each a plain ynm line (NAME=value assignments, then one ynm command) and run this again, or set ${vars} by hand, directly before ynm on each such line and in mcp_servers.ynm.env, and install without --save-namespace and --load-namespace.`,
    ].join("\n")
  );
}

const hookPresent = (m: Manifest, event: string, command: string): boolean =>
  hookCommand(m, event, command) !== undefined;

/**
 * Merges ynm into the harness in `t.cwd`: the MCP server, the hooks and the skill. Returns the
 * changes (none when everything is already there) plus a note to run `ynd validate .`.
 */
function harnessPlan(t: InstallTarget): Change[] {
  const found = harnessManifestPath(t.cwd);
  const file = canonicalManifestPath(t.cwd);
  const m = readManifest(t.cwd);
  if (!m)
    return [
      {
        kind: "note",
        text: `${found} is not a JSON object; fix it, then rerun \`ynm client install ynh\``,
        reason: "harness manifest unreadable",
      },
    ];
  const changes: Change[] = [];
  const done: string[] = [];
  // Only the legacy manifest exists: move it to ynh's layout (as `ynd migrate` does) so there is
  // never a second manifest to drift from it.
  const legacy = found !== file;
  if (legacy) {
    const wholeDir = !existsSync(join(t.cwd, HARNESS_DIR));
    changes.push({
      kind: "move",
      from: wholeDir ? join(t.cwd, LEGACY_HARNESS_DIR) : found,
      to: wholeDir ? join(t.cwd, HARNESS_DIR) : file,
      reason: `${LEGACY_HARNESS_DIR}/ is deprecated; moved to ynh's ${HARNESS_DIR}${sep}`,
      label: `moved ${LEGACY_HARNESS_DIR}/ to ${HARNESS_DIR}/`,
    });
    done.push(`moved from ${LEGACY_HARNESS_DIR}/`);
  }
  const next: Manifest = structuredClone(m);
  const want = ynhServer(t.transport);
  const cur = m.mcp_servers?.ynm;
  const same =
    cur &&
    Object.keys(want).every((k) => JSON.stringify(cur[k]) === JSON.stringify(want[k])) &&
    !(t.transport.kind === "stdio" ? "url" in cur : "command" in cur);
  if (!same) {
    const fixed =
      typeof cur?.command === "string" && /\s/.test(cur.command.trim())
        ? ` (replaced the string-form command "${cur.command}" with command and args)`
        : "";
    const env = cur?.env ? { env: cur.env } : {};
    next.mcp_servers = { ...(m.mcp_servers ?? {}), ynm: { ...want, ...env } };
    done.push(`mcp_servers.ynm${fixed}`);
  }
  let included = false;
  // An include of the skill from where it used to be is replaced, not duplicated: ynh cannot
  // resolve it. Its other picks, and any other include of ynm's repository, are the user's own.
  const list = includeList(m);
  const moved = list.flatMap((i) => guidanceInclude(i) ?? []).filter((i) => i.moved);
  const others: unknown[] = [];
  const kept = list.flatMap((i) => {
    if (!guidanceInclude(i)?.moved) return [i];
    const pick = otherPicks(i);
    others.push(...pick);
    return pick.length ? [{ ...(i as object), pick }] : [];
  });
  const stale = moved.length > 0;
  const guided = kept.some((i) => guidanceInclude(i) !== undefined);
  if (stale || !guided) {
    next.includes = guided ? kept : [...kept, skillInclude(moved[0])];
    done.push(
      guided
        ? `removed the ${OLD_SKILL_NAME} include`
        : `include of the ${SKILL_NAME} skill${stale ? ` (replaces ${OLD_SKILL_NAME})` : ""}`
    );
    included = !guided;
  }
  // Merge ynm's variables into the harness's own allowlist: keep what is there, add what is not.
  const have = Array.isArray(m.env_passthrough) ? (m.env_passthrough as unknown[]) : [];
  const lacking = YNH_ENV_PASSTHROUGH.filter((v) => !have.includes(v));
  if (lacking.length) {
    next.env_passthrough = [...have, ...lacking];
    done.push("env_passthrough");
  }
  let hookCount = 0;
  if (t.hooks !== false) {
    const added: string[] = [];
    for (const [event, command] of Object.entries(YNH_HOOKS)) {
      if (hookPresent(m, event, command)) continue;
      const hooks = { ...(next.hooks ?? {}) };
      hooks[event] = [...(Array.isArray(hooks[event]) ? hooks[event] : []), { command }];
      next.hooks = hooks;
      added.push(event);
    }
    if (added.length) {
      done.push(`hooks ${added.join(", ")}`);
      hookCount = added.length;
    }
  }
  // Settings the user asked for go on the server's environment and on each ynm hook line. They
  // stay off env_passthrough, which would give a child session its parent's.
  const env = settingsVariables(t.settings);
  if (Object.keys(env).length) {
    const before = JSON.stringify([next.mcp_servers, next.hooks]);
    const server = next.mcp_servers?.ynm ?? {};
    next.mcp_servers = {
      ...next.mcp_servers,
      ynm: { ...server, env: { ...(server.env as Record<string, string> | undefined), ...env } },
    };
    if (next.hooks) {
      const set = withSettings(next.hooks, env);
      // One harness, one result: a refused line means no file is changed at all.
      if (set.refused.length) throw refusal(found, env, set.refused);
      next.hooks = set.hooks;
    }
    if (JSON.stringify([next.mcp_servers, next.hooks]) !== before) done.push("session settings");
  }
  // `ynd validate` requires the schema reference; a hand-made manifest often lacks it.
  const withSchema = next.$schema ? next : { $schema: YNH_SCHEMA, ...next };
  if (!next.$schema) done.push("$schema");
  if (done.length)
    changes.push({
      kind: "write",
      path: file,
      content: stringifyLike(readFileSync(found, "utf8"), withSchema),
      reason: `harness manifest: ${done.join("; ")}`,
      label: `harness manifest${included ? ", skill include" : ""}${hookCount ? `, ${hookCount} hook${hookCount === 1 ? "" : "s"}` : ""}`,
    });
  if (others.length)
    changes.push({
      kind: "note",
      text: `check ${others.join(", ")} in ${file}: ynm kept them in your include of ${SKILL_INCLUDE.git} and cannot tell whether they still resolve; remove any that \`ynh run\` cannot find`,
      reason: `other picks of the include that had ${OLD_SKILL_NAME}`,
    });
  if (changes.length)
    changes.push({
      kind: "note",
      text: "ynm validate",
      reason: "check every piece ynm set up in the harness",
    });
  return changes;
}

/** ynh's home, where it installs harnesses: `YNH_HOME` when set, as ynh reads it, else `~/.ynh`. */
function ynhHome(home: string, env: NodeJS.ProcessEnv): { dir: string; shown: string } {
  const moved = env.YNH_HOME ? resolve(env.YNH_HOME) : undefined;
  return moved ? { dir: moved, shown: moved } : { dir: join(home, ".ynh"), shown: "~/.ynh" };
}

/**
 * ynh: in a harness (the cwd holds `.agents/harness/plugin.json`, or the deprecated `.ynh-plugin/plugin.json`, which is moved) the adapter merges ynm's server,
 * hooks and skill into it. Elsewhere it offers `ynh install github.com/eyelock/ynm`, which
 * installs ynm's own checked-in harness.
 */
export const ynh: ClientAdapter = {
  name: "ynh",
  writesSettings: true,
  async detect(t): Promise<Detection> {
    const env = t.env ?? process.env;
    return detectBySignals(
      {
        bin: "ynh",
        user: [env.YNH_HOME ? ynhHome(t.home, env).dir : ".ynh"],
        project: [join(HARNESS_DIR, "plugin.json"), join(LEGACY_HARNESS_DIR, "plugin.json")],
      },
      t
    );
  },
  async plan(t: InstallTarget): Promise<Change[]> {
    if (existsSync(harnessManifestPath(t.cwd))) return harnessPlan(t);
    if (Object.keys(settingsVariables(t.settings)).length)
      throw new Error(`no harness manifest in ${t.cwd}: session settings are written into one`);
    return [
      {
        kind: "command",
        argv: ["ynh", "install", YNH_SOURCE, "--path", YNH_PATH],
        reason: "install the ynm harness plugin (MCP server, hooks, skill, focuses, sensor)",
      },
    ];
  },
  async status({ cwd, home, env = process.env }): Promise<ClientStatus> {
    if (existsSync(harnessManifestPath(cwd))) {
      const m = readManifest(cwd) ?? {};
      const server = !!(m as Manifest).mcp_servers?.ynm;
      const include = includeOf(m as Manifest);
      const copy = harnessSkillCopy(cwd);
      const guided = (include !== undefined && !include.moved) || copy !== undefined;
      const hooked = Object.entries(YNH_HOOKS).every(([e, c]) => hookPresent(m as Manifest, e, c));
      const file = harnessManifestPath(cwd);
      const srv = (m as Manifest).mcp_servers?.ynm;
      const hookNames = Object.entries(YNH_HOOKS).flatMap(([e, c]) => {
        const found = hookCommand(m as Manifest, e, c);
        return found ? [[e, found]] : [];
      });
      const passed = envPassed(m as Manifest);
      return {
        client: "ynh",
        configured: server,
        detail: server
          ? `harness ${file}${file === legacyManifestPath(cwd) ? " (deprecated location; run `ynm client install ynh` to move it to .agents/harness/)" : ""}`
          : "harness here; ynm not declared; run `ynm client install ynh`",
        guidance: guided,
        hooks: hooked,
        env: passed,
        checked: [
          `manifest  ${file}`,
          `server    ${srv ? `mcp_servers.ynm runs \`${[srv.command, ...((srv.args as string[] | undefined) ?? [])].filter(Boolean).join(" ") || srv.url}\`` : "missing"}`,
          `guidance  ${include && !(include.moved && copy) ? describeInclude(include) : (copy ?? "missing")}`,
          `env       ${passed ? "env_passthrough carries YNM_HOME" : "env_passthrough lacks YNM_HOME: ynh would hide it from the worker, and ynm would use ~/.ynm"}`,
          `hooks     ${hookNames.length ? hookNames.map(([e, c]) => `${e} runs \`${c}\``).join("; ") : "missing"}`,
        ],
      };
    }
    const { dir, shown } = ynhHome(home, env);
    if (!existsSync(dir)) return { client: "ynh", configured: false, detail: "ynh not installed" };
    const named = (name: string) =>
      findFile(dir, "plugin.json", 5).find((f) => {
        try {
          return (JSON.parse(readFileSync(f, "utf8")) as { name?: string }).name === name;
        } catch {
          return false;
        }
      });
    const reinstall = `\`ynh install ${YNH_SOURCE} --path ${YNH_PATH}\``;
    const under = [YNH_HARNESS_NAME, YNH_OLD_HARNESS_NAME, YNH_LEGACY_HARNESS_NAME].find(named);
    const found = under && named(under);
    if (!found) return { client: "ynh", configured: false, detail: `run ${reinstall}` };
    const harness = found.endsWith(join(HARNESS_DIR, "plugin.json"))
      ? join(found, "..", "..", "..")
      : join(found, "..", "..");
    const m = (readManifest(harness) ?? {}) as Manifest;
    // ynh takes an installed harness's id, not its name; it names the folder after the id.
    const folder = basename(harness);
    const id = folder.includes("--") ? folder.split("--").join("/") : under;
    const hooked = Object.entries(YNH_HOOKS).every(([e, c]) => hookPresent(m, e, c));
    // ynh fetched the include when it installed the harness, so an old one still guides the agent.
    const has = {
      client: "ynh",
      configured: true,
      guidance: includeOf(m) !== undefined || harnessSkillCopy(harness) !== undefined,
      hooks: hooked,
      env: envPassed(m),
    };
    if (under === YNH_HARNESS_NAME)
      return {
        ...has,
        detail: `ynm harness installed${hooked ? "" : `; hooks missing (an older release: run \`ynh update ${id}\`)`}`,
        fix: `run \`ynh update ${id}\`, or reinstall with ${reinstall}`,
      };
    const why =
      under === YNH_LEGACY_HARNESS_NAME
        ? `, whose launcher ${shown}/bin/${under} shadows the ynm CLI`
        : " (its name up to v0.6.6)";
    const problem = `the harness is installed under its old name \`${under}\`${why}`;
    const fix = `run \`ynh uninstall ${id}\`, then ${reinstall}`;
    return { ...has, detail: `${problem}; ${fix}`, problem, fix };
  },
};

function findFile(dir: string, name: string, depth: number): string[] {
  if (depth < 0) return [];
  const out: string[] = [];
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...findFile(p, name, depth - 1));
    else if (e.name === name) out.push(p);
  }
  return out;
}

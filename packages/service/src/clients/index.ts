import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { claudeCode } from "./claude-code.js";
import { copilotCli } from "./copilot-cli.js";
import { stringifyLike } from "./json-style.js";
import { opencode } from "./opencode.js";
import { pi } from "./pi.js";
import { removeOldFile } from "./replaced-file.js";
import type { Change, ClientAdapter, ClientStatus, DetectTarget } from "./types.js";
import { onPath } from "./types.js";
import { harnessManifestPath, ynh } from "./ynh.js";

export * from "./agents-md.js";
export * from "./claude-code.js";
export * from "./claude-instructions.js";
export * from "./copilot-cli.js";
export * from "./json-style.js";
export * from "./opencode.js";
export * from "./pi.js";
export * from "./replaced-file.js";
export * from "./setup.js";
export * from "./skill.js";
export * from "./types.js";
export * from "./ynh.js";

/** Registry: a new client is one file plus tests (ADR-013). */
export const CLIENT_ADAPTERS: readonly ClientAdapter[] = [
  claudeCode,
  copilotCli,
  opencode,
  pi,
  ynh,
];

export function clientAdapter(name: string): ClientAdapter {
  const a = CLIENT_ADAPTERS.find((c) => c.name === name);
  if (!a)
    throw new Error(
      `unknown client "${name}" (have: ${CLIENT_ADAPTERS.map((c) => c.name).join(", ")})`
    );
  return a;
}

function deepMerge(
  base: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] =
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      cur &&
      typeof cur === "object" &&
      !Array.isArray(cur)
        ? deepMerge(cur as Record<string, unknown>, v as Record<string, unknown>)
        : v;
  }
  return out;
}

export interface ClientReport extends ClientStatus {
  detected: boolean;
  /** Which detection signals fired, or why none did. */
  detection: string;
  /**
   * ok: server, guidance and hooks all in place; warn: the server is registered but guidance or
   * hooks are missing, or the install has a problem (a ynh harness under its old name); off: ynm is not registered with this client.
   */
  level: "ok" | "warn" | "off";
  /** What to run to close a gap. */
  advice?: string;
}

/** Status of every client plus whether it was detected, graded for `client status` and doctor. */
export async function clientReports(target: DetectTarget): Promise<ClientReport[]> {
  const out: ClientReport[] = [];
  for (const a of CLIENT_ADAPTERS) {
    const d = await a.detect(target);
    const s = await a.status(target);
    const missing = [
      s.guidance === false ? "guidance" : "",
      s.hooks === false ? "hooks" : "",
      s.env === false ? "env_passthrough (YNM_HOME)" : "",
    ].filter(Boolean);
    const gap = s.configured && (missing.length > 0 || s.problem !== undefined);
    out.push({
      ...s,
      detected: d.installed,
      detection: d.detail,
      level: !s.configured ? "off" : gap ? "warn" : "ok",
      ...(gap
        ? {
            advice: `${[...(missing.length ? [`${missing.join(" and ")} missing`] : []), ...(s.problem ? [s.problem] : [])].join("; ")}; ${s.fix ?? `run \`ynm client install ${a.name}\``}`,
          }
        : {}),
    });
  }
  return out;
}

/** One line per client: server, guidance and hooks at a glance. */
export function formatClientReport(r: ClientReport): string {
  if (r.level === "off")
    return `--   ${r.client}: ${r.detected ? `detected (${r.detection}); ${r.detail}` : "not detected"}`;
  const yn = (v: boolean | undefined) => (v === undefined ? "n/a" : v ? "yes" : "no");
  const tag = r.level === "ok" ? "ok  " : "warn";
  return `${tag} ${r.client}: server yes, guidance ${yn(r.guidance)}, hooks ${yn(r.hooks)}${r.env === undefined ? "" : `, env ${yn(r.env)}`}; ${r.advice ?? r.detail}`;
}

/** What a change touches, for plans and reports: the path, the command line or the note. */
export function changeTarget(c: Change): string {
  return c.kind === "command"
    ? c.argv.join(" ")
    : c.kind === "note"
      ? c.text
      : c.kind === "move"
        ? `${c.from} -> ${c.to}`
        : c.path;
}

/** A change as `ynm client plan` shows it; a file it would delete gets a line of its own. */
export function planLines(c: Change): string[] {
  const line = (kind: string, target: string, why: string) =>
    `${kind.padEnd(10)} ${target}  (${why})`;
  const out = [line(c.kind, changeTarget(c), c.reason)];
  if (c.kind === "write" && c.replaces)
    out.push(
      line("delete", c.replaces.path, `replaced by ${c.path}; only if still as ynm wrote it`)
    );
  return out;
}

export interface ApplyOptions {
  /** Runs a command change; defaults to not running (returns the argv for the caller to show). */
  runCommand?: (argv: string[]) => Promise<void>;
}

/** Applies planned changes: file writes and JSON merges directly, commands through the hook. */
export async function applyChanges(changes: Change[], opts: ApplyOptions = {}): Promise<string[]> {
  const done: string[] = [];
  for (const c of changes) {
    if (c.kind === "write") {
      mkdirSync(dirname(c.path), { recursive: true });
      writeFileSync(c.path, c.content);
      done.push(`wrote ${c.path}: ${c.reason}`);
      if (c.replaces && removeOldFile(c.replaces.path, c.replaces.generated))
        done.push(`removed ${c.replaces.path}: replaced by ${c.path}`);
    } else if (c.kind === "merge-json") {
      const raw = existsSync(c.path) ? readFileSync(c.path, "utf8") : undefined;
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      mkdirSync(dirname(c.path), { recursive: true });
      writeFileSync(c.path, stringifyLike(raw, deepMerge(existing, c.patch)));
      done.push(`merged ${c.path}: ${c.reason}`);
    } else if (c.kind === "move") {
      if (!existsSync(c.to)) {
        mkdirSync(dirname(c.to), { recursive: true });
        renameSync(c.from, c.to);
      }
      done.push(`moved ${c.from} to ${c.to}: ${c.reason}`);
    } else if (c.kind === "note") {
      done.push(`next: ${c.text}`);
    } else if (opts.runCommand) {
      await opts.runCommand(c.argv);
      done.push(`ran ${c.argv.join(" ")}`);
    } else {
      done.push(`run: ${c.argv.join(" ")}`);
    }
  }
  return done;
}

/** True when applying `c` would leave the file exactly as it is. */
export function changeIsNoop(c: Change): boolean {
  if (c.kind === "move") return !existsSync(c.from) || existsSync(c.to);
  if (c.kind === "write")
    return (
      existsSync(c.path) &&
      readFileSync(c.path, "utf8") === c.content &&
      !(c.replaces && existsSync(c.replaces.path))
    );
  if (c.kind !== "merge-json" || !existsSync(c.path)) return false;
  try {
    const existing = JSON.parse(readFileSync(c.path, "utf8")) as Record<string, unknown>;
    return JSON.stringify(deepMerge(existing, c.patch)) === JSON.stringify(existing);
  } catch {
    return false;
  }
}

export interface ClientSetup {
  client: string;
  /** Which detection signals fired, or "requested" for a client named with --client. */
  detected: string;
  /** Short names of what was written: `.mcp.json`, `CLAUDE.md`, `3 hooks`. Empty: unchanged. */
  applied: string[];
  /** Steps left for the user: commands, or installs that touch files outside the project. */
  run: string[];
  /** Absolute paths of the files inside the project this client's setup lives in. */
  files: string[];
  /**
   * Set when the client is on this machine but the project shows no sign of using it: init
   * writes nothing for it and suggests the install command instead.
   */
  skipped?: "machine-only";
  /**
   * Relative paths init left alone because the repository tracks them (clean-tree mode): init
   * never edits a tracked file, so what it would have added there is the user's to add.
   */
  left: string[];
}

export interface ConfigureClientsOptions extends DetectTarget {
  /** Configure exactly these clients, detected or not; default every detected client. */
  only?: string[];
  /**
   * Keep the work tree clean (ynm #37): never modify a tracked file, and hide every file init
   * creates. Absent, changes are applied as planned (the old behaviour).
   */
  cleanTree?: {
    /** True when git tracks this absolute path. */
    isTracked(path: string): Promise<boolean>;
    /** Hides these absolute paths from git, for this clone only. */
    exclude(paths: string[]): Promise<void>;
    /** Runs a client's command in the project; absent, the command is left as a `run:` line. */
    runCommand?: (argv: string[], cwd: string) => Promise<void>;
  };
}

/**
 * `ynm init`'s client step (ADR-016): for each detected client (or each named one), plans the
 * project-scope install with stdio, guidance and hooks, and applies the changes that land inside
 * the project. Changes outside it (a user-level config file) and commands are returned as `run`
 * lines, never applied: init touches only the repository. Re-running reports nothing applied.
 */
export async function configureClients(opts: ConfigureClientsOptions): Promise<ClientSetup[]> {
  const adapters = opts.only?.length ? opts.only.map(clientAdapter) : CLIENT_ADAPTERS;
  const root = resolve(opts.cwd);
  const inside = (p: string) => {
    const r = relative(root, resolve(p));
    return r !== "" && !r.startsWith("..") && !isAbsolute(r);
  };
  const out: ClientSetup[] = [];
  for (const a of adapters) {
    const d = await a.detect(opts);
    if (!opts.only?.length) {
      // A ynh harness is configured on purpose (`ynm client install ynh`), never by init: a repo
      // that holds a harness manifest may be a harness product, not a harness to install into.
      if (a.name === "ynh" || !d.installed) continue;
      // Only clients the project already uses get files; one installed on the machine alone is
      // a suggestion, so init never adds a client's config to a repository that doesn't use it.
      if (d.signals && !d.signals.project) {
        out.push({
          client: a.name,
          detected: d.detail,
          applied: [],
          run: [`ynm client install ${a.name}`],
          files: [],
          left: [],
          skipped: "machine-only",
        });
        continue;
      }
    }
    const plan = await a.plan({
      cwd: opts.cwd,
      home: opts.home,
      scope: "project",
      transport: { kind: "stdio", command: "ynm", args: ["serve"] },
      hooks: true,
      cleanTree: !!opts.cleanTree,
    });
    const target = (c: Change): string | undefined =>
      c.kind === "write" || c.kind === "merge-json" ? c.path : c.kind === "move" ? c.to : undefined;
    const wanted = plan.filter((c) => {
      const p = target(c);
      return p !== undefined && inside(p) && !changeIsNoop(c);
    });
    // Clean-tree mode: a tracked file is never edited; what is new is applied and then excluded.
    const left: string[] = [];
    const local: Change[] = [];
    for (const c of wanted) {
      // A write that would delete a tracked file is left whole, so the project never ends up with
      // both the old file and the new one.
      const touched = [target(c) as string];
      if (c.kind === "write" && c.replaces) touched.unshift(c.replaces.path);
      let tracked: string | undefined;
      if (opts.cleanTree)
        for (const p of touched) if (!tracked && (await opts.cleanTree.isTracked(p))) tracked = p;
      if (tracked) left.push(relative(root, tracked));
      else local.push(c);
    }
    const created = local.flatMap((c) => {
      const p = target(c);
      return opts.cleanTree && p !== undefined && !existsSync(p) ? [p] : [];
    });
    const outside = plan.some((c) => {
      const p = target(c);
      return p !== undefined && !inside(p) && !changeIsNoop(c);
    });
    const run: string[] = [];
    if (outside) run.push(`ynm client install ${a.name}`);
    const configured = (await a.status(opts)).configured;
    const ran: string[] = [];
    for (const c of plan) {
      if (c.kind === "command" && !configured) {
        const runIt = c.projectLocal ? opts.cleanTree?.runCommand : undefined;
        try {
          if (!runIt) throw new Error("not run");
          await runIt(c.argv, opts.cwd);
          ran.push(c.argv.slice(0, 5).join(" "));
        } catch {
          run.push(c.argv.join(" "));
        }
      }
      if (c.kind === "note" && local.length) run.push(c.text);
    }
    await applyChanges(local);
    if (created.length) await opts.cleanTree?.exclude(created);
    out.push({
      client: a.name,
      detected: opts.only?.length ? (d.installed ? d.detail : "requested") : d.detail,
      applied: [
        ...ran,
        ...local.map((c) => {
          const p = target(c);
          return p === undefined
            ? ""
            : ((c.kind !== "command" && c.kind !== "note" ? c.label : undefined) ??
                relative(root, p));
        }),
      ],
      run,
      left,
      // Every file in the project the setup lives in, changed this time or not, so init can say
      // what to commit.
      files: [
        ...new Set([
          ...plan.flatMap((c) => {
            const p = target(c);
            return p !== undefined && inside(p) && c.kind !== "move" ? [p] : [];
          }),
          ...((await a.status(opts)).files?.filter(inside) ?? []),
        ]),
      ],
    });
  }
  return out;
}

/**
 * The clients a directory is set up for when none is named: ynh in a ynh harness directory,
 * otherwise every client the project already uses (its own config files). Empty when neither.
 */
export async function projectClients(cwd: string, home: string): Promise<string[]> {
  if (existsSync(harnessManifestPath(cwd))) return ["ynh"];
  const used: string[] = [];
  for (const a of CLIENT_ADAPTERS) {
    if (a.name === "ynh") continue;
    const d = await a.detect({ cwd, home });
    if (d.installed && d.signals?.project) used.push(a.name);
  }
  return used;
}

export interface ValidationLine {
  ok: boolean;
  what: string;
  detail: string;
}

/** Checks one client's ynm setup in `cwd`: every piece, where it was found, ok or missing. */
export async function validateClient(
  name: string,
  cwd: string,
  home: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ client: string; ok: boolean; lines: ValidationLine[] }> {
  const s = await clientAdapter(name).status({ cwd, home, env });
  const flag: Record<string, boolean | undefined> = {
    server: s.configured,
    guidance: s.guidance,
    hooks: s.hooks,
    env: s.env,
  };
  const lines: ValidationLine[] = (s.checked ?? [`server    ${s.detail}`]).map((l) => {
    const m = /^(\S+)\s+(.*)$/.exec(l);
    const what = m?.[1] ?? l;
    const detail = m?.[2] ?? "";
    const ok = (flag[what] ?? true) !== false && !/^missing/.test(detail);
    return { ok, what, detail };
  });
  // The server and the hooks run `ynm`; the client can only start them if it is on PATH.
  const bin = onPath("ynm", env);
  lines.push({
    ok: bin,
    what: "ynm",
    detail: bin ? "on PATH" : "not on PATH; the server and hooks cannot start",
  });
  return { client: s.client, ok: lines.every((l) => l.ok), lines };
}

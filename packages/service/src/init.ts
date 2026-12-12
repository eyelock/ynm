import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import {
  createRootCommit,
  distributedFetchRefspec,
  findRootCommit,
  git,
  gitOrNull,
  identityEnv,
  selectAnchor,
} from "@ynm/store";
import { type ClientSetup, configureClients } from "./clients/index.js";
import { harnessManifestPath } from "./clients/ynh.js";
import { loadConfig, ynmHome } from "./config.js";
import { ensurePersonalStore } from "./personal-store.js";
import { detectWorktree } from "./worktree.js";

export interface InitProjectOptions {
  cwd: string;
  remote?: string;
  /** Install the pre-push hook; default: the `hooks` config key (true unless configured off). */
  hooks?: boolean;
  anchor?: string;
  /** Environment used to find the config layers; default process.env. */
  env?: NodeJS.ProcessEnv;
  /**
   * Configure agent clients in the work tree (ADR-016): every detected one, or `only` those.
   * Omitted, init leaves clients alone (the CLI passes it unless `--no-clients`).
   */
  clients?: {
    home: string;
    env?: NodeJS.ProcessEnv;
    only?: string[];
    /** Runs a client's command (such as `claude mcp add --scope local`) in the project. */
    runCommand?: (argv: string[], cwd: string) => Promise<void>;
  };
}

export interface InitReport {
  repo: string;
  anchor: string;
  anchorSource: string;
  configFile: string;
  configWritten: boolean;
  refspecs: string[];
  hooksInstalled: string[];
  notes: string[];
  /** One entry per client configured (or found already configured); empty when none detected. */
  clients: ClientSetup[];
  /**
   * Files ynm set up that the team shares and that are not committed yet, relative to the work
   * tree: commit them so every clone gets the same memory and agent setup.
   */
  commit: string[];
  /** Files ynm set up that are one person's own; they are excluded from git. */
  local: string[];
}

/** Client files that belong to one person on one machine, never to the repository. */
const PERSONAL_FILES = [".claude/settings.local.json", "CLAUDE.local.md"];

/**
 * Sorts the files init set up into those the team should commit and those that stay local,
 * excluding the personal ones from git first. Files already committed and unchanged are left out.
 */
async function commitAdvice(
  workTree: string,
  files: string[]
): Promise<{ commit: string[]; local: string[] }> {
  const rels = [...new Set(files.map((f) => relative(workTree, f)))].filter(
    (r) => r !== "" && !r.startsWith("..") && !isAbsolute(r)
  );
  const personal = rels.filter((r) => PERSONAL_FILES.includes(r));
  const ignored = async (r: string) =>
    (await gitOrNull(["check-ignore", "-q", "--", r], { cwd: workTree })) !== null;
  // Always listed in this clone's own exclude file, even when something else (a global ignore
  // file) ignores them today: that can change, and these files must never be committed.
  if (personal.length) await ensureExcluded(workTree, personal);
  const commit: string[] = [];
  for (const r of rels) {
    if (personal.includes(r) || (await ignored(r))) continue;
    const tracked =
      (await gitOrNull(["ls-files", "--error-unmatch", "--", r], { cwd: workTree })) !== null;
    const clean =
      tracked &&
      (await gitOrNull(["diff", "--quiet", "HEAD", "--", r], { cwd: workTree })) !== null;
    if (!clean) commit.push(r);
  }
  return { commit, local: personal };
}

export const DISTRIBUTED_FETCH = distributedFetchRefspec;

const PRE_PUSH_HOOK = `#!/bin/sh
# ynm: sync distributed memory notes alongside code pushes (installed by \`ynm init\`)
[ -n "$YNM_SYNC_IN_PROGRESS" ] && exit 0
command -v ynm >/dev/null 2>&1 && ynm sync --quiet || true
exit 0
`;

/** Where init keeps a pre-push hook that was already there, beside ynm's own (ynm #128). */
const PREVIOUS_HOOK = "pre-push.ynm-prev";

/**
 * The hook for a repository that already has one (a plain hook, lefthook, husky's generated
 * shim, a `core.hooksPath` directory): the earlier hook runs first and, if it fails, the push is
 * stopped and ynm's check does not run. A hook whose shebang is plain `sh` is sourced, not run,
 * so it still sees the `$0` git gave this file (husky's shim names the hook to run from it);
 * any other hook is run as a program. A hook that is not executable is skipped either way, as
 * git skips it (chmod -x is how a hook is switched off). The push's stdin and arguments reach it either way.
 */
const CHAINED_PRE_PUSH_HOOK = `#!/bin/sh
# ynm: runs the pre-push hook that was here first, then syncs distributed memory notes (installed by \`ynm init\`)
prev="$(dirname -- "$0")/${PREVIOUS_HOOK}"
if [ -f "$prev" ] && [ -x "$prev" ]; then
  if head -n 1 "$prev" | grep -Eq '^#![[:space:]]*(/usr/bin/env[[:space:]]+)?(/[^[:space:]]*/)?sh[[:space:]]*$'; then
    ( . "$prev" ) || exit $?
  else
    "$prev" "$@" || exit $?
  fi
fi
[ -n "$YNM_SYNC_IN_PROGRESS" ] && exit 0
command -v ynm >/dev/null 2>&1 && ynm sync --quiet || true
exit 0
`;

/**
 * Installs ynm's pre-push hook where git will run it, chaining to a hook already there. Changes
 * nothing git tracks: a hook that is tracked, or one in a hooks directory inside the work tree
 * that is not ignored, is left alone with a note, since writing there would show in `git status`.
 */
async function installPrePush(
  repo: string,
  gitCommonDir: string,
  isBare: boolean
): Promise<{ installed?: string; note?: string }> {
  const hooksDir = (
    (await gitOrNull(["rev-parse", "--path-format=absolute", "--git-path", "hooks"], {
      cwd: repo,
    })) ?? join(gitCommonDir, "hooks")
  ).trim();
  mkdirSync(hooksDir, { recursive: true });
  const prePush = join(hooksDir, "pre-push");
  const previous = join(hooksDir, PREVIOUS_HOOK);
  const had = lstatSync(prePush, { throwIfNoEntry: false }) !== undefined;
  if (had && readFileSync(prePush, "utf8").includes("ynm sync")) return {};

  if (!isBare) {
    const root = realpathSync(repo);
    const rel = (p: string): string => relative(root, join(realpathSync(hooksDir), basename(p)));
    const where = rel(prePush);
    if (!where.startsWith("..") && !/^\.git(\/|$)/.test(where)) {
      const git0 = (args: string[]) => gitOrNull(args, { cwd: repo });
      const tracked =
        had && (await git0(["ls-files", "--error-unmatch", "--", rel(prePush)])) !== null;
      const ignored = async (p: string) =>
        (await git0(["check-ignore", "-q", "--", rel(p)])) !== null;
      if (tracked || !(await ignored(prePush)) || (had && !(await ignored(previous)))) {
        return {
          note: `pre-push hook in the work tree (${prePush}) was left alone: changing it would show in \`git status\`; add \`ynm sync --quiet\` to it yourself`,
        };
      }
    }
  }

  if (!had) {
    writeFileSync(prePush, PRE_PUSH_HOOK);
    chmodSync(prePush, 0o755);
    return { installed: prePush };
  }
  // A kept hook from an earlier init is never overwritten or lost: the hook now in place is the
  // one a hook manager just rewrote, so it is the one to chain, and the older one is set aside.
  let setAside: string | undefined;
  if (lstatSync(previous, { throwIfNoEntry: false }) !== undefined) {
    setAside = `${previous}.${Date.now()}`;
    renameSync(previous, setAside);
  }
  // Keep the earlier hook as it was; a symlink is re-made to its absolute target so that moving
  // it does not break a relative link.
  if (lstatSync(prePush).isSymbolicLink()) {
    symlinkSync(realpathSync(prePush), previous);
    unlinkSync(prePush);
  } else {
    renameSync(prePush, previous);
  }
  writeFileSync(prePush, CHAINED_PRE_PUSH_HOOK);
  chmodSync(prePush, 0o755);
  return {
    installed: prePush,
    note:
      `pre-push hook already existed: it now runs first, kept as ${previous}` +
      (setAside ? `; the hook kept by an earlier init was set aside as ${setAside}` : ""),
  };
}

/**
 * ynm's own folder is per-clone setup, never the project's: the whole of it is excluded, config
 * file included, so init leaves nothing untracked in the work tree (ynm #37).
 */
const LOCAL_STATE_IGNORES = [".ynm/"];

/**
 * Appends any of `entries` not already excluded to the repository's `.git/info/exclude`, the
 * per-clone ignore file git keeps outside the work tree, so init changes no tracked file
 * (ADR-009). Returns those added.
 */
async function ensureExcluded(repo: string, entries: string[]): Promise<string[]> {
  const rel = (await gitOrNull(["rev-parse", "--git-path", "info/exclude"], { cwd: repo }))?.trim();
  if (!rel) return [];
  const file = isAbsolute(rel) ? rel : join(repo, rel);
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = new Set(text.split(/\r?\n/).map((l) => l.trim().replace(/^\//, "")));
  const covered = (e: string): boolean =>
    lines.has(e) ||
    lines.has(e.replace(/\/$/, "")) ||
    (e.startsWith(".ynm/") && (lines.has(".ynm/") || lines.has(".ynm")));
  const missing = entries.filter((e) => !covered(e));
  if (!missing.length) return [];
  mkdirSync(dirname(file), { recursive: true });
  const lead = text === "" || text.endsWith("\n") ? "" : "\n";
  writeFileSync(file, `${text}${lead}${missing.join("\n")}\n`);
  return missing;
}

/**
 * Retrofits a repository (ADR-009): no branch, tag or tracked file changes. Writes
 * .ynm/config.json with the anchor, adds the distributed fetch refspec and a pre-push hook, and
 * ignores the local index and wiki directories. Notes are pushed only by the hook (`ynm sync`),
 * never by a push refspec, so a plain `git push` does not race it.
 */
export async function initProject(opts: InitProjectOptions): Promise<InitReport> {
  const wt = await detectWorktree(opts.cwd);
  if (!wt.isGitRepo) {
    if (existsSync(harnessManifestPath(opts.cwd)))
      throw new Error(
        `${opts.cwd} is a ynh harness, not a project: memory is initialised in the repositories you work on. To add ynm to this harness run \`ynm client install ynh\``
      );
    throw new Error(`${opts.cwd} is not inside a git repository`);
  }
  const repo = wt.mainRepoPath;
  const env = await identityEnv(repo);
  const notes: string[] = [];
  const anchor = await selectAnchor(repo, { configured: opts.anchor, create: true, env });
  if (anchor.source === "created")
    notes.push("repository had no commits; created an empty root commit as the anchor");
  if (!anchor.present)
    notes.push("anchor object is not present locally (shallow clone); reads and writes still work");

  const dir = join(repo, ".ynm");
  const configFile = join(dir, "config.json");
  let configWritten = false;
  const existing = existsSync(configFile)
    ? (JSON.parse(readFileSync(configFile, "utf8")) as Record<string, unknown>)
    : {};
  if (existing.anchor !== anchor.sha) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(configFile, `${JSON.stringify({ ...existing, anchor: anchor.sha }, null, 2)}\n`);
    configWritten = true;
  }

  const excluded = await ensureExcluded(repo, LOCAL_STATE_IGNORES);
  if (excluded.length) notes.push(`added ${excluded.join(" and ")} to .git/info/exclude`);

  const remote = opts.remote ?? "origin";
  const refspecs: string[] = [];
  const hasRemote = (await gitOrNull(["remote", "get-url", remote], { cwd: repo })) !== null;
  if (hasRemote) {
    const fetch = DISTRIBUTED_FETCH(remote);
    const fetches =
      (await gitOrNull(["config", "--get-all", `remote.${remote}.fetch`], { cwd: repo })) ?? "";
    if (!fetches.split("\n").includes(fetch)) {
      await git(["config", "--add", `remote.${remote}.fetch`, fetch], { cwd: repo });
      refspecs.push(fetch);
    }
  } else {
    notes.push(
      `no remote "${remote}" yet; distributed memory stays in this clone until you add one, then \`ynm sync\` shares it`
    );
  }

  const hooksInstalled: string[] = [];
  const installHooks =
    opts.hooks ??
    loadConfig({ home: ynmHome(opts.env ?? process.env), repo }, opts.env ?? process.env).config
      .hooks;
  if (installHooks) {
    const hook = await installPrePush(repo, wt.gitCommonDir, wt.isBare);
    if (hook.installed) hooksInstalled.push(hook.installed);
    if (hook.note) notes.push(hook.note);
  }
  // A bare repository has no work tree for a client to open, so it gets no client files.
  const clients =
    opts.clients && !wt.isBare
      ? await configureClients({
          cwd: wt.currentPath,
          home: opts.clients.home,
          env: opts.clients.env,
          only: opts.clients.only,
          cleanTree: {
            isTracked: async (p) =>
              (await gitOrNull(["ls-files", "--error-unmatch", "--", relative(wt.currentPath, p)], {
                cwd: wt.currentPath,
              })) !== null,
            exclude: async (paths) => {
              await ensureExcluded(
                wt.currentPath,
                paths.map((p) => relative(wt.currentPath, p))
              );
            },
            runCommand: opts.clients.runCommand,
          },
        })
      : [];
  const advice = wt.isBare
    ? { commit: [], local: [] }
    : await commitAdvice(wt.currentPath, [configFile, ...clients.flatMap((c) => c.files)]);
  return {
    repo,
    anchor: anchor.sha,
    anchorSource: anchor.source,
    configFile,
    configWritten,
    refspecs,
    hooksInstalled,
    notes,
    clients,
    ...advice,
  };
}

/** Creates or adopts a dedicated bare memory repo with one root commit (ADR-009). */
export async function initBare(
  path: string
): Promise<{ repo: string; anchor: string; created: boolean }> {
  if (!existsSync(path)) {
    mkdirSync(path, { recursive: true });
    await git(["init", "-q", "--bare", "-b", "main", path], { cwd: path });
  }
  const created = !(await findRootCommit(path));
  const anchor =
    (await findRootCommit(path)) ?? (await createRootCommit(path, await identityEnv(path)));
  return { repo: path, anchor, created };
}

export { ensurePersonalStore as initPersonal };

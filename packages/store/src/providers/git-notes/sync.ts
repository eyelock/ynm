import type { Level } from "@ynm/model";
import type { SyncOptions, SyncResult } from "../../log.js";
import { commitDocument, readDocumentAt } from "./documents.js";
import { git, gitOrNull } from "./git.js";
import {
  distributedFetchRefspec,
  documentPrefix,
  documentTrackingPrefix,
  levelDir,
  NOTES_PREFIX,
  REMOTE_PREFIX,
} from "./refs.js";

export interface SyncParams {
  repo: string;
  level: Level;
  remote: string;
  env: Promise<NodeJS.ProcessEnv>;
  push?: boolean;
  pull?: boolean;
  dryRun?: boolean;
  mergeDocuments?: SyncOptions["mergeDocuments"];
  /**
   * Runs a step that writes local refs under the store lock. Sync takes the lock only for those
   * steps, never across `git fetch` or `git push`, which can outlast any lock timeout.
   */
  guard?: <T>(fn: () => Promise<T>) => Promise<T>;
}

const MAX_ROUNDS = 3;

export async function listRefs(repo: string, prefix: string): Promise<Map<string, string>> {
  const out = await git(["for-each-ref", "--format=%(refname) %(objectname)", prefix], {
    cwd: repo,
  });
  const map = new Map<string, string>();
  for (const line of out.split("\n").filter(Boolean)) {
    const [ref, sha] = line.split(" ");
    if (ref && sha) map.set(ref, sha);
  }
  return map;
}

/** The remote-tracking refs for notes and documents, by name, with their objects. */
async function trackedRefs(
  repo: string,
  notes: string,
  documents: string
): Promise<Map<string, string>> {
  return new Map([...(await listRefs(repo, notes)), ...(await listRefs(repo, documents))]);
}

/**
 * The refs `git push --porcelain` says it changed on the remote: new (`*`), fast-forwarded
 * (` `) or forced (`+`). Ones already up to date (`=`) are left out, so a sync that moved
 * nothing reports nothing pushed.
 */
export function pushedRefs(porcelain: string): string[] {
  const refs: string[] = [];
  for (const line of porcelain.split("\n")) {
    const m = /^([ *+])\t[^:]*:([^\t]+)\t/.exec(line);
    if (m?.[2]) refs.push(m[2]);
  }
  return refs;
}

async function isAncestor(repo: string, a: string, b: string): Promise<boolean> {
  return (await gitOrNull(["merge-base", "--is-ancestor", a, b], { cwd: repo })) !== null;
}

/**
 * Reconciles fetched documents with the local ones: create, fast-forward, or for a document
 * changed on both sides, a two-parent commit of the named merger's output so the push
 * fast-forwards. With no merger the local copy stays and the document is a conflict.
 * Returns the names left in conflict, which the push must skip.
 */
async function reconcileDocuments(
  p: SyncParams,
  env: NodeJS.ProcessEnv,
  result: SyncResult
): Promise<Set<string>> {
  const local = documentPrefix(p.level);
  const tracking = documentTrackingPrefix(p.remote, p.level);
  const remoteRefs = await listRefs(p.repo, tracking);
  const localRefs = await listRefs(p.repo, local);
  const conflicted = new Set<string>();
  for (const [rref, rsha] of remoteRefs) {
    const name = rref.slice(tracking.length);
    const label = `documents/${name}`;
    const lref = local + name;
    const lsha = localRefs.get(lref);
    if (lsha === rsha) continue;
    if (p.dryRun) {
      result.merged.push(label);
      continue;
    }
    if (!lsha || (await isAncestor(p.repo, lsha, rsha))) {
      await git(["update-ref", lref, rsha, lsha ?? "0".repeat(rsha.length)], { cwd: p.repo });
      result.merged.push(label);
      continue;
    }
    if (await isAncestor(p.repo, rsha, lsha)) continue;
    const merger = p.mergeDocuments?.[name];
    if (!merger) {
      conflicted.add(name);
      if (!result.conflicts.includes(label)) result.conflicts.push(label);
      continue;
    }
    const ours = (await readDocumentAt(p.repo, lsha, name)) ?? "";
    const theirs = (await readDocumentAt(p.repo, rsha, name)) ?? "";
    const commit = await commitDocument(
      p.repo,
      env,
      name,
      merger(ours, theirs),
      [lsha, rsha],
      `ynm: merge document ${name}`
    );
    await git(["update-ref", lref, commit, lsha], { cwd: p.repo });
    result.merged.push(label);
  }
  return conflicted;
}

/** Local document refs to push: every one except those left diverged by a conflict. */
async function pushableDocuments(p: SyncParams, conflicted: Set<string>): Promise<string[]> {
  const prefix = documentPrefix(p.level);
  return [...(await listRefs(p.repo, prefix)).keys()].filter(
    (ref) => !conflicted.has(ref.slice(prefix.length))
  );
}

/**
 * True when a local notes or document ref at this level differs from, or is missing in, the
 * remote-tracking copy: something written here that the last sync has not seen the remote hold.
 * Local only, no network. False when the remote is not configured, since nothing could be pushed.
 */
export async function hasUnpushed(repo: string, level: Level, remote: string): Promise<boolean> {
  if (!(await gitOrNull(["remote", "get-url", remote], { cwd: repo }))?.trim()) return false;
  const dir = levelDir(level);
  const pairs: Array<[string, string]> = [
    [`${NOTES_PREFIX}/${dir}/`, `${REMOTE_PREFIX}/${remote}/${dir}/`],
    [documentPrefix(level), documentTrackingPrefix(remote, level)],
  ];
  for (const [local, tracking] of pairs) {
    const tracked = await listRefs(repo, tracking);
    for (const [ref, sha] of await listRefs(repo, local))
      if (tracked.get(tracking + ref.slice(local.length)) !== sha) return true;
  }
  return false;
}

/**
 * Points each tracking ref at the object the remote now holds, all in one git process however
 * many there are (ynm #278). The batch is one transaction, so if git refuses it (say another
 * process holds one ref's lock) each ref is tried alone and the rest are still recorded.
 */
async function recordPushed(repo: string, updates: Array<[string, string]>): Promise<void> {
  if (updates.length === 0) return;
  const input = updates.map(([ref, sha]) => `update ${ref} ${sha}\n`).join("");
  if ((await gitOrNull(["update-ref", "--stdin"], { cwd: repo, input })) !== null) return;
  for (const [ref, sha] of updates) await gitOrNull(["update-ref", ref, sha], { cwd: repo });
}

/**
 * Fetch into a remote-tracking namespace (never forced into the working refs), fast-forward or
 * `notes merge -s cat_sort_uniq`, push, retry on rejection (ADR-003, ADR-007). Named documents
 * ride along on their own refs and are reconciled by `reconcileDocuments`.
 */
export async function syncDistributed(p: SyncParams): Promise<SyncResult> {
  const dir = levelDir(p.level);
  const local = `${NOTES_PREFIX}/${dir}/`;
  const tracking = `${REMOTE_PREFIX}/${p.remote}/${dir}/`;
  const result: SyncResult = { fetched: 0, merged: [], pushed: [], conflicts: [], retries: 0 };
  // Marks git calls made by sync so an installed pre-push hook does not re-enter sync.
  const env = { ...(await p.env), YNM_SYNC_IN_PROGRESS: "1" };
  const doPull = p.pull ?? true;
  const doPush = p.push ?? true;
  const guard = p.guard ?? ((fn) => fn());
  const remoteUrl = (await gitOrNull(["remote", "get-url", p.remote], { cwd: p.repo }))?.trim();
  if (!remoteUrl) {
    result.skipped = `remote "${p.remote}" not configured; nothing to sync`;
    result.conflicts.push(
      `remote "${p.remote}" is not configured; add it with \`git remote add ${p.remote} <url>\` and sync again`
    );
    return result;
  }

  // A remote configured by `clone --mirror` (`remote.<r>.mirror = true`) refuses explicit push
  // refspecs, and its `+refs/*:refs/*` fetch refspec would also overwrite our working refs and
  // push stale branches. Talk to its URL instead, so only the notes refspecs below apply.
  const mirror =
    (
      await gitOrNull(["config", "--type=bool", "--get", `remote.${p.remote}.mirror`], {
        cwd: p.repo,
      })
    )?.trim() === "true";
  const target = mirror ? remoteUrl : p.remote;

  // A remote added after `ynm init` has no fetch line for memory yet; add it here so nobody has
  // to re-run init. Sync itself fetches explicitly and does not depend on it.
  if (p.level === "distributed" && !mirror && !p.dryRun) {
    const fetchSpec = distributedFetchRefspec(p.remote);
    const fetches =
      (await gitOrNull(["config", "--get-all", `remote.${p.remote}.fetch`], { cwd: p.repo })) ?? "";
    if (!fetches.split("\n").includes(fetchSpec)) {
      await git(["config", "--add", `remote.${p.remote}.fetch`, fetchSpec], { cwd: p.repo });
      result.refspecAdded = fetchSpec;
    }
  }

  let conflicted = new Set<string>();
  // True once a fetch this sync succeeded: only then do the tracking refs say what the remote holds.
  let fetchedOk = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (doPull) {
      // The remote may have no notes at all yet; an empty refspec match is not an error we care about.
      // Documents are fetched with an explicit refspec only; no config line is added for them.
      const docTracking = documentTrackingPrefix(p.remote, p.level);
      const before = await trackedRefs(p.repo, tracking, docTracking);
      // --prune drops a tracking ref whose ref the remote no longer holds (deleted there, or a
      // new remote), so the skip below cannot take it as still there.
      const fetchOut = await gitOrNull(
        [
          "fetch",
          "--quiet",
          "--prune",
          target,
          `+${local}*:${tracking}*`,
          `+${documentPrefix(p.level)}*:${docTracking}*`,
        ],
        { cwd: p.repo, env }
      );
      fetchedOk = fetchOut !== null;
      for (const [ref, sha] of await trackedRefs(p.repo, tracking, docTracking))
        if (before.get(ref) !== sha) result.fetched += 1;
      await guard(async () => {
        const remoteRefs = await listRefs(p.repo, tracking);
        const localRefs = await listRefs(p.repo, local);
        conflicted = await reconcileDocuments(p, env, result);
        for (const [rref, rsha] of remoteRefs) {
          const lref = local + rref.slice(tracking.length);
          const lsha = localRefs.get(lref);
          if (lsha === rsha) continue;
          if (p.dryRun) {
            result.merged.push(lref);
            continue;
          }
          if (!lsha || (await isAncestor(p.repo, lsha, rsha))) {
            await git(["update-ref", lref, rsha, lsha ?? "0".repeat(rsha.length)], { cwd: p.repo });
            result.merged.push(lref);
            continue;
          }
          if (await isAncestor(p.repo, rsha, lsha)) continue;
          try {
            await git(["notes", `--ref=${lref}`, "merge", "-s", "cat_sort_uniq", rref], {
              cwd: p.repo,
              env,
            });
            result.merged.push(lref);
          } catch (err) {
            await gitOrNull(["notes", `--ref=${lref}`, "merge", "--abort"], { cwd: p.repo });
            result.conflicts.push(`${lref}: ${(err as Error).message}`);
          }
        }
      });
    }
    if (!doPush || p.dryRun) return result;
    // What each ref points at before the push: the objects the push sends, and so what to record.
    const localRefs = await listRefs(p.repo, local);
    const notes = [...localRefs.keys()];
    const documents = await pushableDocuments(p, conflicted);
    const documentShas = await listRefs(p.repo, documentPrefix(p.level));
    const pushedShas = new Map([...localRefs, ...documentShas]);
    // Nothing written at this level yet: git rejects a push pattern that matches no refs.
    if (notes.length === 0 && documents.length === 0) return result;
    // Everything already matches what the remote was just seen to hold: skip the push, which would
    // report nothing but still run the repository's pre-push hooks (seconds each, ynm #233). Only
    // after a fetch that succeeded this sync: after a failed one the tracking refs are stale, and
    // the push must run so an unreachable remote still fails. A pull-less sync never fetched.
    const trackedNow = await trackedRefs(
      p.repo,
      tracking,
      documentTrackingPrefix(p.remote, p.level)
    );
    const docs = documentPrefix(p.level);
    const trackedName = (ref: string): string =>
      ref.startsWith(docs)
        ? documentTrackingPrefix(p.remote, p.level) + ref.slice(docs.length)
        : tracking + ref.slice(local.length);
    const differs = (ref: string): boolean =>
      trackedNow.get(trackedName(ref)) !== pushedShas.get(ref);
    if (fetchedOk && ![...notes, ...documents].some(differs)) return result;
    const refspecs = [
      ...(notes.length > 0 ? [`${local}*:${local}*`] : []),
      ...documents.map((ref) => `${ref}:${ref}`),
    ];
    try {
      const out = await git(["push", "--porcelain", target, ...refspecs], { cwd: p.repo, env });
      result.pushed = pushedRefs(out);
      // Push only updates tracking refs that a configured fetch line maps (not documents, not a
      // mirror's URL target), so record what the remote now holds for `hasUnpushed`. Record the
      // objects the push was given, never a re-read of the local ref: a write that lands after
      // the push is not on the remote. A ref already recorded at that object is left alone.
      const updates: Array<[string, string]> = [];
      for (const ref of [...notes, ...documents]) {
        const sha = pushedShas.get(ref);
        if (sha && differs(ref)) updates.push([trackedName(ref), sha]);
      }
      await guard(() => recordPushed(p.repo, updates));
      return result;
    } catch (err) {
      const msg = (err as Error).message;
      if (!/rejected|fetch first|non-fast-forward|failed to push/i.test(msg)) throw err;
      result.retries += 1;
    }
  }
  result.conflicts.push(`push to ${p.remote} still rejected after ${MAX_ROUNDS} rounds`);
  return result;
}

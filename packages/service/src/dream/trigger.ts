import { createHash, randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type DreamConfig, isBrief } from "@ynm/model";
import type { Ynm } from "../ynm.js";
import { unreadForBrief } from "./brief.js";
import { notCovered } from "./covered.js";
import { dream } from "./engine.js";

export type BriefTrigger = DreamConfig["brief"]["trigger"];

const DAY_MS = 86_400_000;
/** How long after a failed run before the trigger tries the namespace again. */
export const DREAM_RETRY_MS = 3_600_000;
/** A lock this old is taken to be left by a crash, whatever its process id now names. */
export const DREAM_LOCK_MAX_MS = 3_600_000;
/** Set in a triggered run's environment, so a hook fired inside it starts nothing. */
export const DREAM_IN_PROGRESS = "YNM_DREAM_IN_PROGRESS";

export interface TriggerPlace {
  /** The ynm home; locks and outcomes live in its `dream` folder. */
  home: string;
  /** The main repository path: one repository's `project/x` is not another's. */
  repo: string;
  now?: number;
}

/** What the last triggered runs of a namespace came to. */
export interface DreamOutcome {
  succeededAt?: string;
  /** Present only while the latest run is a failed one. */
  failedAt?: string;
  error?: string;
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const outcomeFile = (p: TriggerPlace, namespace: string) =>
  join(p.home, "dream", `${hash(`${p.repo}\n${namespace}`)}.json`);
/** By namespace alone: a personal namespace is the same memory from every repository. */
export const dreamLock = (home: string, namespace: string) =>
  join(home, "dream", `${hash(namespace)}.lock`);

export function dreamOutcome(p: TriggerPlace, namespace: string): DreamOutcome {
  try {
    return JSON.parse(readFileSync(outcomeFile(p, namespace), "utf8")) as DreamOutcome;
  } catch {
    return {};
  }
}

interface Lock {
  pid: number;
  at: number;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readIfThere(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

function held(text: string | undefined, now: number): boolean {
  if (text === undefined) return false;
  try {
    const { pid, at } = JSON.parse(text) as Lock;
    return now - at < DREAM_LOCK_MAX_MS && alive(pid);
  } catch {
    return false;
  }
}

export function dreamRunning(home: string, namespace: string, now = Date.now()): boolean {
  return held(readIfThere(dreamLock(home, namespace)), now);
}

/** Takes the namespace's lock, over a crashed run's if there is one; returns how to release it. */
function takeLock(home: string, namespace: string, now: number): (() => void) | undefined {
  const file = dreamLock(home, namespace);
  mkdirSync(join(home, "dream"), { recursive: true });
  const mine = JSON.stringify({ pid: process.pid, at: now, id: randomUUID() });
  const own = `${file}.${randomUUID()}`;
  writeFileSync(own, mine);
  try {
    for (let tries = 0; tries < 2; tries++) {
      try {
        // A link appears whole or not at all, so no other run can read a half-written lock.
        linkSync(own, file);
        return () => {
          if (readIfThere(file) === mine) rmSync(file, { force: true });
        };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
      const stale = readIfThere(file);
      if (held(stale, now)) return undefined;
      const aside = `${own}.stale`;
      try {
        renameSync(file, aside);
      } catch {
        continue;
      }
      // Another run may have replaced the dead lock in between: give its lock back.
      if (readIfThere(aside) !== stale) {
        try {
          linkSync(aside, file);
        } catch {
          // a third run holds it by now
        }
      }
      rmSync(aside, { force: true });
    }
    return undefined;
  } finally {
    rmSync(own, { force: true });
  }
}

/** When the namespace was last briefed: by a triggered run, or as its newest brief shows. */
function lastDreamed(outcome: DreamOutcome, briefs: Array<{ updatedAt: string }>) {
  return [outcome.succeededAt, ...briefs.map((b) => b.updatedAt)]
    .filter((t): t is string => !!t)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
}

async function inNamespace(ynm: Ynm, namespace: string) {
  // `list` takes a prefix.
  const all = await ynm.list({ namespace, includeTombstoned: false });
  return all.filter((m) => m.namespace === namespace);
}

/**
 * Whether a namespace is due: `newMemories` it has not read, or at least one and `maxAgeDays`
 * since it was last briefed (never briefed: since the oldest of them was written).
 */
export async function dreamDue(
  ynm: Ynm,
  namespace: string,
  trigger: BriefTrigger,
  place: TriggerPlace
): Promise<boolean> {
  const now = place.now ?? Date.now();
  const outcome = dreamOutcome(place, namespace);
  if (outcome.failedAt && now - Date.parse(outcome.failedAt) < DREAM_RETRY_MS) return false;
  const memories = await inNamespace(ynm, namespace);
  const unread = unreadForBrief(namespace, memories, now, await notCovered(ynm, memories));
  if (!unread.length) return false;
  if (unread.length >= trigger.newMemories) return true;
  const since =
    lastDreamed(outcome, memories.filter(isBrief)) ??
    unread.map((m) => m.updatedAt).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  return now - Date.parse(since as string) >= trigger.maxAgeDays * DAY_MS;
}

export interface AutoDreamOptions extends TriggerPlace {
  trigger: BriefTrigger;
  env: NodeJS.ProcessEnv;
  /** Starts `ynm dream --auto` detached; injected so tests spawn nothing. */
  launch: (namespace: string) => void;
}

/**
 * Stop hook tail: launches a background brief for each configured namespace that is due and not
 * already being briefed. Never throws; returns the namespaces launched.
 */
export async function autoDreamOnStop(ynm: Ynm, o: AutoDreamOptions): Promise<string[]> {
  const launched: string[] = [];
  if (o.env[DREAM_IN_PROGRESS]) return launched;
  for (const namespace of new Set(o.trigger.namespaces)) {
    if (namespace.startsWith("session/")) continue;
    try {
      if (dreamRunning(o.home, namespace, o.now)) continue;
      if (!(await dreamDue(ynm, namespace, o.trigger, o))) continue;
      o.launch(namespace);
      launched.push(namespace);
    } catch (err) {
      process.stderr.write(`ynm hook: dream of ${namespace} skipped: ${(err as Error).message}\n`);
    }
  }
  return launched;
}

export type AutoDreamResult = { running: true } | { running: false; error?: string };

/**
 * The triggered run: the brief pass over exactly `namespace`, one at a time, its outcome recorded
 * for `ynm status`. A run that could not write the brief is a failed one.
 */
export async function runAutoDream(
  ynm: Ynm,
  namespace: string,
  place: TriggerPlace
): Promise<AutoDreamResult> {
  const now = () => place.now ?? Date.now();
  const release = takeLock(place.home, namespace, now());
  if (!release) return { running: true };
  try {
    let error: string | undefined;
    try {
      if (!ynm.models || !ynm.dreamConfig) throw new Error("no models are configured");
      const report = await dream(
        ynm,
        { passes: ["brief"], namespace },
        { ...ynm.models, config: ynm.dreamConfig, exact: true, now: () => new Date(now()) }
      );
      const pass = report.passes.brief;
      if (pass?.skipped)
        error = pass.notes.join("; ") || "no writer is configured, so no brief was written";
    } catch (err) {
      error = (err as Error).message;
    }
    error = error?.slice(0, 300);
    const at = new Date(now()).toISOString();
    const outcome: DreamOutcome = error
      ? { succeededAt: dreamOutcome(place, namespace).succeededAt, failedAt: at, error }
      : { succeededAt: at };
    writeFileSync(outcomeFile(place, namespace), JSON.stringify(outcome));
    return { running: false, error };
  } finally {
    release();
  }
}

export interface DreamStatus {
  namespace: string;
  /** When it was last briefed; absent when never. */
  lastDreamed?: string;
  running: boolean;
  /** The latest triggered run, when it failed. */
  failed?: { at: string; error: string };
}

export async function dreamStatus(
  ynm: Ynm,
  trigger: BriefTrigger,
  place: TriggerPlace
): Promise<DreamStatus[]> {
  const out: DreamStatus[] = [];
  for (const namespace of new Set(trigger.namespaces)) {
    const outcome = dreamOutcome(place, namespace);
    const briefs = (await inNamespace(ynm, namespace)).filter(isBrief);
    out.push({
      namespace,
      lastDreamed: lastDreamed(outcome, briefs),
      running: dreamRunning(place.home, namespace, place.now),
      failed: outcome.failedAt ? { at: outcome.failedAt, error: outcome.error ?? "" } : undefined,
    });
  }
  return out;
}

import { existsSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { DreamConfigSchema } from "@ynm/model";
import { z } from "zod";
import { isCommitted } from "./committed.js";

export const ShaSchema = z
  .string()
  .regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, "must be a git object id");

export const MountConfigSchema = z
  .object({
    id: z.string().min(1).describe("Mount id, shown on every hit and accepted by `--mount`"),
    level: z.enum(["personal", "distributed"]).describe("Which records the mount accepts"),
    provider: z
      .enum(["git-notes", "fs", "sqlite", "memory", "s3", "mcp"])
      .default("git-notes")
      .describe(
        "Record store provider for this mount; `mcp` is a hosted ynm reached over MCP, signed in with `ynm login <id>`"
      ),
    path: z
      .string()
      .min(1)
      .optional()
      .describe("Repository or directory path; required by every provider but `s3` and `mcp`"),
    url: z
      .string()
      .url()
      .optional()
      .describe("`mcp` only: the hosted store's MCP endpoint, ending in /mcp"),
    anchor: ShaSchema.optional().describe("Anchor commit for this mount's notes"),
    remote: z.string().optional().describe("Remote used when syncing this mount"),
    bucket: z.string().min(1).optional().describe("`s3` only: the bucket that holds the store"),
    prefix: z
      .string()
      .optional()
      .describe("`s3` only: key prefix the store's objects sit under; default the bucket root"),
    region: z
      .string()
      .optional()
      .describe("`s3` only: AWS region of the bucket; default from the AWS environment"),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.provider === "s3" && !m.bucket)
      ctx.addIssue({ code: "custom", path: ["bucket"], message: "an s3 mount needs a bucket" });
    if (m.provider === "mcp") {
      if (!m.url)
        ctx.addIssue({ code: "custom", path: ["url"], message: "an mcp mount needs a url" });
      if (m.level !== "distributed")
        ctx.addIssue({
          code: "custom",
          path: ["level"],
          message: "an mcp mount is distributed: a hosted store is shared",
        });
      return;
    }
    if (m.provider !== "s3" && !m.path)
      ctx.addIssue({
        code: "custom",
        path: ["path"],
        message: `a ${m.provider} mount needs a path`,
      });
  });
export type MountConfig = z.infer<typeof MountConfigSchema>;

/** Default redaction patterns applied before any distributed write (ADR-007). */
export const DEFAULT_REDACTION = [
  "-----BEGIN [A-Z ]*PRIVATE KEY-----",
  "AKIA[0-9A-Z]{16}",
  "gh[pousr]_[A-Za-z0-9]{20,}",
  "(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}",
  "xox[baprs]-[A-Za-z0-9-]{10,}",
  "(?i)bearer\\s+[A-Za-z0-9._-]{20,}",
];

export const SyncConfigSchema = z
  .object({
    auto: z
      .boolean()
      .default(false)
      .describe("Sync distributed memory in the background from the client Stop hook"),
    intervalMinutes: z
      .number()
      .int()
      .min(5)
      .max(1440)
      .default(5)
      .describe(
        "Least minutes between automatic syncs of a repository; from 5, because the Stop hook opens the store once per 5 minutes per session, to 1440, a day"
      ),
  })
  .strict();
export type SyncConfig = z.infer<typeof SyncConfigSchema>;

export const ContextTagSchema = z
  .object({
    tag: z.string().min(1).describe("A tag whose newest memories go in after the pinned ones"),
    limit: z
      .union([z.number().int().positive(), z.literal("since-start")])
      .describe(
        'How many of them to show, or "since-start" for all written since this namespace\'s last session start on this machine'
      ),
  })
  .strict();
export type ContextTag = z.infer<typeof ContextTagSchema>;

export const ContextConfigSchema = z
  .object({
    // Any string: an unknown size is reported when it is read, never a config error.
    size: z
      .string()
      .optional()
      .describe(
        "Context block size: small, medium or large; overridden by --memory and AGENT_MEMORY_SIZE"
      ),
    tags: z.array(ContextTagSchema).default([]).describe("Tags listed first, in this order"),
  })
  .strict();
export type ContextConfig = z.infer<typeof ContextConfigSchema>;

export const YnmConfigSchema = z
  .object({
    anchor: ShaSchema.optional().describe("Anchor commit for this repository's distributed notes"),
    remote: z.string().default("origin").describe("Remote used by sync"),
    provider: z
      .enum(["git-notes", "fs", "sqlite", "memory"])
      .default("git-notes")
      .describe("Default provider"),
    personalStore: z
      .string()
      .optional()
      .describe(
        "Path of the personal bare repo; default ~/.ynm/store.git. Ignored in a committed file"
      ),
    userId: z.string().optional().describe("Used for the default personal namespace user/<id>"),
    actor: z.string().optional().describe("Provenance actor for writes from this machine"),
    redaction: z
      .array(z.string())
      .default(DEFAULT_REDACTION)
      .describe("Regex patterns that block distributed writes. A committed file only adds to them"),
    mounts: z
      .array(MountConfigSchema)
      .optional()
      .describe("Explicit extra mounts (org stores, hosted stores). Ignored in a committed file"),
    hooks: z.boolean().default(true).describe("Install git hooks on init"),
    index: z.enum(["sqlite-fts", "memory"]).default("sqlite-fts").describe("Index implementation"),
    dream: DreamConfigSchema.prefault({}).describe("Judge, Writer and consolidation thresholds"),
    sync: SyncConfigSchema.prefault({}).describe("Automatic sync from the client Stop hook"),
    context: ContextConfigSchema.prefault({}).describe("The session-start context block"),
  })
  .strict();
export type YnmConfig = z.infer<typeof YnmConfigSchema>;

export interface ConfigSources {
  /** Home for ~/.ynm; defaults to YNM_HOME or the OS home. */
  home: string;
  /** Main repository path, when inside a git repo. */
  repo?: string;
  /** Current work tree path, when it differs from repo. */
  worktree?: string;
}

export interface LoadedConfig {
  config: YnmConfig;
  files: string[];
  home: string;
}

function readJson(file: string): Record<string, unknown> | null {
  if (!existsSync(file)) return null;
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null)
    throw new Error(`${file}: expected a JSON object`);
  return parsed as Record<string, unknown>;
}

/** Keys a committed file may not set: they choose where memory is kept and sent. */
const USER_ONLY_KEYS = ["mounts", "personalStore"] as const;

/**
 * The `dream` keys a committed file may not set: they choose who reads the memory a dream sends
 * (the judge, the writer, their address and key, whether a hosted judge sees personal memory, and
 * whether the share pass runs), or start a dream that nobody asked for (the automatic brief's trigger).
 */
const USER_ONLY_DREAM_KEYS = [
  ["judge"],
  ["typesafe", "apiKeyEnv"],
  ["writer"],
  ["openai", "baseUrl"],
  ["openai", "apiKeyEnv"],
  ["claude", "useApiKey"],
  ["hostedJudgePersonal"],
  ["brief", "trigger"],
  ["share"],
] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `over` on top of `under`, object by object, so what `over` leaves out survives. */
function overlay(
  under: Record<string, unknown>,
  over: Record<string, unknown>
): Record<string, unknown> {
  const merged = Object.entries(over).map(([key, value]) => {
    const prior = under[key];
    return [key, isObject(value) && isObject(prior) ? overlay(prior, value) : value];
  });
  return { ...under, ...Object.fromEntries(merged) };
}

/**
 * A committed file's layer, made safe to merge: its user-only keys are dropped, its redaction
 * patterns are added to the earlier ones instead of replacing them, and the rest of its `dream`
 * block goes on top of the earlier one, so leaving a key out does not undo the user's choice.
 */
function fromCommittedFile(
  layer: Record<string, unknown>,
  earlier: Record<string, unknown>
): Record<string, unknown> {
  const safe = { ...layer };
  for (const key of USER_ONLY_KEYS) delete safe[key];
  // Anything but a list is left for the schema to refuse.
  if (Array.isArray(safe.redaction)) {
    const kept = Array.isArray(earlier.redaction) ? earlier.redaction : DEFAULT_REDACTION;
    safe.redaction = [...new Set([...kept, ...safe.redaction])];
  }
  const dream = safe.dream;
  // Anything else is not a dream block: leave it for the schema to refuse.
  if (!isObject(dream)) return safe;
  for (const path of USER_ONLY_DREAM_KEYS) {
    const [first, second] = path;
    if (second === undefined) delete dream[first];
    else if (isObject(dream[first])) delete (dream[first] as Record<string, unknown>)[second];
  }
  return { ...safe, dream: overlay(isObject(earlier.dream) ? earlier.dream : {}, dream) };
}

export function ynmHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.YNM_HOME ?? join(homedir(), ".ynm");
}

/**
 * Secrets live in `<home>/env` (KEY=VALUE lines, mode 600, never in a repo) and are loaded into
 * the process environment without overriding values already set. Keys are never logged.
 */
export function loadEnvFile(
  dir: string,
  env: NodeJS.ProcessEnv = process.env,
  name = "env"
): string[] {
  const file = join(dir, name);
  if (!existsSync(file)) return [];
  const loaded: string[] = [];
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1] as string;
    let value = (m[2] as string).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    )
      value = value.slice(1, -1);
    if (env[key] === undefined) {
      env[key] = value;
      loaded.push(key);
    }
  }
  return loaded;
}

export function configPaths(src: ConfigSources): { global: string; repo?: string; local?: string } {
  return {
    global: join(src.home, "config.json"),
    repo: src.repo ? join(src.repo, ".ynm", "config.json") : undefined,
    local: join(src.worktree ?? src.repo ?? "", ".ynm", "config.local.json"),
  };
}

/**
 * defaults → ~/.ynm/config.json → <repo>/.ynm/config.json → <worktree>/.ynm/config.local.json
 * → YNM_* environment (ADR-009). Later layers override earlier ones key by key. The repository's
 * config.json, and a config.local.json that git tracks, are committed files: see
 * `fromCommittedFile`.
 */
export function loadConfig(src: ConfigSources, env: NodeJS.ProcessEnv = process.env): LoadedConfig {
  const paths = configPaths(src);
  const files: string[] = [];
  let merged: Record<string, unknown> = {};
  for (const file of [
    paths.global,
    paths.repo,
    src.repo || src.worktree ? paths.local : undefined,
  ]) {
    if (!file) continue;
    const layer = readJson(file);
    if (layer) {
      // The repository's config is shared whether or not it is committed yet; the local one is
      // the user's own unless git tracks it.
      const committed = file === paths.repo || (file === paths.local && isCommitted(file));
      merged = { ...merged, ...(committed ? fromCommittedFile(layer, merged) : layer) };
      files.push(file);
    }
  }
  const fromEnv: Record<string, unknown> = {};
  if (env.YNM_ANCHOR) fromEnv.anchor = env.YNM_ANCHOR;
  if (env.YNM_REMOTE) fromEnv.remote = env.YNM_REMOTE;
  if (env.YNM_PROVIDER) fromEnv.provider = env.YNM_PROVIDER;
  if (env.YNM_PERSONAL_STORE) fromEnv.personalStore = env.YNM_PERSONAL_STORE;
  if (env.YNM_USER) fromEnv.userId = env.YNM_USER;
  if (env.YNM_ACTOR) fromEnv.actor = env.YNM_ACTOR;
  if (env.YNM_INDEX) fromEnv.index = env.YNM_INDEX;
  if (env.YNM_MOUNTS) fromEnv.mounts = mountsFromEnv(env.YNM_MOUNTS);
  merged = { ...merged, ...fromEnv };
  const config = YnmConfigSchema.parse(merged);
  config.userId ??= safeUsername();
  config.personalStore ??= join(src.home, "store.git");
  config.actor ??= `user:${config.userId}`;
  return { config, files, home: src.home };
}

/**
 * `YNM_MOUNTS`: the `mounts` array as JSON, for hosts configured by environment alone (a
 * container or a Lambda function with no config file). It replaces `mounts` from files.
 */
function mountsFromEnv(raw: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `YNM_MOUNTS is not valid JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!Array.isArray(parsed)) throw new Error("YNM_MOUNTS must be a JSON array of mounts");
  return parsed;
}

function safeUsername(): string {
  try {
    return (
      userInfo()
        .username.toLowerCase()
        .replace(/[^a-z0-9._-]/g, "-") || "me"
    );
  } catch {
    return "me";
  }
}

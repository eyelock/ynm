import { appendFileSync } from "node:fs";
import { ME, NamespaceSchema, parseNamespaceShares, userNamespace } from "@ynm/model";

/**
 * Where a note with no namespace is saved. The settings are read from the environment only, so a
 * config file, committed or not, cannot set them.
 */
export const SAVE_NAMESPACE_ENV = "YNM_NAMESPACE";
/** The namespaces a load reads when none is named, comma or space separated. */
export const CONTEXT_NAMESPACES_ENV = "YNM_CONTEXT_NAMESPACES";

export interface SessionSettings {
  /** `<namespace>` or `@me`, as set. */
  saveNamespace?: string;
  /** Each `<namespace>[=<percent>%]` or `@me[=<percent>%]`, as set. */
  contextNamespaces?: string;
}

/** The settings of this process; an empty or blank variable is not set. */
export function sessionSettings(env: NodeJS.ProcessEnv): SessionSettings {
  return {
    saveNamespace: env[SAVE_NAMESPACE_ENV]?.trim() || undefined,
    contextNamespaces: env[CONTEXT_NAMESPACES_ENV]?.trim() || undefined,
  };
}

/** `@me`, with or without a share, is the user's own namespace. */
export function expandMe(value: string, userId: string): string {
  return value === ME || value.startsWith(`${ME}=`)
    ? `${userNamespace(userId)}${value.slice(ME.length)}`
    : value;
}

/**
 * The save setting, checked. A bad value throws rather than being passed over: saving somewhere
 * else is the thing the setting is there to stop.
 */
export function parseSaveSetting(raw: string): string {
  if (raw !== ME && !NamespaceSchema.safeParse(raw).success)
    throw new Error(`${SAVE_NAMESPACE_ENV}: bad namespace "${raw}"`);
  return raw;
}

/** The load setting as a list, checked; a bad value throws, so nothing else is loaded instead. */
export function parseContextSetting(raw: string): string[] {
  const list = raw.split(/[\s,]+/).filter(Boolean);
  try {
    if (!list.length) throw new Error("names no namespace");
    parseNamespaceShares(list);
  } catch (err) {
    throw new Error(`${CONTEXT_NAMESPACES_ENV}: ${(err as Error).message}`);
  }
  return list;
}

const shellQuote = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`;

/**
 * Passes the settings on to the shell commands a client runs later in the session, where it offers
 * a file for that (Claude Code's CLAUDE_ENV_FILE). A value that does not parse is not passed on.
 */
export function passSettingsOn(env: NodeJS.ProcessEnv): void {
  const file = env.CLAUDE_ENV_FILE;
  if (!file) return;
  const { saveNamespace, contextNamespaces } = sessionSettings(env);
  const lines: string[] = [];
  if (saveNamespace)
    lines.push(`export ${SAVE_NAMESPACE_ENV}=${shellQuote(parseSaveSetting(saveNamespace))}`);
  if (contextNamespaces)
    lines.push(
      `export ${CONTEXT_NAMESPACES_ENV}=${shellQuote(parseContextSetting(contextNamespaces).join(","))}`
    );
  if (lines.length) appendFileSync(file, `${lines.join("\n")}\n`);
}

/** What `ynm client install` was asked to set for the client's sessions. */
export interface RequestedSettings {
  saveNamespace?: string;
  loadNamespaces?: string[];
}

/** The requested settings as variables, checked; empty when none was asked for. */
export function settingsVariables(requested: RequestedSettings = {}): Record<string, string> {
  const out: Record<string, string> = {};
  const { saveNamespace, loadNamespaces } = requested;
  if (saveNamespace !== undefined) out[SAVE_NAMESPACE_ENV] = parseSaveSetting(saveNamespace);
  if (loadNamespaces?.length)
    out[CONTEXT_NAMESPACES_ENV] = parseContextSetting(loadNamespaces.join(",")).join(",");
  return out;
}

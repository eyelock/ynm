/**
 * @ynm/mcp: server entry. `ynm-mcp --stdio` (default) or
 * `ynm-mcp --http [--port N] [--host H] [--token T] [--no-auth] [--no-personal] [--dream-every 15m] [--sync-every 5m]`.
 * Hosted auth comes from the environment (see auth.ts): YNM_MCP_TOKEN, YNM_OAUTH_INTROSPECTION_URL
 * or YNM_JWKS_URL.
 */
import { DEFAULT_REDACTION, ensureLocalToken, ynmHome } from "@ynm/service";
import { shutdownTelemetry, startTelemetry } from "@ynm/telemetry";
import { type AuthConfig, authFromEnv, protectedResourceFor, verifierFor } from "./auth.js";
import { hostedAudit } from "./identity.js";
import { parseEvery, startScheduler } from "./scheduler.js";
import { createYnmServer, serviceCache } from "./server.js";
import { startHttp } from "./transport/http.js";
import { startStdio } from "./transport/stdio.js";
import { RELEASE_VERSION } from "./version.js";

export * from "./auth.js";
export * from "./scheduler.js";
export { createYnmServer, serverInstructions, serviceCache } from "./server.js";
export {
  createFrontDoor,
  createWebHandler,
  type FrontDoorOptions,
  type FrontDoorResult,
  type HttpHandle,
  type HttpOptions,
  startHttp,
  type WebHandler,
  type WebHandlerOptions,
} from "./transport/http.js";
export { startStdio } from "./transport/stdio.js";
export { RELEASE_VERSION } from "./version.js";

export const MCP_TOOLS = [
  "memory_remember",
  "memory_recall",
  "memory_context",
  "memory_supersede",
  "memory_annotate",
  "memory_forget",
  "memory_session",
  "memory_consolidate",
  "memory_brief",
  "memory_consent",
  "memory_review",
  "memory_sync",
  "memory_status",
  "memory_people",
] as const;

export interface CliArgs {
  mode: "stdio" | "http";
  cwd: string;
  port?: number;
  host?: string;
  token?: string;
  allowOrigin?: string[];
  allowHost?: string[];
  rejectLegacy: boolean;
  noAuth: boolean;
  noPersonal: boolean;
  dreamEvery?: string;
  syncEvery?: string;
  version: boolean;
}

export function parseArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): CliArgs {
  const value = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const list = (flag: string): string[] | undefined =>
    value(flag)
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    mode: argv.includes("--http") ? "http" : "stdio",
    cwd: value("--cwd") ?? process.cwd(),
    port: value("--port") ? Number(value("--port")) : env.PORT ? Number(env.PORT) : undefined,
    host: value("--host") ?? env.YNM_HTTP_HOST,
    token: value("--token"),
    allowOrigin: list("--allow-origin") ?? list("--allow-origin"),
    allowHost:
      list("--allow-host") ??
      (env.YNM_ALLOWED_HOSTS ? env.YNM_ALLOWED_HOSTS.split(",").map((s) => s.trim()) : undefined),
    rejectLegacy: argv.includes("--modern-only"),
    noAuth: argv.includes("--no-auth"),
    noPersonal: argv.includes("--no-personal"),
    dreamEvery: value("--dream-every") ?? env.YNM_DREAM_EVERY,
    syncEvery: value("--sync-every") ?? env.YNM_SYNC_EVERY,
    version: argv.includes("--version"),
  };
}

/** True for a bind address only this machine can reach. */
export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

/**
 * ADR-017: the server is never open by accident. With no authentication configured it may bind
 * only a loopback address, unless `--no-auth` says the operator means it.
 */
export function assertNotOpenByAccident(authMode: string, host: string, noAuth: boolean): void {
  if (authMode !== "none" || noAuth || isLoopbackHost(host)) return;
  throw new Error(
    `No authentication is configured and the server would listen on ${host}, which other machines can reach. Set YNM_JWKS_URL, YNM_OAUTH_INTROSPECTION_URL or YNM_MCP_TOKEN (or pass --token); --no-auth serves without authentication, for tests and demos only`
  );
}

/**
 * ADR-017: a loopback server with no auth configured runs on the local token, made on first use,
 * unless the operator asked for none with --no-auth.
 */
export function resolveHttpAuth(
  configured: AuthConfig,
  host: string,
  noAuth: boolean,
  home: string = ynmHome()
): { auth: AuthConfig; local?: ReturnType<typeof ensureLocalToken> } {
  if (configured.mode !== "none" || noAuth || !isLoopbackHost(host)) return { auth: configured };
  const local = ensureLocalToken(home);
  return { auth: { mode: "local-token", tokens: [local.token] }, local };
}

/** The start-up line about the local token: the file's path, never the token, which would reach logs. */
export function localTokenNotice(local: { created: boolean; path: string }): string {
  return local.created
    ? `ynm-mcp: new local token written to ${local.path} (readable only by you)`
    : `ynm-mcp: requests need the local token in ${local.path}`;
}

export async function main(argv: readonly string[]): Promise<void> {
  const args = parseArgs(argv);
  if (args.version) {
    process.stdout.write(`ynm-mcp ${RELEASE_VERSION}\n`);
    return;
  }
  if (args.mode === "http") {
    assertNotOpenByAccident(
      (args.token ? { mode: "bearer" } : authFromEnv()).mode,
      args.host ?? "localhost",
      args.noAuth
    );
  }
  // Telemetry starts before the store opens, so store calls are spans; with no OTLP endpoint and
  // no ynr spool nothing is loaded (ADR-018). A server is long-lived, so with neither it looks
  // for the spool again once a minute.
  // A stdio server ends when its client closes stdin, so its exports are bounded as a command's.
  await startTelemetry({
    version: RELEASE_VERSION,
    redaction: DEFAULT_REDACTION,
    bridgeConsole: true,
    recheck: true,
    server: true,
    exportTimeoutMs: args.mode === "stdio" ? 2000 : undefined,
  });
  const opts = { cwd: args.cwd, noPersonal: args.noPersonal };
  const getYnm = serviceCache(opts);
  // Open the store up front so the instructions name the levels actually served; a store that
  // fails to open still serves, and each tool call reports the failure.
  const levels = await getYnm().then(
    (y) => [...new Set(y.mounts.map((m) => m.level))],
    () => undefined
  );
  const stdio = args.mode === "stdio";
  const factory = () =>
    createYnmServer({ ...opts, levels, stdio, version: RELEASE_VERSION }, getYnm);
  if (args.mode === "http") {
    const host = args.host ?? "localhost";
    const { auth, local } = resolveHttpAuth(
      args.token ? { mode: "bearer", tokens: [args.token] } : authFromEnv(),
      host,
      args.noAuth
    );
    if (local) console.error(localTokenNotice(local));
    const requiredScopes = process.env.YNM_REQUIRED_SCOPES?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const scheduler = startScheduler(getYnm, {
      dreamEveryMs: parseEvery(args.dreamEvery),
      syncEveryMs: parseEvery(args.syncEvery),
    });
    // Bind to all interfaces only when asked; then the Host header is whatever the operator allows.
    const allowedHosts =
      args.allowHost ?? (host === "0.0.0.0" || host === "::" ? ["*"] : undefined);
    const handle = await startHttp(factory, {
      port: args.port,
      host,
      verifier: verifierFor(auth),
      requiredScopes,
      protectedResource: protectedResourceFor(auth, process.env, requiredScopes),
      allowedOrigins: args.allowOrigin,
      allowedHosts,
      rejectLegacy: args.rejectLegacy,
      health: () => ({ auth: auth.mode, scheduler: scheduler.stats }),
      ...hostedAudit(process.env, auth.mode !== "none" && auth.mode !== "local-token", getYnm),
    });
    console.error(`ynm-mcp auth: ${auth.mode}`);
    if (auth.mode === "none" && !isLoopbackHost(host)) {
      console.error(
        "ynm-mcp warning: --no-auth on a reachable address; anyone who can connect can read and write memory"
      );
    }
    const shutdown = async () => {
      scheduler.stop();
      await handle.close();
      await shutdownTelemetry();
      process.exit(0);
    };
    process.once("SIGINT", () => void shutdown());
    process.once("SIGTERM", () => void shutdown());
    return;
  }
  startStdio(factory, { rejectLegacy: args.rejectLegacy });
}

/**
 * @ynm/mcp on AWS Lambda: `handler(event, context)` serves Function URL requests (payload format
 * 2.0) through the same front door and MCP handler as the Node server, and runs scheduled work
 * sent by EventBridge Scheduler as `{ "ynm": "dream" | "compact" | "health" }`.
 *
 * Configuration comes from the environment alone. `YNM_PUBLIC_URL` is required: the Host the
 * function sees is AWS's, not the one clients use. The service is opened once per instance, with
 * its index under `YNM_HOME` (default `/tmp/ynm`); the personal mount is never opened.
 */
import { mkdirSync } from "node:fs";
import { DEFAULT_REDACTION, type Ynm } from "@ynm/service";
import type { RecordLog, ShardKey } from "@ynm/store";
import { flushTelemetry, startTelemetry } from "@ynm/telemetry";
import { authFromEnv, protectedResourceFor, verifierFor } from "./auth.js";
import { hostedAudit } from "./identity.js";
import { startScheduler } from "./scheduler.js";
import { createYnmServer, serviceCache } from "./server.js";
import { createWebHandler, requestSpan } from "./transport/http.js";
import {
  consoleSink,
  formatRequestLine,
  type LogSink,
  levelFor,
  type RequestLogEntry,
  type RequestSeen,
  rpcFromBody,
  rpcFromHeaders,
} from "./transport/request-log.js";
import { RELEASE_VERSION } from "./version.js";

/** A Lambda Function URL request, payload format 2.0 (the fields ynm reads). */
export interface FunctionUrlEvent {
  version?: string;
  rawPath: string;
  rawQueryString?: string;
  /** Lower-cased names; repeated headers arrive comma-joined. */
  headers?: Record<string, string | undefined>;
  /** Cookie headers arrive here, not in `headers`. */
  cookies?: string[];
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: {
    http: { method: string };
    domainName?: string;
    requestId?: string;
    /** When the gateway or Function URL received the request, in epoch milliseconds. */
    timeEpoch?: number;
  };
}

/**
 * API Gateway's integration timeout (infra/aws/lambda/api.tf). Its clock starts when the request
 * arrives, so it also counts a cold start's init, which the function's own remaining time does
 * not: a cold request can reach the client as a 504 while the handler still has time left.
 */
export const GATEWAY_TIMEOUT_MS = 30_000;
/** How long before a deadline the handler stops reading and answers with what it has. */
const DEADLINE_MARGIN_MS = 1_000;

/**
 * How long the handler may spend on a request's body, and which limit binds: the function's
 * remaining time, or the gateway's, measured from when the request arrived (`timeEpoch`).
 */
export function responseBudget(
  now: number,
  remainingMs: number | undefined,
  timeEpoch: number | undefined,
  gatewayTimeoutMs = GATEWAY_TIMEOUT_MS
): { timeoutMs?: number; bound?: "timeout" | "gateway"; waited?: number } {
  const fn = remainingMs === undefined ? undefined : remainingMs - DEADLINE_MARGIN_MS;
  const waited = timeEpoch === undefined ? undefined : Math.max(0, now - timeEpoch);
  const gw = waited === undefined ? undefined : gatewayTimeoutMs - waited - DEADLINE_MARGIN_MS;
  if (fn === undefined && gw === undefined) return { waited };
  const bound = gw !== undefined && (fn === undefined || gw < fn) ? "gateway" : "timeout";
  const ms = bound === "gateway" ? (gw as number) : (fn as number);
  return { timeoutMs: Math.max(0, ms), bound, waited };
}

/** A Function URL response, payload format 2.0. */
export interface FunctionUrlResult {
  statusCode: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: string;
  isBase64Encoded: boolean;
}

export const SCHEDULED_TASKS = ["dream", "compact", "health"] as const;
export type ScheduledTask = (typeof SCHEDULED_TASKS)[number];

/** What an EventBridge Scheduler target sends: its JSON input, as is. */
export interface ScheduledEvent {
  ynm: ScheduledTask;
}

export interface ScheduledResult {
  ynm: ScheduledTask;
  status: "ok";
  [key: string]: unknown;
}

/** The part of the Lambda context ynm uses. */
export interface LambdaContext {
  getRemainingTimeInMillis?: () => number;
  /** The invocation's id, the one Lambda prints on each of its own log lines. */
  awsRequestId?: string;
}

export type LambdaHandler = (
  event: unknown,
  context?: LambdaContext
) => Promise<FunctionUrlResult | ScheduledResult>;

export function isFunctionUrlEvent(event: unknown): event is FunctionUrlEvent {
  const e = event as Partial<FunctionUrlEvent> | null;
  return (
    typeof e === "object" &&
    e !== null &&
    typeof e.rawPath === "string" &&
    typeof e.requestContext?.http?.method === "string"
  );
}

export function isScheduledEvent(event: unknown): event is { ynm: unknown } {
  return typeof event === "object" && event !== null && "ynm" in event;
}

/**
 * A Function URL event as a web `Request`. The URL and Host are the public ones (`publicUrl`),
 * because the function is reached through AWS's own host name, often behind a CDN.
 */
export function toRequest(event: FunctionUrlEvent, publicUrl: URL): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(event.headers ?? {}))
    if (value !== undefined) headers.set(name, value);
  if (event.cookies?.length) headers.set("cookie", event.cookies.join("; "));
  headers.set("host", publicUrl.host);
  const query = event.rawQueryString ? `?${event.rawQueryString}` : "";
  const url = new URL(`${publicUrl.origin}${event.rawPath || "/"}${query}`);
  const method = event.requestContext.http.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD" && event.body !== undefined;
  return new Request(url, {
    method,
    headers,
    body: hasBody
      ? event.isBase64Encoded
        ? Buffer.from(event.body as string, "base64")
        : (event.body as string)
      : undefined,
  });
}

const TEXTUAL =
  /^(text\/|application\/(json|[\w.+-]+\+json|javascript|xml|[\w.+-]+\+xml|x-www-form-urlencoded))/i;

/**
 * Reads a body to the end, or until `timeoutMs` passes: a stream that never ends (a
 * notification stream) is cut off with what it had sent, rather than running the function out.
 * `truncated` says it was cut off.
 */
async function readBody(
  res: Response,
  timeoutMs?: number
): Promise<{ bytes: Buffer; truncated: boolean }> {
  if (!res.body) return { bytes: Buffer.alloc(0), truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  const deadline = timeoutMs === undefined ? undefined : Date.now() + timeoutMs;
  let truncated = false;
  for (;;) {
    let timer: NodeJS.Timeout | undefined;
    const timeout =
      deadline === undefined
        ? undefined
        : new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
          });
    const next = await (timeout ? Promise.race([reader.read(), timeout]) : reader.read());
    clearTimeout(timer);
    if (next === null) {
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    if (next.done) break;
    chunks.push(next.value);
  }
  return { bytes: Buffer.concat(chunks), truncated };
}

/** A web `Response` as a buffered Function URL result; binary bodies go base64. */
export async function toResult(
  res: Response,
  opts: { timeoutMs?: number } = {}
): Promise<FunctionUrlResult> {
  return (await bufferResult(res, opts)).result;
}

/**
 * `toResult`, also saying whether the body was cut off at `timeoutMs`. A cut-off response still
 * goes out with its status and what was sent, so the client sees a short body, not an error.
 */
export async function bufferResult(
  res: Response,
  opts: { timeoutMs?: number } = {}
): Promise<{ result: FunctionUrlResult; truncated: boolean }> {
  const headers: Record<string, string> = {};
  res.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value;
  });
  const cookies = res.headers.getSetCookie();
  const { bytes, truncated } = await readBody(res, opts.timeoutMs);
  const textual = bytes.length === 0 || TEXTUAL.test(res.headers.get("content-type") ?? "");
  return {
    result: {
      statusCode: res.status,
      headers,
      ...(cookies.length ? { cookies } : {}),
      body: textual ? bytes.toString("utf8") : bytes.toString("base64"),
      isBase64Encoded: !textual,
    },
    truncated,
  };
}

/** The JSON-RPC method(s) and tool of a Function URL request: the standard headers, else the body. */
function rpcOf(event: FunctionUrlEvent, request: Request) {
  const fromHeaders = rpcFromHeaders(request.headers);
  if (fromHeaders.rpc || request.method !== "POST" || event.body === undefined) return fromHeaders;
  return rpcFromBody(
    event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body
  );
}

export interface LambdaConfig {
  publicUrl: URL;
  /** The environment the service is opened with: the given one plus Lambda defaults. */
  env: NodeJS.ProcessEnv;
  home: string;
}

/** Reads and checks the function's environment; throws with what to set when it is unusable. */
export function lambdaConfig(env: NodeJS.ProcessEnv = process.env): LambdaConfig {
  const raw = env.YNM_PUBLIC_URL?.trim();
  if (!raw)
    throw new Error(
      "YNM_PUBLIC_URL is not set. Set it to the URL clients use to reach this function, e.g. https://memory.example.com/mcp"
    );
  let publicUrl: URL;
  try {
    publicUrl = new URL(raw);
  } catch {
    throw new Error(`YNM_PUBLIC_URL is not a URL: "${raw}"`);
  }
  if (publicUrl.protocol !== "https:" && publicUrl.protocol !== "http:")
    throw new Error(`YNM_PUBLIC_URL must be an http or https URL: "${raw}"`);
  const home = env.YNM_HOME || "/tmp/ynm";
  return {
    publicUrl,
    home,
    env: { ...env, YNM_HOME: home, YNM_NO_CLAUDE_CLI: env.YNM_NO_CLAUDE_CLI ?? "1" },
  };
}

type Compactable = RecordLog & {
  compact?: (shard: ShardKey, opts?: Record<string, unknown>) => Promise<unknown>;
};

/** Runs each mount's provider compaction over its shards, where the provider has one. */
export async function compactMounts(ynm: Ynm): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const mount of ynm.mounts) {
    const log = mount.log as Compactable;
    if (typeof log.compact !== "function") {
      out.push({
        mount: mount.id,
        provider: log.provider,
        compacted: false,
        reason: `the ${log.provider} provider has no compaction; nothing to do`,
      });
      continue;
    }
    const shards = await log.shards();
    const results: unknown[] = [];
    for (const s of shards)
      results.push(
        await log.compact({
          level: s.level,
          namespace: s.namespace,
          type: s.type,
          bucket: s.bucket,
        })
      );
    out.push({
      mount: mount.id,
      provider: log.provider,
      compacted: true,
      shards: shards.length,
      results,
    });
  }
  return out;
}

/** The parts of `process` crash logging hooks into; a fake in tests. */
export interface CrashProcess {
  on(event: "exit", listener: (code: number) => void): unknown;
  on(event: "uncaughtExceptionMonitor", listener: (err: unknown, origin: string) => void): unknown;
  once(event: "SIGTERM", listener: () => void): unknown;
  kill(pid: number, signal: string): unknown;
  pid: number;
  report?: object;
}

/**
 * Logs why the process is going away, which Lambda itself does not: an invocation that ends in
 * `Runtime.ExitError` otherwise leaves no line at all. Each line says what the instance was doing
 * (`doing`). Nothing here changes how the process exits: the exception monitor only observes, and
 * SIGTERM is re-raised once logged. A fatal V8 error (out of memory, an abort) is reported on
 * stderr as one line, without the environment, which holds the secrets read from SSM.
 */
export function installCrashLogging(
  log: (msg: string) => void,
  doing: () => string,
  proc: CrashProcess = process as unknown as CrashProcess
): void {
  const safe = (msg: string) => {
    try {
      log(`${msg} (${doing()})`);
    } catch {}
  };
  proc.on("uncaughtExceptionMonitor", (err, origin) => {
    safe(`crash: ${origin}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  });
  proc.on("exit", (code) => safe(`process exiting with code ${code}`));
  proc.once("SIGTERM", () => {
    safe("process received SIGTERM");
    proc.kill(proc.pid, "SIGTERM");
  });
  if (proc.report)
    Object.assign(proc.report, {
      reportOnFatalError: true,
      filename: "stderr",
      compact: true,
      excludeEnv: true,
      excludeNetwork: true,
    });
}

let crashLogging = false;

export interface LambdaHandlerOptions {
  env?: NodeJS.ProcessEnv;
  /** Replaces the service opened from the environment (tests). */
  getYnm?: () => Promise<Ynm>;
  /** No logging to stderr (tests). */
  quiet?: boolean;
  /** Where the handler's own log lines go (tests); the console by default, nowhere when quiet. */
  log?: LogSink;
  /** Hooks crash logging into this instead of the process (tests); quiet does not turn it off. */
  crashProcess?: CrashProcess;
}

/**
 * Builds the handler for one Lambda instance: configuration is checked now, the service is
 * opened on first use and kept for the instance's life, and each request gets a fresh MCP server.
 */
export function createLambdaHandler(opts: LambdaHandlerOptions = {}): LambdaHandler {
  const cfg = lambdaConfig(opts.env ?? process.env);
  mkdirSync(cfg.home, { recursive: true });
  const serverOpts = { cwd: cfg.home, env: cfg.env, noPersonal: true };
  // Telemetry loads only when an OTLP endpoint is set (ADR-018). The store waits for it, so its
  // calls are spans; it never fails the function.
  const telemetry = startTelemetry({
    version: RELEASE_VERSION,
    env: cfg.env,
    redaction: DEFAULT_REDACTION,
    bridgeConsole: !opts.quiet,
    server: true,
  });
  let opened = false;
  const open = opts.getYnm ?? serviceCache(serverOpts);
  const getYnm = async () => {
    await telemetry;
    const ynm = await open();
    opened = true;
    return ynm;
  };
  const auth = authFromEnv(cfg.env);
  // A function is reachable from the internet by design, so it never runs open by accident.
  if (auth.mode === "none" && cfg.env.YNM_LAMBDA_ALLOW_OPEN !== "1") {
    throw new Error(
      "No authentication is configured, and a function is public. Set YNM_JWKS_URL, YNM_OAUTH_INTROSPECTION_URL or YNM_MCP_TOKEN (directly or through YNM_SSM_ENV_PATH); YNM_LAMBDA_ALLOW_OPEN=1 serves without auth, for local tests only"
    );
  }
  const requiredScopes = cfg.env.YNM_REQUIRED_SCOPES?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const scheduler = startScheduler(getYnm, { quiet: opts.quiet });
  const audited = hostedAudit(cfg.env, auth.mode !== "none", getYnm);
  const web = createWebHandler(
    () => createYnmServer({ ...serverOpts, version: RELEASE_VERSION }, getYnm),
    {
      verifier: verifierFor(auth),
      requiredScopes,
      protectedResource: protectedResourceFor(auth, cfg.env, requiredScopes),
      allowedHosts: [cfg.publicUrl.hostname],
      health: () => ({ auth: auth.mode, runtime: "lambda", scheduler: scheduler.stats }),
      quiet: opts.quiet,
      ...audited,
    }
  );
  const sink = opts.log ?? (opts.quiet ? undefined : consoleSink);
  // Logging never fails a request or an event.
  const log = (msg: string, level: "info" | "error" = "error") => {
    try {
      sink?.(level, `[ynm-mcp lambda] ${msg}`);
    } catch {}
  };
  let cold = true;
  const firstUse = () => {
    const was = cold;
    cold = false;
    return was;
  };
  if (!opts.quiet) console.error(`ynm-mcp auth: ${auth.mode}`);

  /** The invocation in progress, if any, for a crash line. */
  let current: { what: () => string; started: number } | undefined;
  const doing = () =>
    current
      ? `during ${current.what()} after ${Math.round(performance.now() - current.started)}ms`
      : "between invocations";
  // Process-wide, so once per process; a function's process holds one handler.
  if (opts.crashProcess) installCrashLogging((msg) => log(msg), doing, opts.crashProcess);
  else if (!opts.quiet && !crashLogging) {
    crashLogging = true;
    installCrashLogging((msg) => log(msg), doing);
  }

  const scheduled = async (task: unknown): Promise<ScheduledResult> => {
    switch (task) {
      case "health": {
        const warm = opened;
        await getYnm();
        return { ynm: "health", status: "ok", name: "ynm", version: RELEASE_VERSION, warm };
      }
      case "dream": {
        const before = scheduler.stats.dreamRuns;
        await scheduler.dreamNow();
        if (scheduler.stats.dreamRuns === before)
          throw new Error(scheduler.stats.lastError ?? "dream: the run did not complete");
        return { ynm: "dream", status: "ok", passes: scheduler.stats.lastDream };
      }
      case "compact": {
        const mounts = await compactMounts(await getYnm());
        log(`compact: ${JSON.stringify(mounts.map(({ results: _, ...m }) => m))}`, "info");
        return { ynm: "compact", status: "ok", mounts };
      }
      default:
        throw new Error(
          `unknown scheduled task ${JSON.stringify(task)}; expected one of ${SCHEDULED_TASKS.join(", ")}`
        );
    }
  };

  const idField = (context?: LambdaContext) =>
    context?.awsRequestId ? ` id=${context.awsRequestId}` : "";

  /** One line per scheduled event: `scheduled <task> ok|failed <ms>ms [cold] id=…[: error]`. */
  const runScheduled = async (task: unknown, context?: LambdaContext) => {
    const started = performance.now();
    const wasCold = firstUse() ? " cold" : "";
    const name = typeof task === "string" && /^[\w-]{1,32}$/.test(task) ? task : "?";
    const took = () => `${Math.round(performance.now() - started)}ms`;
    try {
      const result = await scheduled(task);
      log(`scheduled ${name} ok ${took()}${wasCold}${idField(context)}`, "info");
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log(`scheduled ${name} failed ${took()}${wasCold}${idField(context)}: ${msg}`);
      throw err;
    }
  };

  /**
   * Exports what this invocation buffered before it returns, since the instance may be frozen
   * after. Bounded by the time left: never past `deadline` (ms from now), never over 2 seconds.
   */
  const flush = async (deadline: number | undefined) => {
    const left = deadline ?? 2000;
    if (left > 0) await flushTelemetry(Math.min(2000, left));
  };
  const remaining = (context?: LambdaContext) => {
    const ms = context?.getRemainingTimeInMillis?.();
    return ms === undefined ? undefined : ms - DEADLINE_MARGIN_MS;
  };

  return async (event, context) => {
    const mine = { what: () => `invocation${idField(context)}`, started: performance.now() };
    current = mine;
    try {
      return await invoke(event, mine, context);
    } finally {
      // Lambda runs one invocation at a time; locally and in tests they can overlap.
      if (current === mine) current = undefined;
    }
  };

  async function invoke(
    event: unknown,
    now: NonNullable<typeof current>,
    context?: LambdaContext
  ): Promise<FunctionUrlResult | ScheduledResult> {
    const { started } = now;
    await telemetry;
    if (isScheduledEvent(event)) {
      const task = event.ynm;
      now.what = () =>
        `scheduled ${typeof task === "string" && /^[\w-]{1,32}$/.test(task) ? task : "?"}${idField(context)}`;
      try {
        return await runScheduled(task, context);
      } finally {
        await flush(remaining(context));
      }
    }
    if (!isFunctionUrlEvent(event))
      throw new Error(
        'unrecognised event: expected a Function URL request (payload format 2.0) or { "ynm": "dream" | "compact" | "health" }'
      );
    const budget = responseBudget(
      Date.now(),
      context?.getRemainingTimeInMillis?.(),
      event.requestContext.timeEpoch
    );
    const entry: Partial<RequestLogEntry> = {
      method: event.requestContext.http.method,
      path: event.rawPath || "/",
      id: context?.awsRequestId,
      cold: firstUse(),
      waited: budget.waited,
    };
    now.what = () =>
      [
        `request ${entry.method} ${entry.path}`,
        entry.rpc?.length ? `rpc=${entry.rpc.join(",")}` : "",
        entry.tool ? `tool=${entry.tool}` : "",
      ]
        .filter(Boolean)
        .join(" ") + idField(context);
    const seen: RequestSeen = {};
    const headers = event.headers ?? {};
    const result = await requestSpan(
      {
        method: event.requestContext.http.method,
        path: event.rawPath || "/",
        traceparent: headers.traceparent,
        tracestate: headers.tracestate,
      },
      async (): Promise<FunctionUrlResult> => {
        try {
          const request = toRequest(event, cfg.publicUrl);
          try {
            Object.assign(entry, rpcOf(event, request));
          } catch {}
          const response = await web.fetch(request, seen);
          const buffered = await bufferResult(response, { timeoutMs: budget.timeoutMs });
          if (buffered.truncated) entry.cut = budget.bound ?? "timeout";
          return buffered.result;
        } catch (err) {
          log(
            `request failed${idField(context)}: ${err instanceof Error ? err.message : String(err)}`
          );
          return {
            statusCode: 500,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ error: "internal error" }),
            isBase64Encoded: false,
          };
        }
      },
      (r) => r.statusCode
    );
    try {
      const line = {
        ...(entry as RequestLogEntry),
        ...seen,
        status: result.statusCode,
        ms: performance.now() - started,
      };
      log(formatRequestLine(line), levelFor(line));
    } catch {}
    // Within what is left of the response budget, so telemetry never costs the client its answer.
    await flush(
      budget.timeoutMs === undefined ? undefined : budget.timeoutMs - (performance.now() - started)
    );
    return result;
  }
}

// Inside Lambda the instance is built during init, so a missing setting fails the cold start
// with its message; elsewhere (tests, the bundle smoke test) on first call.
let instance: LambdaHandler | undefined = process.env.AWS_LAMBDA_FUNCTION_NAME
  ? createLambdaHandler()
  : undefined;

/** The Lambda entry point. */
export async function handler(
  event: unknown,
  context?: LambdaContext
): Promise<FunctionUrlResult | ScheduledResult> {
  instance ??= createLambdaHandler();
  return instance(event, context);
}

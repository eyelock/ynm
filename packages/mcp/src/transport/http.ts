import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as NodeServer,
  type ServerResponse,
} from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  type AuthInfo,
  bearerAuthChallengeResponse,
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  type McpHttpHandler,
  type McpServer,
  type OAuthTokenVerifier,
  originValidationResponse,
  verifyBearerToken,
} from "@modelcontextprotocol/server";
import {
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_HTTP_ROUTE,
  EVENT_YNM_REQUEST_STARTED,
  METRIC_YNM_HTTP_REQUEST_DURATION,
  withSpan,
} from "@ynm/telemetry";
import { type Auditor, outcomeOf, trackRefusal } from "../audit.js";
import type { ProtectedResource } from "../auth.js";
import { handleOf } from "../identity.js";
import {
  formatRequestLine,
  type LogSink,
  levelFor,
  type RequestSeen,
  rpcFromBody,
  rpcFromHeaders,
  seenFor,
  seenForAnswer,
} from "./request-log.js";

/** What sits in front of the MCP handler: health, CORS, host and origin checks, auth. */
export interface FrontDoorOptions {
  /** Static bearer token (dev and tests). Prefer `verifier` for anything else. */
  authToken?: string;
  /** Token verifier (static, OAuth introspection or JWT via JWKS); see auth.ts. */
  verifier?: OAuthTokenVerifier;
  requiredScopes?: string[];
  /**
   * Where clients sign in (RFC 9728). Served at `/.well-known/oauth-protected-resource` and named
   * in the 401 challenge, so a client such as Claude Code can find the identity provider itself.
   */
  protectedResource?: ProtectedResource;
  /** Origins allowed by CORS and origin validation; localhost only by default. */
  allowedOrigins?: string[];
  allowedHosts?: string[];
  /** Extra fields for /health (scheduler stats in hosted mode). */
  health?: () => Record<string, unknown>;
}

export interface WebHandlerOptions extends FrontDoorOptions {
  rejectLegacy?: boolean;
  /** Log to stderr; off in tests. */
  quiet?: boolean;
  /** Writes one event per request that reaches the MCP handler or is refused (ADR-017). */
  audit?: Auditor;
  /** The person a verified token belongs to, for the audit event. */
  identify?: (info: AuthInfo | undefined) => Promise<string | undefined>;
}

export interface HttpOptions extends WebHandlerOptions {
  port?: number;
  host?: string;
  /** Where the one-line-per-request log goes; stderr by default, nowhere when quiet. */
  log?: LogSink;
}

export interface HttpHandle {
  port: number;
  url: string;
  close: () => Promise<void>;
}

/**
 * The front door's verdict on one request: either an answer of its own (health, a preflight, a
 * rejection or an auth challenge), or permission to pass to the MCP handler with the verified
 * caller and the CORS headers to add to whatever the handler answers.
 */
export type FrontDoorResult = { response: Response } | { authInfo?: AuthInfo; cors: Headers };

const json = (status: number, body: string, headers: Headers): Response => {
  headers.set("Content-Type", "application/json");
  return new Response(body, { status, headers });
};

const METADATA_PATH = "/.well-known/oauth-protected-resource";

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE"]);

/** The route a path is served by, for span attributes and metrics; undefined outside them. */
export function routeOf(path: string): string | undefined {
  if (path === "/mcp" || path === "/health") return path;
  if (path === METADATA_PATH || path.startsWith(`${METADATA_PATH}/`)) return METADATA_PATH;
  return undefined;
}

/** One incoming HTTP request as it reaches the server, for its span. */
export interface IncomingRequest {
  method: string;
  path: string;
  /** W3C trace context headers, so the span joins the caller's trace. */
  traceparent?: string | null;
  tracestate?: string | null;
}

/**
 * Serves one HTTP request inside its server span (ADR-018), named `ynm.request`, with the method
 * and route in attributes: it joins the caller's trace from the W3C headers and ends with the
 * status and outcome. Without telemetry, this is `serve()`.
 */
export function requestSpan<T>(
  req: IncomingRequest,
  serve: () => Promise<T>,
  statusOf: (result: T) => number
): Promise<T> {
  const upper = req.method.toUpperCase();
  const method = METHODS.has(upper) ? upper : "_OTHER";
  const route = routeOf(req.path);
  return withSpan(
    "ynm.request", // the method and route are attributes; the name matches its started event (ynr rule 5)
    {
      kind: "server",
      started: EVENT_YNM_REQUEST_STARTED,
      metric: METRIC_YNM_HTTP_REQUEST_DURATION,
      carrier: { traceparent: req.traceparent, tracestate: req.tracestate },
      attributes: { [ATTR_HTTP_REQUEST_METHOD]: method, [ATTR_HTTP_ROUTE]: route },
    },
    async (span) => {
      const result = await serve();
      const status = statusOf(result);
      span.set({ [ATTR_HTTP_RESPONSE_STATUS_CODE]: status });
      span.outcome(outcomeOf(status));
      return result;
    }
  );
}

/** The configured resource when it is an http(s) URL, else this server's own `/mcp` URL. */
function resourceUrl(pr: ProtectedResource, request: URL): URL {
  try {
    const url = new URL(pr.resource ?? "");
    if (url.protocol === "https:" || url.protocol === "http:") return url;
  } catch {}
  return new URL("/mcp", request.origin);
}

/** RFC 9728: the metadata lives under the resource's origin, with the resource's path appended. */
function metadataUrl(resource: URL): string {
  const path = resource.pathname === "/" ? "" : resource.pathname;
  return `${resource.origin}${METADATA_PATH}${path}`;
}

/**
 * Health outside auth, localhost CORS, host and origin validation, then the bearer check. Web
 * standard, so the Node server and the Lambda entry run the same checks in the same order.
 */
export function createFrontDoor(
  options: FrontDoorOptions = {}
): (request: Request) => Promise<FrontDoorResult> {
  const origins = options.allowedOrigins ?? localhostAllowedOrigins();
  const hosts = options.allowedHosts ?? localhostAllowedHostnames();
  return async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      const body = JSON.stringify({ status: "ok", name: "ynm", ...(options.health?.() ?? {}) });
      return { response: json(200, body, new Headers()) };
    }
    const pr = options.protectedResource;
    const resource = pr ? resourceUrl(pr, url) : undefined;
    // Public by design, like /health: a client reads it before it has a token.
    if (
      pr &&
      resource &&
      request.method === "GET" &&
      (url.pathname === METADATA_PATH || url.pathname.startsWith(`${METADATA_PATH}/`))
    ) {
      const body = JSON.stringify({
        resource: resource.href,
        authorization_servers: pr.authorizationServers,
        ...(pr.scopesSupported ? { scopes_supported: pr.scopesSupported } : {}),
        bearer_methods_supported: ["header"],
      });
      return { response: json(200, body, new Headers({ "Access-Control-Allow-Origin": "*" })) };
    }
    const resourceMetadataUrl = resource ? metadataUrl(resource) : undefined;
    const cors = new Headers();
    const origin = request.headers.get("origin");
    if (origin && origins.includes(origin)) {
      cors.set("Access-Control-Allow-Origin", origin);
      cors.set("Vary", "Origin");
    }
    cors.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    cors.set(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id"
    );
    if (request.method === "OPTIONS")
      return { response: new Response(null, { status: 204, headers: cors }) };
    const rejected =
      (hosts.includes("*") ? null : hostHeaderValidationResponse(request, hosts)) ??
      originValidationResponse(request, origins);
    if (rejected) return { response: json(rejected.status, await rejected.text(), cors) };
    const authorization = request.headers.get("authorization") ?? undefined;
    if (options.verifier) {
      try {
        const authInfo = await verifyBearerToken(authorization, {
          verifier: options.verifier,
          requiredScopes: options.requiredScopes,
          resourceMetadataUrl,
        });
        return { authInfo, cors };
      } catch (err) {
        const challenge = bearerAuthChallengeResponse(err, {
          requiredScopes: options.requiredScopes,
          resourceMetadataUrl,
        });
        const headers = new Headers(cors);
        for (const [k, v] of challenge.headers) headers.set(k, v);
        return {
          response: new Response(await challenge.text(), { status: challenge.status, headers }),
        };
      }
    }
    if (options.authToken && authorization !== `Bearer ${options.authToken}`) {
      cors.set("WWW-Authenticate", 'Bearer realm="ynm"');
      return { response: json(401, JSON.stringify({ error: "Unauthorized" }), cors) };
    }
    return { cors };
  };
}

export interface WebHandler {
  /**
   * Serves one request: the front door, then a fresh MCP server for it. `seen`, when given, is
   * filled in with how the front door treated the caller, for the request's log line.
   */
  fetch: (request: Request, seen?: RequestSeen) => Promise<Response>;
  /** The checks in front of the MCP handler. */
  frontDoor: (request: Request) => Promise<FrontDoorResult>;
  /** The MCP handler behind the front door (the Node server adapts it to node:http). */
  mcp: McpHttpHandler;
  close: () => Promise<void>;
}

/** The OAuth error code in a refusal's challenge header, e.g. invalid_token. Never the token. */
function refusalReason(res: Response): string | undefined {
  return /error="([^"]+)"/.exec(res.headers.get("www-authenticate") ?? "")?.[1];
}

const isRefusal = (status: number) => status === 401 || status === 403;

/** Whether a POST body is a JSON-RPC batch (an array), read from a copy so the request can still be served. */
async function isBatch(request: Request): Promise<boolean> {
  if (request.method !== "POST") return false;
  try {
    return Array.isArray(JSON.parse(await request.clone().text()));
  } catch {
    return false;
  }
}

/**
 * Runs the MCP handler for one request. A caller who is known (or an audited request) has its body
 * read to the end first, so every tool call has run; an anonymous, unaudited request streams
 * unbuffered, since only a known caller can be refused. A tool the caller may not use on that
 * namespace (ADR-019) answers the request itself with a 403 carrying the error code. A JSON-RPC
 * batch keeps its per-call results instead (the refused call's own result is the error), so a call
 * that already wrote is never hidden behind the 403. The caller's headers (CORS) stay on whichever
 * answer goes out.
 */
async function answerMcp(
  request: Request,
  serve: () => Promise<Response>,
  extra: Iterable<[string, string]>,
  buffered: boolean
): Promise<{ response: Response; reason?: string }> {
  const batch = buffered && (await isBatch(request));
  const { result, refusal } = await trackRefusal(async () => {
    const res = await serve();
    const body = NULL_BODY.has(res.status) ? null : buffered ? await res.arrayBuffer() : res.body;
    return { res, body };
  });
  if (refusal && !batch) {
    const headers = new Headers({ "Content-Type": "application/json" });
    for (const [k, v] of extra) headers.set(k, v);
    const body = JSON.stringify({ error: refusal.code, error_description: refusal.message });
    return { response: new Response(body, { status: 403, headers }), reason: refusal.code };
  }
  const { res, body } = result;
  const headers = new Headers(res.headers);
  for (const [k, v] of extra) if (!headers.has(k)) headers.set(k, v);
  return {
    response: new Response(body, { status: res.status, statusText: res.statusText, headers }),
    ...(refusal ? { reason: refusal.code } : {}),
  };
}

/** Responses that must not carry a body, whatever the handler built. */
const NULL_BODY = new Set([101, 204, 205, 304]);

/**
 * Streamable HTTP, protocol 2026-07-28 with the SDK's legacy fallback, as one web-standard
 * `(Request) => Promise<Response>`. Copied in spirit from mcp-toolkit: a fresh server per
 * request (stateless, NFR-11), host and origin validation in front of the handler, localhost
 * CORS, optional bearer, /health outside auth.
 */
export function createWebHandler(
  factory: () => McpServer,
  options: WebHandlerOptions = {}
): WebHandler {
  const { rejectLegacy = false, quiet = false } = options;
  const mcp = createMcpHandler(() => factory(), {
    legacy: rejectLegacy ? "reject" : "stateless",
    onerror: (error) => {
      if (!quiet) console.error(`[ynm-mcp] ${error.message}`);
    },
  });
  const door = createFrontDoor(options);
  const verifies = Boolean(options.verifier || options.authToken);
  return {
    frontDoor: door,
    mcp,
    close: () => mcp.close(),
    fetch: async (request, seen) => {
      const { audit } = options;
      const verdict = await door(request);
      if ("response" in verdict) {
        const { response } = verdict;
        if (seen) Object.assign(seen, seenForAnswer(response.status));
        // Health, discovery and preflight answers are not audited; refusals are.
        if (!audit || !isRefusal(response.status)) return response;
        return audit
          .around({ method: request.method, url: request.url }, async () => ({
            status: response.status,
            reason: refusalReason(response),
            response,
          }))
          .then((r) => r.response);
      }
      if (seen) Object.assign(seen, seenFor(verdict.authInfo, verifies));
      const serve = () =>
        answerMcp(
          request,
          () => mcp.fetch(request, { authInfo: verdict.authInfo }),
          verdict.cors,
          Boolean(audit || verdict.authInfo)
        );
      if (!audit) return (await serve()).response;
      const r = await audit.around({ method: request.method, url: request.url }, async () => {
        const { response, reason } = await serve();
        return {
          reason,
          status: response.status,
          person: await options.identify?.(verdict.authInfo),
          client: verdict.authInfo?.clientId,
          handle: handleOf(verdict.authInfo),
          response,
        };
      });
      return r.response;
    },
  };
}

/** A request's body as text, read from a copy so the request itself can still be served. */
const copyOfBody = (request: Request) =>
  request
    .clone()
    .text()
    .catch(() => undefined);

function toHeaders(raw: NodeJS.Dict<string | string[]>): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (Array.isArray(value)) for (const v of value) headers.append(key, v);
    else if (value !== undefined) headers.set(key, value);
  }
  return headers;
}

/**
 * The web handler on node:http. The front door sees a body-less copy of the request; the MCP
 * leg runs through the SDK's Node adapter so responses stream as before.
 */
export async function startHttp(
  factory: () => McpServer,
  options: HttpOptions = {}
): Promise<HttpHandle> {
  const { port = 3000, host = "localhost", quiet = false } = options;
  const web = createWebHandler(factory, options);
  const door = web.frontDoor;
  const verifies = Boolean(options.verifier || options.authToken);
  const sink =
    options.log ?? (quiet ? undefined : (_: unknown, line: string) => console.error(line));

  const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const httpServer: NodeServer = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? host}`);
    const incoming = {
      method: req.method ?? "GET",
      path: url.pathname,
      traceparent: header(req.headers.traceparent),
      tracestate: header(req.headers.tracestate),
    };
    void requestSpan(
      incoming,
      () => serveNode(req, res, url),
      () => res.statusCode
    );
  });

  const serveNode = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> => {
    const started = performance.now();
    const probe = new Request(url, { method: req.method, headers: toHeaders(req.headers) });
    const seen: RequestSeen = {};
    const rpc = rpcFromHeaders(probe.headers);
    if (sink)
      res.once("close", () => {
        try {
          const entry = {
            method: req.method ?? "GET",
            path: url.pathname,
            status: res.statusCode,
            ms: performance.now() - started,
            ...rpc,
            ...seen,
            ...(res.writableFinished ? {} : { cut: "client" as const }),
          };
          sink(levelFor(entry), `[ynm-mcp] ${formatRequestLine(entry)}`);
        } catch {}
      });
    const verdict = await door(probe);
    const { audit } = options;
    const request = { method: req.method ?? "GET", url: url.href };
    if ("response" in verdict) {
      const { response } = verdict;
      Object.assign(seen, seenForAnswer(response.status));
      const answer = async () => {
        res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
        res.end(await response.text());
        return { status: response.status, reason: refusalReason(response) };
      };
      if (audit && isRefusal(response.status)) await audit.around(request, answer);
      else await answer();
      return;
    }
    Object.assign(seen, seenFor(verdict.authInfo, verifies));
    for (const [k, v] of verdict.cors) res.setHeader(k, v);
    (req as typeof req & { auth?: AuthInfo }).auth = verdict.authInfo;
    // Without the standard headers (a legacy client), the log line reads the method and tool
    // from a copy of the body the adapter has already buffered.
    let refusedAs: string | undefined;
    const mcp = toNodeHandler({
      fetch: async (request, opts) => {
        if (sink && !rpc.rpc && request.method === "POST")
          Object.assign(rpc, rpcFromBody(await copyOfBody(request)));
        const answered = await answerMcp(
          request,
          () => web.mcp.fetch(request, opts),
          [],
          Boolean(audit || verdict.authInfo)
        );
        refusedAs = answered.reason;
        return answered.response;
      },
    });
    if (!audit) {
      await mcp(req, res);
      return;
    }
    await audit.around(request, async () => {
      await mcp(req, res);
      return {
        status: res.statusCode,
        reason: refusedAs,
        person: await options.identify?.(verdict.authInfo),
        client: verdict.authInfo?.clientId,
        handle: handleOf(verdict.authInfo),
      };
    });
  };

  const bound = await new Promise<number>((resolve) => {
    httpServer.listen(port, host, () => {
      const address = httpServer.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
  });
  const url = `http://${host}:${bound}/mcp`;
  if (!quiet) console.error(`ynm-mcp listening on ${url} (health: http://${host}:${bound}/health)`);
  return {
    port: bound,
    url,
    close: async () => {
      await web.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

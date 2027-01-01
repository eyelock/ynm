import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { bin, testEnv, ynmWith } from "./helpers.js";

/**
 * Every way a session loads or saves memory, each run as a user's client runs it: the built `ynm`
 * in its own process, with the session's working folder and environment. No model is called.
 */
export const LOAD_ROUTES = [
  "hook",
  "context",
  "memory_context",
  "memory_recall",
  "recall",
] as const;
export const SAVE_ROUTES = ["memory_remember", "remember"] as const;
export type LoadRoute = (typeof LOAD_ROUTES)[number];
export type SaveRoute = (typeof SAVE_ROUTES)[number];
export type Route = LoadRoute | SaveRoute;

export interface Session {
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));

/** A new personal store, as the variable that points a session at it. */
export const personalStore = (): NodeJS.ProcessEnv => ({
  YNM_HOME: join(tmp("ynm-iso-home-"), ".ynm"),
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd });

/** A repository set up for ynm, so it has a project store of its own. */
export function project(): string {
  const cwd = tmp("ynm-iso-project-");
  git(cwd, "init", "-q");
  mkdirSync(join(cwd, ".ynm"));
  writeFileSync(join(cwd, ".ynm", "config.json"), "{}\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-q", "-m", "set up");
  return cwd;
}

export function worktreeOf(repo: string): string {
  const path = join(tmp("ynm-iso-worktree-"), "wt");
  git(repo, "worktree", "add", "-q", path);
  return path;
}

export function cli(s: Session, args: string[], input?: string): string {
  const r = ynmWith(s.cwd, { env: s.env, input }, ...args);
  expect(r.status, `ynm ${args.join(" ")}: ${r.stderr}`).toBe(0);
  return r.stdout;
}

/** One `ynm serve` over stdio: an MCP client's server, with its own folder and environment. */
class Server {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, (reply: Reply) => void>();
  private next = 1;
  private stderr = "";
  readonly ready: Promise<unknown>;

  constructor(s: Session) {
    this.child = spawn(process.execPath, [bin, "serve", "--cwd", s.cwd], {
      cwd: s.cwd,
      env: testEnv(s.env),
    });
    this.child.stderr.on("data", (d) => {
      this.stderr += d;
    });
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      const reply = JSON.parse(line) as Reply;
      if (reply.id !== undefined) this.waiting.get(reply.id)?.(reply);
    });
    this.child.on("exit", () => {
      for (const done of this.waiting.values())
        done({ error: { message: `ynm serve exited: ${this.stderr}` } });
    });
    this.ready = this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "isolation", version: "1" },
    }).then(() => this.send({ method: "notifications/initialized" }));
  }

  private send(message: object): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private request(method: string, params: object): Promise<Reply> {
    const id = this.next++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.send({ id, method, params });
    });
  }

  async call<T>(name: string, args: object): Promise<T> {
    await this.ready;
    const reply = await this.request("tools/call", { name, arguments: args });
    if (reply.error || reply.result?.isError)
      throw new Error(JSON.stringify(reply.error ?? reply.result?.content));
    return (reply.result as { structuredContent: { data: T } }).structuredContent.data;
  }

  close(): void {
    this.child.stdin.end();
  }
}

interface Reply {
  id?: number;
  error?: { message: string };
  result?: { isError?: boolean; content?: unknown; structuredContent?: unknown };
}

const servers = new Map<Session, Server>();

function server(s: Session): Server {
  let found = servers.get(s);
  if (!found) {
    found = new Server(s);
    servers.set(s, found);
  }
  return found;
}

export function closeServers(): void {
  for (const s of servers.values()) s.close();
  servers.clear();
}

export interface LoadOptions {
  /** Named in the call, as a flag or a tool argument. */
  namespace?: string[];
  /** The block size; the recall routes have none. */
  size?: "small" | "medium" | "large";
}

/** The text a session gets back from one load route: the block, or the memories recall found. */
export async function load(route: LoadRoute, s: Session, opts: LoadOptions = {}): Promise<string> {
  const { namespace, size } = opts;
  const flags = [
    ...(namespace ?? []).flatMap((n) => ["--namespace", n]),
    ...(size ? ["--memory", size] : []),
  ];
  switch (route) {
    case "hook": {
      const out = cli(s, ["hook", "session-start", ...flags], JSON.stringify({ cwd: s.cwd }));
      const printed = JSON.parse(out) as { hookSpecificOutput?: { additionalContext: string } };
      // A hook that failed answers `{}`, which would pass every "does not contain".
      expect(printed.hookSpecificOutput, out).toBeDefined();
      return printed.hookSpecificOutput?.additionalContext as string;
    }
    case "context":
      return cli(s, ["context", ...flags]);
    case "memory_context": {
      const block = await server(s).call<{ markdown: string }>("memory_context", {
        namespace,
        size,
      });
      return block.markdown;
    }
    case "memory_recall": {
      // A recall takes one namespace; ask each named one. With and without text, the same bounds.
      const hits: { content: string }[] = [];
      for (const one of namespace ?? [undefined])
        for (const text of ["codeword", undefined])
          hits.push(
            ...(await server(s).call<{ content: string }[]>("memory_recall", {
              namespace: one,
              text,
              limit: 200,
            }))
          );
      return hits.map((h) => h.content).join("\n");
    }
    case "recall": {
      const hits: { content: string }[] = [];
      for (const one of namespace ?? [undefined])
        for (const text of [["--text", "codeword"], []])
          hits.push(
            ...(JSON.parse(
              cli(s, [
                "recall",
                "--json",
                "--limit",
                "200",
                ...text,
                ...(one ? ["--namespace", one] : []),
              ])
            ) as { content: string }[])
          );
      return hits.map((h) => h.content).join("\n");
    }
  }
}

export interface SaveOptions {
  namespace?: string;
  level?: "personal" | "distributed";
  pinned?: boolean;
}

/** Saves through one route and returns the namespace the reply says it used. */
export async function save(
  route: SaveRoute,
  s: Session,
  content: string,
  opts: SaveOptions = {}
): Promise<string> {
  const { namespace, level, pinned } = opts;
  let saved: { namespace: string; memoryId: string };
  if (route === "remember") {
    saved = JSON.parse(
      cli(s, [
        "remember",
        "--json",
        "--type",
        "semantic",
        "--content",
        content,
        ...(namespace ? ["--namespace", namespace] : []),
        ...(level ? ["--level", level] : []),
      ])
    );
  } else {
    saved = await server(s).call("memory_remember", {
      type: "semantic",
      content,
      namespace,
      level,
    });
  }
  if (pinned) cli(s, ["pin", saved.memoryId]);
  return saved.namespace;
}

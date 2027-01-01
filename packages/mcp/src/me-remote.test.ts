import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AuthProvider,
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { type AuthInfo, OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import {
  DEFAULT_REDACTION,
  IndexManager,
  initProject,
  Lifecycle,
  RemoteStore,
  RemoteToolError,
  type SessionSettings,
  sessionStartHook,
  Ynm,
} from "@ynm/service";
import { MemoryLog } from "@ynm/store";
import { createBare } from "@ynm/store/testing/git";
import { hostedAudit } from "./identity.js";
import { createYnmServer, serviceCache } from "./server.js";
import { startHttp } from "./transport/http.js";

/* `@me` means the same person for a save and a load on a hosted store (ADR-022). */

const ISSUER = "https://tenant.us.auth0.com/";

async function hosted() {
  const home = join(mkdtempSync(join(tmpdir(), "ynm-me-home-")), ".ynm");
  mkdirSync(home, { recursive: true });
  const cwd = await createBare();
  await initProject({ cwd, hooks: false });
  const opts = {
    cwd,
    env: { ...process.env, YNM_HOME: home, YNM_USER: "server", YNM_NO_CLAUDE_CLI: "1" },
    noPersonal: true,
  };
  const getYnm = serviceCache(opts);
  const handle = await startHttp(() => createYnmServer(opts, getYnm), {
    port: 0,
    host: "127.0.0.1",
    quiet: true,
    verifier: {
      async verifyAccessToken(token: string): Promise<AuthInfo> {
        if (token !== "alice" && token !== "bob")
          throw new OAuthError(OAuthErrorCode.InvalidToken, "unknown token");
        return {
          token,
          clientId: "claude-code",
          scopes: ["memory:read", "memory:write"],
          expiresAt: 4_000_000_000,
          extra: { sub: `auth0|${token}`, iss: ISSUER },
        };
      },
    },
    identify: hostedAudit({}, false, getYnm).identify,
  });
  return handle;
}

function local(url: string, token: string, settings: SessionSettings = {}): Ynm {
  return new Ynm({
    mounts: [
      { id: "personal", level: "personal", location: "mem", log: new MemoryLog("p", "personal") },
    ],
    remotes: [
      new RemoteStore({
        id: "team",
        url,
        authProvider: { token: async () => token },
        timeoutMs: 5000,
      }),
    ],
    actor: "user:david",
    // Not the id the hosted store knows this person by.
    userId: "localname",
    redaction: DEFAULT_REDACTION,
    index: new IndexManager("memory", { fileFor: () => ":memory:" }),
    settings,
  });
}

describe("@me against a hosted store", () => {
  let handle: Awaited<ReturnType<typeof hosted>>;
  beforeAll(async () => {
    handle = await hosted();
    const alice = local(handle.url, "alice", { saveNamespace: "@me" });
    const saved = await alice.remember({
      type: "semantic",
      level: "distributed",
      content: "codeword walrus by setting",
    });
    expect(saved.namespace).not.toBe("user/localname");
    await alice.remember({
      type: "semantic",
      level: "distributed",
      content: "codeword heron by name",
      namespace: "@me",
    });
    await local(handle.url, "bob").remember({
      type: "semantic",
      level: "distributed",
      content: "codeword otter bob",
      namespace: "@me",
    });
  });
  afterAll(async () => {
    await handle.close();
  });

  const check = (text: string) => {
    expect(text).toContain("walrus");
    expect(text).toContain("heron");
    expect(text).not.toContain("otter");
  };

  it("recall naming @me finds what was saved with it", async () => {
    const hits = await local(handle.url, "alice").recall({ namespace: "@me" });
    check(JSON.stringify(hits));
    check(
      JSON.stringify(await local(handle.url, "alice", { contextNamespaces: "@me" }).recall({}))
    );
  });

  it("context and the start block naming @me find it, from a flag or the setting", async () => {
    const named = local(handle.url, "alice");
    check((await named.context({ namespace: ["@me"] })).markdown);
    check(JSON.stringify(await sessionStartHook(named, {}, ["@me"])));
    const set = local(handle.url, "alice", { contextNamespaces: "@me=100%" });
    check(JSON.stringify(await sessionStartHook(set, {})));
  });
});

describe("another person's user/ notes in a hosted store", () => {
  let handle: Awaited<ReturnType<typeof hosted>>;
  let bobs: string;
  beforeAll(async () => {
    handle = await hosted();
    const alice = local(handle.url, "alice");
    const bob = local(handle.url, "bob");
    const share = (who: Ynm, content: string, namespace: string) =>
      who.remember({ type: "semantic", level: "distributed", content, namespace });
    await share(alice, "codeword walrus alice", "@me");
    await share(alice, "codeword heron team", "common");
    const theirs = await share(bob, "codeword otter bob", "@me");
    await bob.pin(theirs.memoryId, true, "team");
    bobs = theirs.namespace as string;
  });
  afterAll(async () => {
    await handle.close();
  });

  const routes: Record<string, (y: Ynm) => Promise<string>> = {
    recall: async (y) => JSON.stringify(await y.recall({ text: "codeword" })),
    context: async (y) => (await y.context({})).markdown,
    "sized context": async (y) => (await y.context({ size: "small" })).markdown,
    "the start block": async (y) => JSON.stringify(await sessionStartHook(y, {})),
    "a session start": async (y) => (await new Lifecycle(y).start({})).context.markdown,
    "the context resource": async (y) => readContext(y.remotes[0] as RemoteStore),
  };

  for (const [name, load] of Object.entries(routes)) {
    it(`${name} loads the caller's own and the shared notes, not the other person's`, async () => {
      const hers = await load(local(handle.url, "alice"));
      expect(hers).toContain("walrus");
      expect(hers).toContain("heron");
      expect(hers).not.toContain("otter");
      const his = await load(local(handle.url, "bob"));
      expect(his).toContain("otter");
      expect(his).toContain("heron");
      expect(his).not.toContain("walrus");
    });
  }

  it("loads theirs when asked: everywhere, or by name", async () => {
    const alice = local(handle.url, "alice");
    expect(JSON.stringify(await alice.recall({ everywhere: true }))).toContain("otter");
    expect((await alice.context({ everywhere: true })).markdown).toContain("otter");
    expect(
      JSON.stringify(await sessionStartHook(alice, {}, undefined, "large", undefined, true))
    ).toContain("otter");
    expect(JSON.stringify(await alice.recall({ namespace: bobs }))).toContain("otter");
    expect((await alice.context({ namespace: [bobs] })).markdown).toContain("otter");
  });

  // What a client relies on to ask a store older than `everywhere` again without it.
  it("refuses a key it does not know with a tool error naming it", async () => {
    const [remote] = local(handle.url, "alice").remotes as [RemoteStore];
    for (const tool of ["memory_recall", "memory_context"]) {
      const refused = remote.call(tool, { unheardOf: true });
      await expect(refused).rejects.toThrow(RemoteToolError);
      await expect(refused).rejects.toThrow(/unheardOf/);
    }
  });

  /** The server's `memory://context`, read as this caller. */
  async function readContext(remote: RemoteStore): Promise<string> {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(handle.url), {
        authProvider: (remote as unknown as { opts: { authProvider: AuthProvider } }).opts
          .authProvider,
      })
    );
    const read = await client.readResource({ uri: "memory://context" });
    await client.close();
    return JSON.stringify(read.contents);
  }
});

import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  type AuthInfo,
  OAuthError,
  OAuthErrorCode,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { personIdFor } from "@ynm/model";
import { initProject } from "@ynm/service";
import { createBare } from "@ynm/store/testing/git";
import { type AuditEvent, Auditor } from "./audit.js";
import { hostedAudit } from "./identity.js";
import { createYnmServer, serviceCache } from "./server.js";
import { startHttp } from "./transport/http.js";

/*
 * ADR-019: on a hosted store only person <id> may change a memory in user/<id>. Over HTTP the
 * refusal is a 403 with the error code forbidden_namespace, audited as a refusal.
 */

const ISSUER = "https://tenant.us.auth0.com/";

/** `alice` and `bob` are people; `ci` is a client with no person (a shared actor). */
const idp: OAuthTokenVerifier = {
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const base = { token, scopes: ["memory:read", "memory:write"], expiresAt: 4_000_000_000 };
    if (token === "alice" || token === "bob")
      return {
        ...base,
        clientId: "claude-code",
        extra: { sub: `auth0|${token}`, iss: ISSUER },
      };
    if (token === "ci")
      return { ...base, clientId: "ci-runner", extra: { iss: ISSUER, client: "ci-runner" } };
    throw new OAuthError(OAuthErrorCode.InvalidToken, "unknown token");
  },
};

async function hosted() {
  const home = join(mkdtempSync(join(tmpdir(), "ynm-ns-home-")), ".ynm");
  mkdirSync(home, { recursive: true });
  const cwd = await createBare();
  await initProject({ cwd, hooks: false });
  const opts = {
    cwd,
    env: { ...process.env, YNM_HOME: home, YNM_USER: "server", YNM_NO_CLAUDE_CLI: "1" },
    noPersonal: true,
  };
  const getYnm = serviceCache(opts);
  const events: AuditEvent[] = [];
  const { identify } = hostedAudit({}, false, getYnm);
  const handle = await startHttp(() => createYnmServer(opts, getYnm), {
    port: 0,
    host: "127.0.0.1",
    quiet: true,
    verifier: idp,
    audit: new Auditor({ write: async (e) => void events.push(e) }),
    identify,
  });
  return { handle, getYnm, events };
}

async function connect(url: string, token: string): Promise<Client> {
  const client = new Client({ name: "namespace-owner-test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    })
  );
  return client;
}

function data<T>(r: { structuredContent?: unknown; isError?: boolean; content: unknown }): T {
  if (r.isError) throw new Error(JSON.stringify(r.content));
  return (r.structuredContent as { data: T }).data;
}

describe("only the owner may change a user/<id> memory on a hosted store (ADR-019)", () => {
  it("refuses other people and shared actors with 403 forbidden_namespace, and audits it", async () => {
    const { handle, getYnm, events } = await hosted();
    try {
      const alice = await connect(handle.url, "alice");
      const bob = await connect(handle.url, "bob");
      const ci = await connect(handle.url, "ci");
      const aliceNs = `user/${personIdFor({ issuer: ISSUER, subject: "auth0|alice" })}`;
      const remember = (c: Client, content: string, namespace?: string) =>
        c.callTool({
          name: "memory_remember",
          arguments: {
            type: "semantic",
            level: "distributed",
            content,
            ...(namespace && { namespace }),
          },
        });
      const mine = data<{ memoryId: string }>(await remember(alice, "Alice deploys on Thursdays"));
      const tool = (name: string, args: Record<string, unknown>) => ({ name, arguments: args });

      for (const caller of [bob, ci]) {
        const attempts = [
          tool("memory_supersede", { memoryId: mine.memoryId, content: "Hijacked" }),
          tool("memory_annotate", { memoryId: mine.memoryId, tags: ["x"] }),
          tool("memory_annotate", { memoryId: mine.memoryId, pinned: true }),
          tool("memory_forget", { memoryId: mine.memoryId }),
          tool("memory_remember", {
            type: "semantic",
            level: "distributed",
            content: "Written as someone else",
            namespace: aliceNs,
          }),
        ];
        for (const attempt of attempts) {
          events.length = 0;
          await expect(caller.callTool(attempt)).rejects.toThrow(/forbidden_namespace/);
          expect(events).toHaveLength(1);
          expect(events[0]).toMatchObject({
            status: 403,
            outcome: "refused",
            reason: "forbidden_namespace",
          });
        }
      }

      // Nothing changed.
      const ynm = await getYnm();
      const after = await ynm.find(mine.memoryId);
      expect(after?.tombstoned).toBeFalsy();
      expect(after?.current.content).toBe("Alice deploys on Thursdays");
      expect(
        (await ynm.records({ includeTombstoned: true })).filter((r) => r.op !== "create")
      ).toEqual([]);

      // The owner's own changes pass.
      data(
        await alice.callTool(tool("memory_annotate", { memoryId: mine.memoryId, pinned: true }))
      );
      data(
        await alice.callTool(
          tool("memory_supersede", { memoryId: mine.memoryId, content: "Alice deploys on Fridays" })
        )
      );
      data(await remember(alice, "Another of Alice's", aliceNs));
      data(await alice.callTool(tool("memory_forget", { memoryId: mine.memoryId })));

      // Everywhere else is open to every writer.
      for (const namespace of ["common", "project/x"]) {
        const shared = data<{ memoryId: string }>(await remember(alice, "Shared fact", namespace));
        data(
          await bob.callTool(
            tool("memory_supersede", { memoryId: shared.memoryId, content: "Corrected by Bob" })
          )
        );
        data(
          await ci.callTool(tool("memory_annotate", { memoryId: shared.memoryId, tags: ["ci"] }))
        );
        data(await bob.callTool(tool("memory_forget", { memoryId: shared.memoryId })));
      }
      await Promise.all([alice.close(), bob.close(), ci.close()]);
    } finally {
      await handle.close();
    }
  });
  it("keeps per-call results in a JSON-RPC batch, so a call that wrote is not hidden by a refused one", async () => {
    const { handle, getYnm } = await hosted();
    try {
      const alice = await connect(handle.url, "alice");
      const mine = data<{ memoryId: string }>(
        await alice.callTool({
          name: "memory_remember",
          arguments: { type: "semantic", level: "distributed", content: "Alice's own fact" },
        })
      );
      const post = (token: string, body: unknown) =>
        fetch(handle.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        });
      const call = (id: number, name: string, args: Record<string, unknown>) => ({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      });
      const res = await post("bob", [
        call(1, "memory_remember", {
          type: "semantic",
          level: "distributed",
          content: "Bob's note",
        }),
        call(2, "memory_forget", { memoryId: mine.memoryId }),
      ]);
      const text = await res.text();
      // The batch is answered call by call: the write landed and says so, the refusal is its own result.
      expect(res.status).not.toBe(403);
      expect(text).toMatch(/"memoryId".*"id":1/s);
      expect(text).toContain("forbidden_namespace");
      const ynm = await getYnm();
      expect((await ynm.find(mine.memoryId))?.tombstoned).toBeFalsy();
      expect(
        (await ynm.records({})).some(
          (r) => r.op === "create" && /Bob's note/.test(JSON.stringify(r))
        )
      ).toBe(true);
      await alice.close();
    } finally {
      await handle.close();
    }
  });
});

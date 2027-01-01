import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createYnmServer, serviceCache } from "./index.js";

const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));

async function connected(cwd: string, settings: NodeJS.ProcessEnv, home: string) {
  const env = {
    ...process.env,
    YNM_HOME: home,
    YNM_USER: "proto",
    YNM_NO_CLAUDE_CLI: "1",
    YNM_NAMESPACE: undefined,
    YNM_CONTEXT_NAMESPACES: undefined,
    ...settings,
  };
  const opts = { cwd, env, stdio: true };
  const server = createYnmServer(opts, serviceCache(opts));
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  const call = async <T>(name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw new Error(JSON.stringify(r.content));
    return (r.structuredContent as { data: T }).data;
  };
  const close = async () => {
    await client.close();
    await server.close();
  };
  return { call, close };
}

describe("session settings over MCP", () => {
  it("memory_remember, memory_context and memory_recall follow each server's own", async () => {
    const cwd = tmp("ynm-mcp-settings-");
    const home = join(tmp("ynm-mcp-settings-home-"), ".ynm");
    const of = (name: string) => ({
      YNM_NAMESPACE: `team/${name}`,
      YNM_CONTEXT_NAMESPACES: `team/${name}`,
    });
    const alpha = await connected(cwd, of("alpha"), home);
    const beta = await connected(cwd, of("beta"), home);
    const saved = await alpha.call<{ namespace: string }>("memory_remember", {
      type: "semantic",
      content: "alpha codeword walrus",
    });
    expect(saved.namespace).toBe("team/alpha");
    await beta.call("memory_remember", { type: "semantic", content: "beta codeword heron" });

    const context = await alpha.call<{ markdown: string }>("memory_context", {});
    expect(context.markdown).toContain("walrus");
    expect(context.markdown).not.toContain("heron");
    const hits = await alpha.call<{ namespace: string }[]>("memory_recall", { text: "codeword" });
    expect(hits.map((h) => h.namespace)).toEqual(["team/alpha"]);
    const named = await alpha.call<{ namespace: string }[]>("memory_recall", {
      namespace: "team/beta",
    });
    expect(named.map((h) => h.namespace)).toEqual(["team/beta"]);
    await alpha.close();
    await beta.close();
  });
});

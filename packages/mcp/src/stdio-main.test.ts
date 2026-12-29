import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { McpServer } from "@modelcontextprotocol/server";
import { createRepo } from "@ynm/store/testing/git";
import { main } from "./index.js";
import { startStdio } from "./transport/stdio.js";

// The real transport takes over the process's stdin and stdout; this one only keeps the factory.
vi.mock("./transport/stdio.js", () => ({ startStdio: vi.fn() }));

afterEach(() => vi.unstubAllEnvs());

it("`main` over stdio serves without memory_people (ynm #288)", async () => {
  vi.stubEnv("YNM_HOME", join(mkdtempSync(join(tmpdir(), "ynm-mcp-home-")), ".ynm"));
  vi.stubEnv("YNM_USER", "proto");
  vi.stubEnv("YNM_NO_CLAUDE_CLI", "1");
  await main(["--stdio", "--cwd", await createRepo(1)]);
  const factory = vi.mocked(startStdio).mock.calls[0]?.[0] as () => McpServer;

  const server = factory();
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  const names = (await client.listTools()).tools.map((t) => t.name);
  expect(names).toContain("memory_recall");
  expect(names).not.toContain("memory_people");
  await client.close();
  await server.close();
});

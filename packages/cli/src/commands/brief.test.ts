import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testEnv, ynmWith } from "../../test/helpers.js";

/** `ynm brief` over a brief written as a dream writes one, with no model. */
describe("ynm brief", () => {
  const dir = mkdtempSync(join(tmpdir(), "ynm-brief-"));
  const env = testEnv({
    YNM_MOUNTS: JSON.stringify([
      { id: "team", level: "distributed", provider: "sqlite", path: join(dir, "team.sqlite") },
    ]),
  });
  const ynm = (...args: string[]) => ynmWith(dir, { env }, ...args);
  const add = (...args: string[]) => {
    const r = ynm("remember", "--level", "distributed", "--namespace", "team", "--json", ...args);
    expect(r.status, r.stderr).toBe(0);
    return (JSON.parse(r.stdout) as { memoryId: string }).memoryId;
  };
  const firstId = () =>
    /\[([0-9a-f]{16})\]/.exec(ynm("brief", "list", "team").stdout)?.[1] as string;

  it("lists items with their sources, rewrites and removes one, and says what it needs", () => {
    expect(ynm("brief", "list", "team").stdout.trim()).toBe("no brief of team");
    const source = add("--type", "semantic", "--content", "The gate was skipped.");
    add(
      "--content",
      "1. Run the gate.",
      "--type",
      "reflective",
      "--subject",
      "brief:team",
      "--data-schema",
      "ynm.brief/v1",
      "--data",
      JSON.stringify({
        items: [{ text: "Run the gate.", kind: "rule", rank: 1, sources: [source] }],
      })
    );
    const listed = ynm("brief", "list", "team").stdout;
    expect(listed).toContain("(rule) Run the gate.");
    expect(listed).toContain(`${source} `);
    expect(listed).toContain("The gate was skipped.");

    const id = firstId();
    expect(ynm("brief", "remove", "team").stderr).toMatch(/needs an item id/);
    expect(ynm("brief", "remove", "team", id).stderr).toMatch(/needs --reason/);
    expect(ynm("brief", "rewrite", "team", id, "--reason", "r").stderr).toMatch(/needs --text/);

    const rewritten = ynm(
      "brief",
      "rewrite",
      "team",
      id,
      "--text",
      "Run the gate first.",
      "--reason",
      "order matters"
    );
    expect(rewritten.status, rewritten.stderr).toBe(0);
    expect(rewritten.stdout).toMatch(/^rewrote the item[\s\S]*Run the gate first\./);

    const removed = ynm("brief", "remove", "team", firstId(), "--reason", "not wanted");
    expect(removed.status, removed.stderr).toBe(0);
    expect(removed.stdout).toMatch(/^removed the item[\s\S]*no items/);
  });
});

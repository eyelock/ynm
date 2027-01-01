import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ynm } from "../../test/helpers.js";

describe("ynm move", () => {
  const dir = mkdtempSync(join(tmpdir(), "ynm-move-"));

  it("says what would move, moves with --yes, and refuses a used name without --merge", () => {
    expect(ynm(dir, "move", "team/old", "team/new").stdout).toBe(
      "personal (personal): 0 memories, 0 records\nnothing to move: team/old has no notes\n"
    );
    const remember = (namespace: string, content: string) =>
      ynm(dir, "remember", "--type", "semantic", "--namespace", namespace, "--content", content);
    expect(remember("team/old", "Deploys are on Fridays").status).toBe(0);
    const dry = ynm(dir, "move", "team/old", "team/new");
    expect(dry.stdout).toContain("team/old -> team/new: 1");
    expect(dry.stdout).toContain("dry run, nothing changed; re-run with --yes to move");
    expect(ynm(dir, "list", "--namespace", "team/old").stdout).toContain("Deploys");
    const done = ynm(dir, "move", "team/old", "team/new", "--yes");
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout).toContain("moved 1 memories from team/old to team/new");
    expect(ynm(dir, "list", "--namespace", "team/new").stdout).toContain("Deploys");

    expect(remember("team/other", "Tabs").status).toBe(0);
    const refused = ynm(dir, "move", "team/other", "team/new", "--yes");
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("already has notes");
    const merged = ynm(dir, "move", "team/other", "team/new", "--yes", "--merge", "--json");
    expect(JSON.parse(merged.stdout)).toMatchObject({ applied: true, to: "team/new" });
    expect(merged.stdout).toContain('"targetMemories": 1');
  });
});

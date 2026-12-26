import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testEnv, ynmWith } from "../../test/helpers.js";

/** `ynm consent` over a candidate written as the share pass writes one, with no model. */
describe("ynm consent", () => {
  const dir = mkdtempSync(join(tmpdir(), "ynm-consent-"));
  const home = join(dir, "home");
  const env = testEnv({ YNM_HOME: home });
  const ynm = (...args: string[]) => ynmWith(dir, { env }, ...args);
  const add = (...args: string[]) => {
    const r = ynm("remember", "--json", ...args);
    expect(r.status, r.stderr).toBe(0);
    return (JSON.parse(r.stdout) as { memoryId: string }).memoryId;
  };

  it("lists, takes an answer and shows the reviewer counts", () => {
    const sources = ["alpha", "bravo", "carol"].map((n) =>
      add("--type", "semantic", "--namespace", `project/${n}`, "--content", `note from ${n}`)
    );
    const off = ynm("consent", "list", "project/alpha");
    expect(off.stdout, off.stderr).toContain("consent is off");

    writeFileSync(
      join(home, "config.json"),
      JSON.stringify({ dream: { share: { consent: true } } })
    );
    expect(ynm("consent", "list", "project/alpha").stdout.trim()).toBe("nothing to answer");
    const id = add(
      "--type",
      "reflective",
      "--content",
      "Run the checks first.",
      "--tags",
      "share-candidate",
      "--data-schema",
      "ynm.share-candidate/v1",
      "--data",
      JSON.stringify({ namespaces: 3, sources })
    );
    expect(ynm("annotate", "--memory-id", id, "--needs-review").status).toBe(0);

    const listed = ynm("consent", "list", "project/alpha").stdout;
    expect(listed).toContain("Run the checks first.  [not answered]");
    expect(listed).toContain("note from alpha");
    expect(listed).not.toContain("note from bravo");
    expect(ynm("consent", "yes", "project/alpha").stderr).toMatch(/needs a candidate id/);
    const yes = ynm("consent", "yes", "project/alpha", id);
    expect(yes.stdout.trim(), yes.stderr).toBe("answered yes for project/alpha");
    expect(ynm("consent", "list", "project/alpha").stdout).toMatch(/\[yes; until \d{4}-/);
    expect(ynm("review", "list").stdout).toContain(
      "[found in 3 namespaces; 1 yes, 0 no, 2 not answered]"
    );
  });
});

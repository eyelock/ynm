import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "..", "scripts", "check-judge-key.mjs");

/** The check `make freeze` runs, with only the given key sources: none from this machine. */
function check(sources: { env?: string; dotEnv?: string; homeEnv?: string }) {
  const repo = mkdtempSync(join(tmpdir(), "ynm-freeze-repo-"));
  const home = mkdtempSync(join(tmpdir(), "ynm-freeze-home-"));
  if (sources.dotEnv !== undefined) writeFileSync(join(repo, ".env"), sources.dotEnv);
  if (sources.homeEnv !== undefined) writeFileSync(join(home, "env"), sources.homeEnv);
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, YNM_HOME: home };
  if (sources.env !== undefined) env.TYPESAFE_API_KEY = sources.env;
  return spawnSync(process.execPath, [script], { cwd: repo, env, encoding: "utf8" });
}

const inFile = "TYPESAFE_API_KEY=fake-key\n";

describe("make freeze's judge key check", () => {
  it.each([
    ["the environment", { env: "fake-key" }],
    ["the home env file", { homeEnv: inFile }],
    ["the repository's .env", { dotEnv: inFile }],
  ])("passes with a key in %s", (_, sources) => {
    expect(check(sources).status).toBe(0);
  });

  it.each([
    ["an empty variable over a key in the file", { env: "", homeEnv: inFile }],
    [
      "an empty .env line over a key in the file",
      { dotEnv: "TYPESAFE_API_KEY=\n", homeEnv: inFile },
    ],
    ["an empty value in the file", { homeEnv: "TYPESAFE_API_KEY=\n" }],
    ["an empty quoted value in the file", { homeEnv: 'export TYPESAFE_API_KEY=""\n' }],
  ])("fails as empty on %s", (_, sources) => {
    const run = check(sources);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("TYPESAFE_API_KEY is set but empty");
  });

  it("fails as unset with no key anywhere", () => {
    const run = check({});
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("TYPESAFE_API_KEY is not set");
  });
});

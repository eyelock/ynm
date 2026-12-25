import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ynmWith } from "../../test/helpers.js";

describe("the automatic brief from the CLI", () => {
  const dir = mkdtempSync(join(tmpdir(), "ynm-auto-"));
  const home = mkdtempSync(join(tmpdir(), "ynm-auto-home-"));
  writeFileSync(
    join(home, "config.json"),
    JSON.stringify({
      dream: {
        writer: "none",
        brief: { trigger: { namespaces: ["project/auto"], newMemories: 1 } },
      },
    })
  );
  const run = (input: string, ...args: string[]) =>
    ynmWith(dir, { input, env: { YNM_HOME: home } }, ...args);
  const status = () => run("", "status").stdout;

  it("the Stop hook starts the dream of a due namespace, and status shows how it went", async () => {
    expect(status()).toMatch(/^dream project\/auto: never$/m);
    run("", "remember", "--type", "semantic", "--namespace", "project/auto", "--content", "a fact");
    const hook = run(JSON.stringify({ session_id: "auto", cwd: dir }), "hook", "stop");
    expect(hook.stdout).toBe("{}\n");
    // The run is detached: wait for its outcome.
    await expect
      .poll(status, { timeout: 30_000, interval: 250 })
      .toMatch(/^dream project\/auto: never, failed \S+: .*writer/m);
  }, 60_000);

  it("dream --auto reports a failed run, and needs a namespace", () => {
    const failed = run("", "dream", "--auto", "--namespace", "project/auto");
    expect(failed.status).toBe(1);
    expect(failed.stdout).toMatch(/^project\/auto: failed: /);
    const json = JSON.parse(run("", "status", "--json").stdout) as { dreams: unknown[] };
    expect(json.dreams).toMatchObject([{ namespace: "project/auto", running: false }]);
    expect(run("", "dream", "--auto").status).toBe(2);
    const quiet = run("", "dream", "--auto", "--namespace", "project/none");
    expect(quiet.status, quiet.stderr).toBe(0);
    expect(quiet.stdout.trim()).toBe("project/none: dreamed");
  });
});

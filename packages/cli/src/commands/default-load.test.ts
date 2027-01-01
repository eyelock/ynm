import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unwrapped, ynmWith } from "../../test/helpers.js";

/* What `ynm` loads with no namespace and no setting (ADR-022). Nothing here calls a model. */

const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));

describe("the default load, from the command line", () => {
  const env = { YNM_HOME: join(tmp("ynm-default-home-"), ".ynm") };
  const project = () => {
    const cwd = tmp("ynm-default-");
    execFileSync("git", ["init", "-q"], { cwd });
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "i"],
      { cwd }
    );
    return cwd;
  };
  const one = project();
  const two = project();

  function run(cwd: string, ...args: string[]) {
    const r = ynmWith(cwd, { env }, ...args);
    expect(r.status, r.stderr).toBe(0);
    return r.stdout;
  }
  const remember = (cwd: string, content: string, ...args: string[]) =>
    run(cwd, "remember", "--type", "semantic", "--content", content, ...args);

  beforeAll(() => {
    for (const cwd of [one, two]) run(cwd, "init", "--no-hooks");
    remember(one, "codeword walrus mine");
    remember(one, "codeword heron project one", "--level", "distributed");
    remember(two, "codeword otter project two", "--level", "distributed");
    remember(one, "codeword badger filed elsewhere", "--namespace", "team/a");
  }, 60_000);

  const routes = {
    hook: ["hook", "session-start"],
    context: ["context"],
    recall: ["recall", "--text", "codeword"],
  };

  for (const [name, args] of Object.entries(routes)) {
    it(`${name} reads the user's own and the project's notes, and all of them with --everywhere`, () => {
      const plain = run(one, ...args);
      expect(plain).toContain("walrus");
      expect(plain).toContain("heron");
      expect(plain).not.toContain("otter");
      expect(plain).not.toContain("badger");
      const all = run(one, ...args, "--everywhere");
      expect(all).toContain("badger");
      expect(all).not.toContain("otter");
    });
  }

  it("refuses --everywhere with a namespace", () => {
    for (const args of [routes.context, routes.recall]) {
      const r = ynmWith(one, { env }, ...args, "--everywhere", "--namespace", "team/a");
      expect(r.status).not.toBe(0);
      expect(unwrapped(r.stderr)).toContain("not both");
    }
    const h = ynmWith(one, { env }, ...routes.hook, "--everywhere", "--namespace", "team/a");
    expect(h.stdout).toBe("{}\n");
  });
});

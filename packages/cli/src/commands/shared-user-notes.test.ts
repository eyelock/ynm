import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBare } from "@ynm/store/testing/git";
import { ynmWith } from "../../test/helpers.js";

/* Two people share one git-shared store (ADR-024). Nothing here calls a model. */

const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));

describe("another person's user/ notes in a git-shared store", () => {
  const person = (name: string) => ({
    cwd: tmp(`ynm-shared-${name}-`),
    env: { YNM_HOME: join(tmp(`ynm-shared-${name}-home-`), ".ynm"), YNM_USER: name },
  });
  const ada = person("ada");
  const bo = person("bo");

  function run(who: typeof ada, ...args: string[]) {
    const r = ynmWith(who.cwd, { env: who.env }, ...args);
    expect(r.status, r.stderr).toBe(0);
    return r.stdout;
  }
  const share = (who: typeof ada, content: string, namespace: string) => {
    const saved = run(
      who,
      ...["remember", "--type", "semantic", "--content", content, "--namespace", namespace],
      ...["--level", "distributed", "--json"]
    );
    return (JSON.parse(saved) as { memoryId: string }).memoryId;
  };

  beforeAll(async () => {
    // One history for both: memory is anchored on the repository's first commit.
    const remote = await createBare();
    for (const who of [ada, bo]) {
      execFileSync("git", ["clone", "-q", remote, who.cwd]);
      run(who, "init", "--no-hooks");
    }
    share(ada, "codeword walrus ada", "@me");
    share(ada, "codeword heron team", "common");
    run(ada, "sync");
    run(bo, "sync");
    const pinned = share(bo, "codeword otter bo", "@me");
    run(bo, "pin", pinned);
    share(bo, "codeword badger bo below", "user/bo/sub");
    run(bo, "sync");
    run(ada, "sync");
  }, 60_000);

  const routes = {
    hook: ["hook", "session-start"],
    context: ["context"],
    "sized context": ["context", "--memory", "small"],
    recall: ["recall", "--text", "codeword"],
  };

  for (const [name, args] of Object.entries(routes)) {
    it(`${name} loads your own and the shared notes, not the other person's`, () => {
      const hers = run(ada, ...args);
      expect(hers).toContain("walrus");
      expect(hers).toContain("heron");
      expect(hers).not.toContain("otter");
      expect(hers).not.toContain("badger");
      expect(hers).not.toContain("left out");
      const his = run(bo, ...args);
      expect(his).toContain("otter");
      expect(his).toContain("badger");
      expect(his).toContain("heron");
      expect(his).not.toContain("walrus");
    });

    it(`${name} loads theirs with --everywhere`, () => {
      expect(run(ada, ...args, "--everywhere")).toContain("otter");
    });
  }

  it("loads theirs when named", () => {
    expect(run(ada, "recall", "--namespace", "user/bo")).toContain("otter");
    expect(run(ada, "context", "--namespace", "user/bo")).toContain("otter");
  });
});

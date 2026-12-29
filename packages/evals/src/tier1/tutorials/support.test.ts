import { rmSync } from "node:fs";
import { privateSandbox, sandboxEnv, tutorialBlocks } from "./support.js";

describe("tutorial sandbox environment", () => {
  const keys = ["TYPESAFE_API_KEY", "OPENAI_API_KEY", "YNM_OPENAI_BASE_URL", "YNM_OPENAI_MODEL"];
  let root: string;

  beforeAll(() => {
    root = privateSandbox();
  });
  beforeEach(() => {
    for (const key of keys) vi.stubEnv(key, "from-the-shell");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("drops the model keys and endpoints the caller's shell exports", () => {
    const env = sandboxEnv(root, tutorialBlocks("```bash\nynm list\n```"));
    for (const key of keys) expect(env[key], key).toBeUndefined();
  });

  it("keeps the one a tutorial marks a step as needing", () => {
    const marked = "<!-- tutorial: skip unless TYPESAFE_API_KEY -->\n```bash\nynm dream\n```";
    const env = sandboxEnv(root, tutorialBlocks(marked));
    expect(env.TYPESAFE_API_KEY).toBe("from-the-shell");
    expect(env.OPENAI_API_KEY).toBeUndefined();
  });
});

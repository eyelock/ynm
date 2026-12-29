import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { TOOL_SPECS } from "@ynm/service";

/**
 * The generated docs (scripts/gen-docs.mjs, `make docs-gen`) are checked in. Regenerating them
 * into a temporary directory must reproduce the checked-in files exactly, the same guard
 * `pnpm gen:clients` has. Links in docs/ must resolve, and every YNM_* variable the code reads
 * must be documented in the configuration reference.
 */
const repoRoot = join(import.meta.dirname, "..", "..", "..", "..", "..");
const script = join(repoRoot, "scripts", "gen-docs.mjs");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("tier1 generated docs", () => {
  it("regeneration reproduces the checked-in docs (run `make docs-gen` after a change)", () => {
    const out = mkdtempSync(join(tmpdir(), "ynm-docs-"));
    const r = spawnSync("node", [script, "--out", out], { cwd: repoRoot, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const generated = files(out);
    expect(generated.length).toBeGreaterThan(0);
    for (const file of generated) {
      const rel = relative(out, file);
      expect(readFileSync(file, "utf8"), `docs/${rel} is stale; run make docs-gen`).toBe(
        readFileSync(join(repoRoot, "docs", rel), "utf8")
      );
    }
  });

  it("the tool counts in the README and the MCP reference match TOOL_SPECS", () => {
    const words = [
      "no",
      "one",
      "two",
      "three",
      "four",
      "five",
      "six",
      "seven",
      "eight",
      "nine",
      "ten",
      "eleven",
      "twelve",
      "thirteen",
      "fourteen",
      "fifteen",
      "sixteen",
    ];
    const n = TOOL_SPECS.length;
    // The README speaks of a local client, which over stdio is not offered `memory_people`.
    const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
    expect(readme, "README.md names the wrong number of tools").toContain(
      `\`memory_remember\` and ${words[n - 3]} more tools`
    );
    const mcp = readFileSync(join(repoRoot, "docs", "reference", "mcp.md"), "utf8");
    expect(mcp, "docs/reference/mcp.md names the wrong number of tools").toContain(
      `: ${words[n]} tools,`
    );
  });

  it("every relative link and anchor in docs/ resolves", () => {
    const r = spawnSync("node", [script, "--check-links"], { cwd: repoRoot, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });

  it("every YNM_* environment variable is in the configuration reference", () => {
    const sources = [
      ...readdirSync(join(repoRoot, "packages")).flatMap((pkg) =>
        ["src", "scripts", "bin"].flatMap((sub) => {
          const dir = join(repoRoot, "packages", pkg, sub);
          try {
            return files(dir);
          } catch {
            return [];
          }
        })
      ),
      ...files(join(repoRoot, "infra")),
      join(repoRoot, "Dockerfile"),
      join(repoRoot, ".github", "workflows", "ci.yml"),
    ].filter((f) => /\.(ts|mjs|js|sh|yml)$|Dockerfile$/.test(f));
    const vars = new Set<string>();
    for (const f of sources)
      for (const m of readFileSync(f, "utf8").matchAll(/\bYNM_[A-Z][A-Z0-9_]*[A-Z0-9]\b/g))
        vars.add(m[0]);
    const doc = readFileSync(join(repoRoot, "docs", "reference", "configuration.md"), "utf8");
    const missing = [...vars].filter((v) => !doc.includes(`\`${v}\``)).sort();
    expect(missing).toEqual([]);
  });
});

// Design records are internal: user docs, generated reference pages and the text the product
// prints (errors, doctor lines, flag and tool descriptions) never cite them.
describe("user-facing text has no design-record references", () => {
  const repo = join(import.meta.dirname, "..", "..", "..", "..", "..");
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]
    );
  it("docs outside docs/adr, and the root README", () => {
    const files = [
      ...walk(join(repo, "docs")).filter((f) => !f.includes(`${join("docs", "adr")}`)),
      join(repo, "README.md"),
    ].filter((f) => /\.(md|html)$/.test(f));
    const hits = files.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((line, i) => ({ f, i: i + 1, line }))
        .filter(({ line }) => /\bADR-\d|\badr\//i.test(line))
        .map(({ f, i, line }) => `${f.slice(repo.length + 1)}:${i}: ${line.trim()}`)
    );
    expect(hits).toEqual([]);
  });
  it("strings the product prints", () => {
    const src = ["cli", "mcp", "service", "store", "model", "index", "models", "wiki"].flatMap(
      (p) =>
        walk(join(repo, "packages", p, "src")).filter(
          (f) => f.endsWith(".ts") && !/\.test\.ts$|testing\//.test(f)
        )
    );
    const hits = src.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((line, i) => ({ i: i + 1, line }))
        .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /["'`][^"'`]*\bADR-\d/.test(line))
        .map(({ i, line }) => `${f.slice(repo.length + 1)}:${i}: ${line.trim()}`)
    );
    expect(hits).toEqual([]);
  });
});

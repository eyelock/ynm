import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const script = join(__dirname, "..", "..", "..", "scripts", "release", "formula.mjs");
const dir = mkdtempSync(join(tmpdir(), "ynm-formula-"));
const manifest = join(dir, "manifest.json");
const version = "1.2.3";
const standalone = ["darwin", "linux"].flatMap((os) =>
  ["amd64", "arm64"].map((arch) => ({
    file: `ynm_${version}_${os}_${arch}.tar.gz`,
    kind: "standalone",
    os,
    arch,
    sha256: "a".repeat(64),
  }))
);
const slim = {
  file: `ynm_${version}_slim.tar.gz`,
  kind: "slim",
  os: "any",
  arch: "any",
  sha256: "b".repeat(64),
};
writeFileSync(manifest, JSON.stringify({ version, assets: [...standalone, slim] }));

const render = (which: string) => {
  const r = spawnSync("node", [script, manifest, which], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};
const at = (text: string, needle: string) => {
  const i = text.indexOf(needle);
  expect(i, `${needle} missing`).toBeGreaterThanOrEqual(0);
  return i;
};

afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Homebrew's FormulaAudit/ComponentsOrder and strict audit, checked with `brew style` / `brew audit --strict`.
describe("generated Homebrew formulae", () => {
  it("ynm puts on_macos and on_linux before conflicts_with, and before test", () => {
    const rb = render("ynm");
    expect(at(rb, 'depends_on "git"')).toBeLessThan(at(rb, "on_macos do"));
    expect(at(rb, "on_linux do")).toBeLessThan(at(rb, "conflicts_with"));
    expect(at(rb, "conflicts_with")).toBeLessThan(at(rb, "test do"));
  });

  it("ynm-slim puts url, version-free sha256, license, depends_on, conflicts_with, install, test in order", () => {
    const rb = render("ynm-slim");
    const order = [
      "url ",
      "sha256 ",
      "license ",
      "depends_on ",
      "conflicts_with",
      "def install",
      "test do",
    ];
    const positions = order.map((n) => at(rb, n));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("omits version, which Homebrew scans from the url", () => {
    expect(render("ynm")).not.toMatch(/^\s*version /m);
    expect(render("ynm-slim")).not.toMatch(/^\s*version /m);
  });

  it("uses Homebrew's path helpers and an unescaped shell variable", () => {
    const slimRb = render("ynm-slim");
    expect(slimRb).toContain('formula_opt_bin("node")');
    expect(slimRb).not.toContain('Formula["node"]');
    expect(slimRb).not.toContain("\\$");
    expect(render("ynm")).toContain('system bin/"ynm", "serve", "--help"');
  });
});

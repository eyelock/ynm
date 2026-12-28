import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript script helper, no declaration file
import { escapeCellText, escapeRegExp } from "../../../../../scripts/lib/escape.mjs";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../..");
const manifestScript = join(root, "scripts", "release", "manifest.mjs");

describe("escapeRegExp", () => {
  it("escapes every metacharacter, backslash included", () => {
    for (const s of ["1.0.0", "1.0+b", "1.0\\", "1(0", "a|b", "[x]", "^$*?{}"]) {
      expect(new RegExp(`^${escapeRegExp(s)}$`).test(s)).toBe(true);
    }
    expect(new RegExp(`^${escapeRegExp("1.0")}$`).test("1x0")).toBe(false);
    expect(new RegExp(`^${escapeRegExp("a|b")}$`).test("a")).toBe(false);
  });
});

describe("escapeCellText", () => {
  it("escapes a pipe", () => {
    expect(escapeCellText("a|b")).toBe("a\\|b");
  });

  it("escapes a backslash before a pipe, so the pipe cannot end the cell", () => {
    expect(escapeCellText("a\\|b")).toBe("a\\\\\\|b");
  });

  it("keeps backslashes literal inside a code span and escapes only its pipes", () => {
    expect(escapeCellText('`say \\"hi\\" \\| there`')).toBe('`say \\"hi\\" \\\\| there`');
    expect(escapeCellText("`a|b` and a\\b")).toBe("`a\\|b` and a\\\\b");
  });

  it("folds newlines into spaces", () => {
    expect(escapeCellText("a\nb")).toBe("a b");
  });
});

describe("release manifest.mjs", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("matches asset names literally for a version with regex metacharacters", () => {
    dir = mkdtempSync(join(tmpdir(), "ynm-manifest-"));
    const version = "1.0(0";
    for (const f of [
      `ynm_${version}_slim.tar.gz`,
      `ynm_${version}_linux_amd64.tar.gz`,
      "ynm_1.0x0_slim.tar.gz",
    ]) {
      writeFileSync(join(dir, f), "x");
    }
    execFileSync("node", [manifestScript, version, dir]);
    const { assets } = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    expect(assets.map((a: { file: string }) => a.file).sort()).toEqual([
      `ynm_${version}_linux_amd64.tar.gz`,
      `ynm_${version}_slim.tar.gz`,
    ]);
  });

  it("does not let a dot match another character", () => {
    dir = mkdtempSync(join(tmpdir(), "ynm-manifest-"));
    writeFileSync(join(dir, "ynm_1x0_slim.tar.gz"), "x");
    writeFileSync(join(dir, "ynm_1x0_linux_amd64.tar.gz"), "x");
    const r = spawnSync("node", [manifestScript, "1.0", dir], { encoding: "utf8" });
    expect(r.status).toBe(1);
  });
});

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { OLD_PI_SKILLS, oldFileFate, readOldFile, removeOldFile } from "./index.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const fixtures = join(import.meta.dirname, "..", "..", "test", "fixtures", "old-pi-skill");
const released = (version: string) => readFileSync(join(fixtures, `${version}.md`), "utf8");
const generated = [sha("made by ynm\n")];

// The decision touches no disk, so this is where every case that must be kept is tried.
describe("oldFileFate", () => {
  it("removes only the skills releases wrote, byte for byte", () => {
    for (const version of ["v0.1.0", "v0.6.5"])
      expect(oldFileFate({ content: released(version), plain: true }, OLD_PI_SKILLS)).toBe(
        "remove"
      );
  });

  it("keeps an edited, an empty and an unknown file, and one that is not plain", () => {
    const content = released("v0.6.5");
    for (const edited of [`${content}mine\n`, content.replaceAll("\n", "\r\n"), ""])
      expect(oldFileFate({ content: edited, plain: true }, OLD_PI_SKILLS)).toBe("keep");
    expect(oldFileFate({ content, plain: false }, OLD_PI_SKILLS)).toBe("keep");
    expect(oldFileFate({ content, plain: true }, [])).toBe("keep");
  });

  it("finds nothing to do when there is no file", () => {
    expect(oldFileFate({ content: undefined, plain: false }, OLD_PI_SKILLS)).toBe("absent");
  });
});

// The delete is only ever handed paths inside a directory this test made.
describe("removeOldFile", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ynm-replaced-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function inRoot(path: string): string {
    expect(relative(root, path).startsWith("..")).toBe(false);
    return path;
  }
  function write(path: string, content: string): string {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(inRoot(path), content);
    return path;
  }

  it("deletes a generated file and the directory it leaves empty", () => {
    const file = write(join(root, "old", "SKILL.md"), "made by ynm\n");
    expect(removeOldFile(inRoot(file), generated)).toBe(true);
    expect(existsSync(join(root, "old"))).toBe(false);
    expect(existsSync(root)).toBe(true);
    expect(removeOldFile(inRoot(file), generated)).toBe(false);
  });

  it("keeps a directory that holds other files", () => {
    const file = write(join(root, "old", "SKILL.md"), "made by ynm\n");
    const mine = write(join(root, "old", "notes.md"), "mine");
    expect(removeOldFile(inRoot(file), generated)).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(mine, "utf8")).toBe("mine");
  });

  it("keeps an edited file", () => {
    const file = write(join(root, "old", "SKILL.md"), "made by ynm\nand edited\n");
    expect(removeOldFile(inRoot(file), generated)).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("made by ynm\nand edited\n");
  });

  it("keeps a linked file, a file in a linked directory and a directory in its place", () => {
    const real = write(join(root, "real", "SKILL.md"), "made by ynm\n");
    mkdirSync(join(root, "linked-file"));
    symlinkSync(real, inRoot(join(root, "linked-file", "SKILL.md")));
    symlinkSync(join(root, "real"), inRoot(join(root, "linked-dir")));
    mkdirSync(join(root, "a-dir", "SKILL.md"), { recursive: true });
    for (const dir of ["linked-file", "linked-dir", "a-dir"]) {
      const path = join(root, dir, "SKILL.md");
      expect(oldFileFate(readOldFile(path), generated)).toBe("keep");
      expect(removeOldFile(inRoot(path), generated)).toBe(false);
      expect(existsSync(path)).toBe(true);
    }
    expect(existsSync(real)).toBe(true);
  });
});

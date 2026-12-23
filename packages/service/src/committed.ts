import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, type Stats } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

/** Set by git around a hook; they would point `git -C` at another repository or index. */
const GIT_POINTERS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"];

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** The paths git tracks `depth` folders deep in the work tree at `top`. Throws when git cannot say. */
function tracked(top: string, depth: number): string[] {
  const env = { ...process.env };
  for (const name of GIT_POINTERS) delete env[name];
  const glob = `:(glob)${Array.from({ length: depth }, () => "*").join("/")}`;
  return execFileSync("git", ["-C", top, "ls-files", "-z", "--cached", "--", glob], {
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split("\0")
    .filter(Boolean);
}

/**
 * Whether the work tree at `top` supplies `file`: git tracks it, or a symbolic link on the way to
 * it. Names are matched by what they open (device and inode), not by spelling, because a
 * filesystem that ignores case opens `.ENV`, or a Unicode look-alike, when ynm asks for `.env`.
 */
function suppliedBy(top: string, file: string): boolean {
  const parts = relative(top, file).split(sep);
  return parts.some((_, i) => {
    const stat = lstatOrNull(join(top, ...parts.slice(0, i + 1)));
    // A folder on the way is not itself a tracked file; a link there is.
    if (!stat || (i < parts.length - 1 && !stat.isSymbolicLink())) return false;
    return tracked(top, i + 1).some((path) => {
      const other = lstatOrNull(join(top, path));
      return other?.ino === stat.ino && other.dev === stat.dev;
    });
  });
}

/**
 * Whether `file` came with a repository rather than from the user: a work tree that holds it tracks
 * it, or a link leading to it. Every folder above with a `.git` is asked, so neither a submodule nor
 * a committed folder made to look like a repository of its own hides a committed file. When git
 * cannot say, the answer is yes.
 */
export function isCommitted(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    for (let top = dirname(file); ; top = dirname(top)) {
      if (existsSync(join(top, ".git")) && suppliedBy(top, file)) return true;
      if (top === dirname(top)) return false;
    }
  } catch {
    return true;
  }
}

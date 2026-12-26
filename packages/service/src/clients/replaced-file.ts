import { createHash } from "node:crypto";
import { lstatSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";

/** What is known about a file ynm might delete. */
export interface OldFile {
  /** Its text; undefined when there is no such file. */
  content: string | undefined;
  /** It is a regular file in a real directory, not reached through a symbolic link. */
  plain: boolean;
}

/**
 * Whether a file an earlier ynm wrote may be deleted. Only a plain file whose content is, byte for
 * byte, one ynm generated (`generated` holds the SHA-256 of each) may go; an edited, linked or
 * unknown one is kept. Decides only: it touches no disk.
 */
export function oldFileFate(
  file: OldFile,
  generated: readonly string[]
): "absent" | "remove" | "keep" {
  if (file.content === undefined) return "absent";
  const sha = createHash("sha256").update(file.content).digest("hex");
  return file.plain && generated.includes(sha) ? "remove" : "keep";
}

export function readOldFile(path: string): OldFile {
  try {
    const plain = lstatSync(path).isFile() && !lstatSync(dirname(path)).isSymbolicLink();
    return { content: readFileSync(path, "utf8"), plain };
  } catch (e) {
    const gone = ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");
    // Something is there but cannot be read as a file: never ynm's to delete.
    return { content: gone ? undefined : "", plain: false };
  }
}

/**
 * Deletes the one file at `path`, and its directory if that leaves it empty. Reads and decides
 * again first, so a file edited since the plan was made is kept. True when it was deleted.
 */
export function removeOldFile(path: string, generated: readonly string[]): boolean {
  if (oldFileFate(readOldFile(path), generated) !== "remove") return false;
  unlinkSync(path);
  try {
    rmdirSync(dirname(path)); // refuses a directory that still holds anything
  } catch {
    // the user keeps other files there
  }
  return true;
}

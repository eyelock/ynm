import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

/**
 * Setup file run before every test file. Many tests make scratch directories with
 * mkdtemp(join(tmpdir(), ...)) and never remove them, so each run left directories behind in
 * TMPDIR. Give each test file its own TMPDIR (os.tmpdir() and spawned child processes both read
 * it), and remove it once the file's tests finish, whatever the test did or forgot to do.
 */
const previous = process.env.TMPDIR;
const root = mkdtempSync(join(tmpdir(), "ynm-test-"));
process.env.TMPDIR = root;

afterAll(() => {
  if (previous === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = previous;
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

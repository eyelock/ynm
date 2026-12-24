import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const LastStartSchema = z.object({ at: z.string(), items: z.array(z.string()) });
/** What each namespace's last session start on this machine saw. */
export type LastStarts = Record<string, z.infer<typeof LastStartSchema>>;

const fileFor = (home: string, namespace: string) =>
  join(home, "starts", `${encodeURIComponent(namespace)}.json`);

export function readLastStarts(home: string, namespaces: string[]): LastStarts {
  const out: LastStarts = {};
  for (const namespace of namespaces) {
    try {
      out[namespace] = LastStartSchema.parse(
        JSON.parse(readFileSync(fileFor(home, namespace), "utf8"))
      );
    } catch {
      // no start yet, or an unreadable record: nothing to compare with
    }
  }
  return out;
}

/** Never throws: a start that cannot be recorded still gets its block. */
export function writeLastStarts(home: string, seen: LastStarts): void {
  try {
    mkdirSync(join(home, "starts"), { recursive: true });
    for (const [namespace, start] of Object.entries(seen))
      writeFileSync(fileFor(home, namespace), JSON.stringify(start));
  } catch {
    // the next start says nothing changed rather than failing this one
  }
}

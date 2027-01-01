import { z } from "zod";
import { NamespaceSchema } from "./record.js";

/** The name of the store document that lists the namespaces moved in it (ADR-020). */
export const MOVES_DOCUMENT = "moves";

const MoveSchema = z.object({ from: NamespaceSchema, to: NamespaceSchema, at: z.string() });
export type NamespaceMove = z.infer<typeof MoveSchema>;

const MovesSchema = z.object({ v: z.literal(1), moves: z.array(MoveSchema) });

export function parseMoves(text: string | undefined): NamespaceMove[] {
  if (!text) return [];
  return MovesSchema.parse(JSON.parse(text)).moves;
}

export function serializeMoves(moves: NamespaceMove[]): string {
  return `${JSON.stringify({ v: 1, moves })}\n`;
}

const within = (ns: string, prefix: string) => ns === prefix || ns.startsWith(`${prefix}/`);
const overlaps = (a: string, b: string) => within(a, b) || within(b, a);

/**
 * The list with one more move. A name that is a target again is no longer moved away from, and
 * an earlier move into the moved name now leads to where it went, so the list never loops.
 */
export function addMove(moves: NamespaceMove[], move: NamespaceMove): NamespaceMove[] {
  const out: NamespaceMove[] = [];
  for (const m of moves) {
    if (m.from === move.from || overlaps(m.from, move.to)) continue;
    const to = within(m.to, move.from) ? `${move.to}${m.to.slice(move.from.length)}` : m.to;
    out.push({ ...m, to });
  }
  out.push(move);
  return out;
}

/** Two clones' lists, replayed oldest first; the same result whichever clone is "ours". */
export function mergeMovesText(ours: string, theirs: string): string {
  const key = (m: NamespaceMove) => `${m.at} ${m.from} ${m.to}`;
  const all = [...parseMoves(ours), ...parseMoves(theirs)].sort((a, b) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0
  );
  return serializeMoves(all.reduce(addMove, [] as NamespaceMove[]));
}

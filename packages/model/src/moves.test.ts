import { addMove, mergeMovesText, parseMoves, serializeMoves } from "./moves.js";

const move = (from: string, to: string, at: string) => ({ from, to, at });
const list = (...moves: ReturnType<typeof move>[]) => serializeMoves(moves);

describe("the list of moves", () => {
  it("is empty without a document", () => {
    expect(parseMoves(undefined)).toEqual([]);
  });

  it("follows chains, and what is under the moved name", () => {
    expect(addMove([move("x", "a/sub", "1")], move("a", "b", "2"))).toEqual([
      move("x", "b/sub", "1"),
      move("a", "b", "2"),
    ]);
  });

  it("never loops, and merges two clones' lists in time order", () => {
    const first = list(move("a", "b", "1"));
    expect(parseMoves(mergeMovesText(list(move("b", "c", "2")), first))).toEqual([
      move("a", "c", "1"),
      move("b", "c", "2"),
    ]);
    expect(parseMoves(mergeMovesText(first, list(move("b", "a", "2"))))).toEqual([
      move("b", "a", "2"),
    ]);
    expect(parseMoves(mergeMovesText(first, first))).toEqual([move("a", "b", "1")]);
    const sameTime = list(move("b", "c", "1"));
    expect(mergeMovesText(sameTime, first)).toBe(mergeMovesText(first, sameTime));
  });
});

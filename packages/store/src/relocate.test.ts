import { movedNamespace, relocateRecord, withoutRecords } from "./relocate.js";
import { makeRecord } from "./testing/conformance.js";

describe("relocation", () => {
  it("renames the namespace and what is under it", () => {
    expect(movedNamespace("a/b", "a/b", "x")).toBe("x");
    expect(movedNamespace("a/b/c", "a/b", "x/y")).toBe("x/y/c");
  });

  it("renames the namespaces inside a snapshot's payload", () => {
    const inner = makeRecord({ namespace: "a" });
    const snapshot = makeRecord({
      namespace: "a",
      op: "snapshot",
      data: {
        memories: [{ namespace: "a/sub", current: inner, subject: "a" }],
        orphans: [makeRecord({ namespace: "ab" })],
      },
    });
    const moved = relocateRecord(snapshot, { from: "a", to: "z" });
    expect(moved.data).toMatchObject({
      memories: [{ namespace: "z/sub", current: { namespace: "z" }, subject: "a" }],
      orphans: [{ namespace: "ab" }],
    });
    const bare = makeRecord({ namespace: "a", op: "snapshot", data: { memories: [] } });
    expect(relocateRecord(bare, { from: "a", to: "z" }).data).toEqual({
      memories: [],
      orphans: [],
    });
  });

  it("renames a brief's subject and summary, in a record and inside a snapshot", () => {
    const named = (namespace: string) => ({
      type: "reflective" as const,
      namespace,
      subject: `brief:${namespace}`,
      summary: `Brief of ${namespace}`,
    });
    const snapshot = makeRecord({
      ...named("a"),
      op: "snapshot",
      data: {
        memories: [{ ...named("a/sub"), current: makeRecord(named("a/sub")) }],
        orphans: [makeRecord(named("a"))],
      },
    });
    expect(relocateRecord(snapshot, { from: "a", to: "z" })).toMatchObject({
      ...named("z"),
      data: {
        memories: [{ ...named("z/sub"), current: named("z/sub") }],
        orphans: [named("z")],
      },
    });
    // Another namespace's brief subject is only a subject here.
    const other = makeRecord({ ...named("a"), subject: "brief:b" });
    expect(relocateRecord(other, { from: "a", to: "z" }).subject).toBe("brief:b");
  });

  it("drops only the named lines and keeps an unreadable one byte for byte", () => {
    const text = '{"id":"1"}\n{broken\nnull\n{"id":"2"}\n';
    expect(withoutRecords(text, new Set(["1"]))).toBe('{broken\nnull\n{"id":"2"}\n');
    expect(withoutRecords('{"id":"1"}\n', new Set(["1"]))).toBe("");
  });
});

import { logBody } from "./redact.js";

/** Runs `fn` and fails if it takes anywhere near as long as a quadratic scan of its input would. */
function quickly<T>(fn: () => T): T {
  const start = performance.now();
  const out = fn();
  expect(performance.now() - start).toBeLessThan(1000);
  return out;
}

describe("logBody", () => {
  it("takes linear time on a line of escaped quotes with no closing one", () => {
    const line = `"${'\\"'.repeat(30_000)}`;
    quickly(() => logBody(line, []));
  });

  it("masks closed quoted strings and leaves an unclosed one", () => {
    expect(logBody('got "a \\" b" and "c', [])).toBe('got "…" and "c');
  });
});

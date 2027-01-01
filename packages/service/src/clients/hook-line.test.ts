import { withVariables } from "./hook-line.js";

const env = { A: "1" };

describe("withVariables", () => {
  it.each([
    ["ynm hook stop", "A=1 ynm hook stop"],
    ["  A=0 B=$HOME/x ynm hook stop\n", "A=1 B=$HOME/x ynm hook stop"],
    ['"/a b/ynm" hook stop', 'A=1 "/a b/ynm" hook stop'],
    ["command ynm hook stop", "A=1 command ynm hook stop"],
    ["nice ynm hook stop 2>> log", "A=1 nice ynm hook stop 2>> log"],
    [
      "timeout -k 1 --signal=INT --foreground 2.5s ynm hook stop",
      "A=1 timeout -k 1 --signal=INT --foreground 2.5s ynm hook stop",
    ],
  ])("sets them on `%s`", (line, set) => {
    expect(withVariables(line, env)).toBe(set);
  });

  it.each([
    "cd . && ynm hook stop",
    "B='x' ynm hook stop",
    '"B=1" ynm hook stop',
    "B+=1 ynm hook stop",
    "command -v ynm hook stop",
    "timeout --other 5 ynm hook stop",
    "timeout ynm hook stop",
    "ynm hook stop <<EOF",
    "ynm hook stop < <(cat)",
    "ynm hook stop $((1))",
    "ynm hook stop $'x'",
    "ynm hook stop \\",
    'ynm hook stop "unclosed',
    'ynm hook stop "$(pwd)"',
    "",
  ])("refuses `%s`", (line) => {
    expect(withVariables(line, env)).toBeUndefined();
  });
});

/**
 * Setting variables on a hook line a user may have changed. A `NAME=value` at the start of a line
 * reaches the first command only, and reading a shell line in general is not something to guess
 * at. So this accepts one shape and refuses all others: plain `NAME=value` assignments, then one
 * simple command that runs ynm.
 */

interface Word {
  /** Where the word starts in the line. */
  at: number;
  /** As written. */
  raw: string;
  /** With its quotes removed. */
  text: string;
}

/**
 * One piece of a simple command: space, a comment, a redirection, a quoted string or plain text.
 * What matches none of them is refused: `; & | ( )`, a newline, a backtick, `$(`, `$'`, a
 * backslash, a here-document and an unclosed quote.
 */
const PIECE =
  /([ \t]+|(?<![^ \t])#.*$)|((?:(?<![^ \t])\d+)?(?:>>|[<>]&(?=[\d-])|>|<(?![<>])))|('[^'\n]*'|"(?:[^"\\`$\n]|\$(?!\())*"|(?:\$(?!['(])|[^ \t\n;&|()<>'"`\\$])+)/y;

/** The words of a simple command, and how many came before its first redirection. */
function simpleCommand(line: string): { words: Word[]; plain: number } | undefined {
  const words: Word[] = [];
  let plain: number | undefined;
  let word: Word | undefined;
  PIECE.lastIndex = 0;
  while (PIECE.lastIndex < line.length) {
    const at = PIECE.lastIndex;
    const m = PIECE.exec(line);
    if (!m) return undefined;
    const part = m[3];
    if (part === undefined) {
      word = undefined;
      if (m[2] !== undefined) plain ??= words.length;
      continue;
    }
    if (!word) {
      word = { at, raw: "", text: "" };
      words.push(word);
    }
    word.raw += part;
    word.text += /^["']/.test(part) ? part.slice(1, -1) : part;
  }
  return { words, plain: plain ?? words.length };
}

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;

/**
 * Where ynm is among `words`, looking from `i` past the commands that run another with the
 * environment they were given. Undefined when the command is not sure to be ynm.
 */
function ynmAt(words: Word[], i: number): number | undefined {
  const text = (n: number) => words[n]?.text ?? "";
  for (;;) {
    const name = text(i);
    if (name.slice(name.lastIndexOf("/") + 1) === "ynm") return i;
    if (name === "exec" || name === "command" || name === "nohup") i += 1;
    else if (name === "nice") i += text(i + 1) === "-n" ? 3 : 1;
    else if (name === "timeout") {
      for (i += 1; text(i).startsWith("-"); ) {
        if (/^(-k|-s|--kill-after|--signal)$/.test(text(i))) i += 2;
        else if (
          /^(--(kill-after|signal)=.+|--(foreground|preserve-status|verbose)|-v)$/.test(text(i))
        )
          i += 1;
        else return undefined;
      }
      if (!/^\d+(\.\d+)?[smhd]?$/.test(text(i))) return undefined;
      i += 1;
    } else return undefined;
  }
}

/**
 * `line` with `env` set on the ynm it runs, replacing any earlier value of the same name; the
 * values must be ones a shell takes as they are. Undefined, for the line to be left alone, when
 * the settings are not sure to reach ynm.
 */
export function withVariables(line: string, env: Record<string, string>): string | undefined {
  const trimmed = line.replace(/^[ \t\n]+|[ \t\n]+$/g, "");
  const command = simpleCommand(trimmed);
  if (!command) return undefined;
  const { words, plain } = command;
  const set = new Map<string, string>();
  let first = 0;
  for (
    let m = ASSIGNMENT.exec(words[0]?.raw ?? "");
    m;
    m = ASSIGNMENT.exec(words[first]?.raw ?? "")
  ) {
    // A quoted value is the user's to edit.
    if (/["']/.test(m[2] as string)) return undefined;
    set.set(m[1] as string, m[2] as string);
    first += 1;
  }
  const ynm = ynmAt(words, first);
  if (ynm === undefined || ynm >= plain) return undefined;
  for (const [name, value] of Object.entries(env)) set.set(name, value);
  const prefix = [...set].map(([name, value]) => `${name}=${value}`).join(" ");
  return `${prefix} ${trimmed.slice((words[first] as Word).at)}`;
}

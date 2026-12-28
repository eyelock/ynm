// Escaping helpers shared by the scripts.

/** Escapes every regular-expression metacharacter, so `s` matches itself literally. */
export const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Makes `s` safe inside one GitHub-flavoured Markdown table cell, and folds newlines.
 * Outside code spans a backslash is an escape character, so it is escaped along with the pipe:
 * otherwise `a\|b` becomes `a\\|b`, which ends the cell at the pipe. Inside a code span a
 * backslash is literal and GFM unescapes only `\|` there, so one backslash goes before each pipe
 * and the backslashes already there stay as they are; doubling them would show them doubled in the
 * rendered command.
 */
export const escapeCellText = (s) =>
  s
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 ? part.replace(/\\*\|/g, "\\$&") : part.replace(/[\\|]/g, "\\$&")))
    .join("")
    .replace(/\n/g, " ");

/** What the first code fence holds, its `json` tag left off; undefined when none closes. */
function fencedBlock(text: string): string | undefined {
  // By position: one expression for the whole block backtracks over a fence that never closes.
  const open = text.indexOf("```");
  if (open < 0) return;
  let start = open + 3;
  if (text.slice(start, start + 4).toLowerCase() === "json") start += 4;
  const close = text.indexOf("```", start);
  return close < 0 ? undefined : text.slice(start, close);
}

/** Extracts the first JSON object or array from model text, tolerating code fences and prose. */
export function extractJson(text: string): unknown {
  const candidate = fencedBlock(text) ?? text;
  const start = candidate.search(/[{[]/);
  if (start < 0) throw new Error("no JSON in output");
  const opener = candidate[start];
  const closer = opener === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  for (let i = start; i < candidate.length; i++) {
    const c = candidate[i];
    if (inString) {
      if (c === "\\") i += 1;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === opener) depth += 1;
    else if (c === closer) {
      depth -= 1;
      if (depth === 0) return JSON.parse(candidate.slice(start, i + 1));
    }
  }
  throw new Error("unterminated JSON in output");
}

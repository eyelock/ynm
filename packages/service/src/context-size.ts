import { CONTEXT_SIZES, type ContextSize } from "@ynm/model";

/** The environment variable a caller sets to choose a size; neutral, so any memory tool can read it. */
export const CONTEXT_SIZE_ENV = "AGENT_MEMORY_SIZE";

/**
 * The size a run chose: the flag, else the environment, else config. A value that is not a size is
 * reported through `warn` and passed over, so a bad setting never breaks a session. Undefined
 * when nothing valid is set: the context query then decides.
 */
export function chooseContextSize(
  sources: { flag?: string; env?: string; config?: string },
  warn: (message: string) => void = (m) => process.stderr.write(`${m}\n`)
): ContextSize | undefined {
  const named: Array<[string, string | undefined]> = [
    ["--memory", sources.flag],
    [CONTEXT_SIZE_ENV, sources.env],
    ["config context.size", sources.config],
  ];
  for (const [from, value] of named) {
    if (!value) continue;
    if (Object.hasOwn(CONTEXT_SIZES, value)) return value as ContextSize;
    warn(`ynm: ${from} "${value}" is not small, medium or large; ignored`);
  }
  return undefined;
}

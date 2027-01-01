import { type ContextSize, normalizeSessionId, parseNamespaceShares } from "@ynm/model";
import { readLastStarts, writeLastStarts } from "../last-start.js";
import { Lifecycle } from "../lifecycle.js";
import type { Ynm } from "../ynm.js";
import {
  type HookInput,
  type HookOutput,
  hookContext,
  memoryUnreadHook,
  SESSION_START_PREFIX,
} from "./intent.js";

export * from "./intent.js";

/** Session start: the context block at the chosen size, prefixed with how to use it. */
export async function sessionStartHook(
  ynm: Ynm,
  input: HookInput,
  namespaces?: string[],
  size?: ContextSize,
  /** ynm's home, where what each namespace's last start saw is kept. */
  home?: string,
  /** Load from every namespace, whatever the setting says (ADR-022). */
  everywhere?: boolean
): Promise<HookOutput> {
  // The flags, else the session's setting: a hook's named list is a list even of one. A bad
  // value is refused here, before anything is read (ADR-021).
  const asked = everywhere ? undefined : ynm.requestedList(namespaces);
  const list = asked?.length ? [asked].flat() : undefined;
  const names =
    list && parseNamespaceShares([ynm.loadList(list) as string[]].flat()).map((n) => n.namespace);
  let markdown: string;
  try {
    if (list && names) {
      const last = home ? readLastStarts(home, names) : {};
      const { block, seen } = await ynm.startContext({ namespace: list, size }, last);
      if (home) writeLastStarts(home, seen);
      markdown = block.markdown;
    } else if (everywhere) {
      const { block } = await ynm.startContext({ everywhere, size });
      markdown = block.included.length || block.leftOut ? block.markdown : "";
    } else {
      const s = await new Lifecycle(ynm).start({
        size,
        sessionId: input.session_id ? normalizeSessionId(input.session_id) : undefined,
      });
      markdown = s.context.included.length || s.context.leftOut ? s.context.markdown : "";
    }
  } catch (err) {
    process.stderr.write(`ynm hook: ${(err as Error).message}\n`);
    return memoryUnreadHook(err, namespaces);
  }
  // An empty store still gets the one line: it is what points the agent at ynm.
  const body = markdown.trim();
  return hookContext(
    "session-start",
    body ? `${SESSION_START_PREFIX}\n\n${body}` : SESSION_START_PREFIX
  );
}

/**
 * Stop: ends the ynm session for the client's session id, which expires its due working memory.
 * Claude Code fires Stop every turn, so this is the expire pass alone (never the model-backed
 * engine), idempotent, and a no-op when nothing is due.
 */
export async function stopHook(ynm: Ynm, input: HookInput): Promise<HookOutput> {
  if (input.session_id) await new Lifecycle(ynm).expireSession(input.session_id);
  return {};
}
export * from "./autosync.js";

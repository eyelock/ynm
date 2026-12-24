import { guidance } from "@ynm/model";
import { TOOL_SPECS, type ToolSpec } from "../tools.js";

/** The skill's name, and the folder that holds it wherever it is installed. */
export const SKILL_NAME = "ynm-agent";
/** Its name up to v0.6.5. Old installs still carry it; ynm never writes it. */
export const OLD_SKILL_NAME = "ynm-memory";
/** Where the skill lives in ynm's repository, for includes (`.agents/skills/ynm-agent`). */
export const SKILLS_PATH = ".agents";
/** Where it lived up to v0.6.5 (`integrations/skills/ynm-memory`). */
export const OLD_SKILLS_PATH = "integrations";

/**
 * The one `ynm-agent` skill, in the Agent Skills format (name and description frontmatter,
 * markdown body), so any harness or client that loads skills can use it: ynh by include, Pi by
 * `ynm client install pi`, Claude Code, Codex, Copilot CLI or OpenCode from a skills directory.
 */
export function ynmSkill(): string {
  return `---
name: ${SKILL_NAME}
description: Persistent memory (ynm) for the working agent. Use whenever the user says something worth keeping, such as "remember", "don't forget", "note that", "from now on", "always", "never" or "call me"; asks what was decided, learned or preferred before; corrects, forgets or shares something they told you; or before work that earlier sessions may know about. Guidance to follow yourself, not a subagent to call. Not for installing, connecting or debugging ynm itself. The memory_* tools come from ynm's MCP server (in Pi, from its extension); every one is also \`ynm <command> --json\`.
---

${guidance("session-start").trim()}

${guidance("when-to-remember").trim()}

${guidance("when-to-promote").trim()}

## CLI parity

Every tool is also a command with the same flags: ${(TOOL_SPECS as readonly ToolSpec[]).map((t) => `\`ynm ${t.command}\``).join(", ")}. Add \`--json\` for machine-readable output.
`;
}

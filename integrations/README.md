# Integrations

What ynm installs into your agents. You don't copy anything from here by hand: `ynm client
install` (or `ynm init`, for the clients a repository already uses) writes the right thing into
each client's config and tells you what it wrote.

| Directory | What it is | How it reaches your agent |
|---|---|---|
| [`ynh/`](ynh/) | A ynh harness: ynm's MCP server, hooks, focuses and the skill (by include) | `ynh install github.com/eyelock/ynm --path integrations/ynh` (installs the harness `ynm-agent`, so its launcher does not shadow the `ynm` CLI) |
| [`pi/`](pi/) | The Pi extension (Pi has no MCP; the extension runs the ynm CLI) | `ynm client install pi` writes it into `~/.pi/agent/` or `.pi/` |

The `ynm-agent` skill tells a working agent when to recall, what to remember and at which level,
and gives the CLI form of every tool. It is plain [Agent Skills](https://agentskills.io) format
and lives in [`.agents/skills/ynm-agent/`](../.agents/skills/ynm-agent/SKILL.md). A ynh harness
includes it (`ynm client install` adds the include) and `ynm client install pi` writes it for Pi.
For Claude Code, Codex, Copilot CLI or OpenCode, copy it into that client's skills directory if
you want it alongside the instruction-file guidance.

Claude Code, Copilot CLI and OpenCode get the MCP server, the guidance block and (for Claude
Code) the hooks written directly into their own config by `ynm client install`.

Everything in this directory is generated from ynm's source by `make gen`, and a test fails when
a checked-in file drifts from what the code would write. Edit the generators in
`packages/service/src/clients/`, not these files.

The skill is generated too: edit `packages/service/src/clients/skill.ts`, not the file. The other
skills in [`.agents/skills/`](../.agents/skills/) are for people using ynm (`ynm-guide`) and
working on it (`ynm-dev` and the rest).

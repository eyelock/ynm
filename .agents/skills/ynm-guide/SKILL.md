---
name: ynm-guide
description: Helps people set up and look after ynm, persistent memory for coding agents. Covers installing it, `ynm init`, connecting Claude Code, Copilot CLI, OpenCode, Pi or a ynh harness, using the `ynm` command line, sharing memory with a team through git, running a hosted memory server, backing up and tidying memory, purging a secret or personal data that got into a memory, and fixing memory that is not saved, not recalled or not synced. Use when someone asks how ynm or agent memory works or why their assistant forgets things. Not for when the user simply tells the assistant to remember something or asks what was decided before, and not for changing ynm's source.
---

# Use ynm

ynm keeps an agent's memory as git notes (or in SQLite or S3) and serves it over MCP and a CLI
with the same commands. Memory has two levels: **personal** (private to the user, the default,
under `~/.ynm`) and **distributed** (shared with everyone who has the store, such as a
repository's clone).

This skill is for people using ynm. It does not ship ynm's source or docs, so answer from what
you can run or open, in that order, and say which one an answer came from.

## Run first

```bash
ynm --version         # is it installed, and which release
ynm status            # which stores are mounted, how full, is the index fresh
ynm doctor            # checks config, mounts, git refspecs, hooks and agent clients
ynm client status     # per agent client: server, guidance, hooks
```

`ynm --help` lists every command and `ynm <command> --help` its flags; `ynm serve --help` lists
those of the MCP server (stdio or `--http`). `--help` changes nothing. Do not guess a flag. Most
commands take `--json`.

`ynm hook <session-start|prompt|stop>` is what an agent client's hooks run: it reads the client's
hook JSON on stdin and prints JSON on stdout. To see what a hook gives the agent, pipe it a sample:

```bash
echo '{"prompt":"remember I use tabs"}' | ynm hook prompt
```

## Common jobs

| They want to | Run | Read |
|---|---|---|
| install ynm | `brew install eyelock/tap/ynm` | [install](https://eyelock.github.io/ynm/how-to/install.md) |
| set up a repository and the agents it uses | `ynm init` | [retrofit a repository](https://eyelock.github.io/ynm/how-to/retrofit-an-existing-repo.md) |
| connect one agent client | `ynm client plan <name>`, then `ynm client install <name>` | [connect an agent](https://eyelock.github.io/ynm/tutorial/07-connect-an-agent.md) |
| check a client or ynh harness is complete | `ynm validate` | the same page |
| save a fact or preference | `ynm remember --type <type> --content "..."` | [memory types](https://eyelock.github.io/ynm/explanation/memory-types.md) |
| find something | `ynm recall --text "..."`, `ynm list` | [recall and context](https://eyelock.github.io/ynm/tutorial/03-recall-and-context.md) |
| see what an agent gets at session start | `ynm context` | the same page |
| correct or remove a memory | `ynm supersede`, `ynm forget`, `ynm purge` | [editing history](https://eyelock.github.io/ynm/tutorial/04-editing-history.md) |
| share memory with a team | `--level distributed`, then `ynm sync --dry-run` and `ynm sync` | [sync](https://eyelock.github.io/ynm/tutorial/06-sync.md), [org store](https://eyelock.github.io/ynm/how-to/share-an-org-store.md) |
| tidy memory | `ynm dream --dry-run`, then `ynm review list` | [dreaming](https://eyelock.github.io/ynm/tutorial/08-dreaming.md) |
| use or run a hosted store | `ynm login <mount>`, `ynm serve --http` | [connect over HTTP](https://eyelock.github.io/ynm/how-to/connect-over-http.md), [operate a hosted store](https://eyelock.github.io/ynm/how-to/operate-a-hosted-store.md) |
| back up or move memory | `ynm export`, `ynm import` | [back up and restore](https://eyelock.github.io/ynm/how-to/back-up-and-restore.md) |

`<name>` is `claude-code`, `copilot-cli`, `opencode`, `pi` or `ynh`. The `memory_*` MCP tools do
the same jobs as the commands.

Before a command that writes outside the repository (`client install --scope user`), shares
memory (`sync`, `promote`) or removes it (`forget`, `purge`), say what it will do and let the
person decide.

## Known traps

- **Memory is personal unless told otherwise.** Teammates see only `--level distributed`, and only
  after a sync. `ynm sync` never pushes personal memory unless given `--mount personal`.
- **`forget` keeps history.** It hides a memory. `purge` removes its records and needs a reason.
  For a secret or personal data that reached a remote, also read the editing history page.
- **Replace, do not repeat.** When a fact changed, `supersede` the old memory.
- **A client found only on the machine** gets no files from `ynm init`, only a suggestion. Use
  `ynm client install <name>`.
- **A ynh harness is not a project.** Add ynm to it with `ynm client install ynh` in the harness
  folder, not with `ynm init`. If the harness does not pass `YNM_HOME` through, ynm silently uses
  `~/.ynm`.
- **Upgrading from v0.6.5 or earlier.** The `ynm-memory` skill and harness are now `ynm-agent`.
  See the upgrade section of the install page.
- **Never print secrets.** API keys live in `~/.ynm/env`. Do not read it out.

## Look further

- Docs: [index](https://eyelock.github.io/ynm/README.md),
  [CLI reference](https://eyelock.github.io/ynm/reference/cli.md),
  [MCP reference](https://eyelock.github.io/ynm/reference/mcp.md),
  [configuration](https://eyelock.github.io/ynm/reference/configuration.md).
- Why it works this way:
  [personal and distributed](https://eyelock.github.io/ynm/explanation/personal-and-distributed.md),
  [why git notes](https://eyelock.github.io/ynm/explanation/why-git-notes.md), and for any other
  decision the [ADR index](https://eyelock.github.io/ynm/adr/README.md).
- The published docs follow the latest release. If they disagree with `--help`, the installed
  CLI is right.

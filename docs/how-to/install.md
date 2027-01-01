# Install ynm

Every release ships ynm five ways. They are the same program: the same commands, the same MCP
server (`ynm serve`), the same stores. Pick one by what the machine already has.

## Quickstart

Two commands: install, then set up a repository.

```bash
brew install eyelock/tap/ynm
cd your-repo && ynm init
```

`ynm init` creates the repository's distributed memory mount and configures the agent clients the
repository already uses; [Set up your agent clients](#set-up-your-agent-clients) says how it
tells them apart and what each one gets. The rest of this page covers the other ways to install.

| Mechanism | What you get | Size | Needs Node? | Needs git? | Best for |
|---|---|---|---|---|---|
| [Homebrew, standalone](#homebrew-standalone-recommended) | `ynm`, a single executable with Node inside | about 40 MB download, 126 MB installed | No | Yes | Most people on macOS or Linux |
| [Homebrew, slim](#homebrew-slim) | `ynm` as one JavaScript file run by Homebrew's `node` | about 1.4 MB download | Yes (Homebrew's, installed for you) | Yes | Machines that already keep Homebrew's `node` |
| [Direct download of a binary](#direct-download-of-a-binary) | The standalone executable from the release page | 40 to 45 MB download | No | Yes | No Homebrew, CI images, servers |
| [Slim tarball with your own Node](#slim-tarball-with-your-own-node) | `ynm.mjs` and a `bin/ynm` launcher | about 1.4 MB download | Yes, 22.13 or later | Yes | You manage Node yourself (nvm, fnm, a base image) |
| [From source](#from-source) | A checkout you can change | the repository plus `node_modules` | Yes, 22.13 or later, and pnpm | Yes | Working on ynm |
| [Docker image](#docker-image) | The hosted service (`ynm serve --http`) in front of a bare repo | about 280 MB (Alpine, Node, git) | No | No (inside the image) | Running a hosted store |
| [AWS Lambda package](#aws-lambda-package) | The hosted service as a Lambda function, `index.mjs` exporting `handler` | about 0.25 MB download | No (the Lambda runtime has it) | No | A hosted store that costs close to nothing while idle |

Every mechanism that keeps memory on the machine needs `git`: memory is stored as git notes. Node 22.13 is the first release with
`node:sqlite` unflagged, which the index uses.

Check any of them the same way:

```bash
ynm --version
```

Expected: `@ynm/cli/<version> <platform> node-v<version>`. For the standalone binary the Node
version is the one built into it.

## Homebrew, standalone (recommended)

```bash
brew install eyelock/tap/ynm
```

The formula picks the binary for your platform (macOS or Linux, arm64 or x86-64) and depends on
`git` only. `brew upgrade ynm` moves to the next release.

## Homebrew, slim

```bash
brew install eyelock/tap/ynm-slim
```

This installs the same program as one bundled JavaScript file and runs it on Homebrew's `node`,
which the formula depends on, whatever `node` comes first on your `PATH`. It is the small
download when Homebrew's `node` is already there. `ynm` and `ynm-slim` both install a `ynm`
executable, so install one of them.

## Direct download of a binary

Release assets are named `ynm_<version>_<os>_<arch>.tar.gz`, with `<os>` `darwin` or `linux` and
`<arch>` `arm64` or `amd64`. Each holds `ynm`, `LICENSE` and `README.md`. `checksums.txt` beside
them lists every asset's SHA-256.

```bash
VERSION=0.1.0
OS=$(uname -s | tr '[:upper:]' '[:lower:]')                       # darwin or linux
ARCH=$(uname -m | sed -e 's/x86_64/amd64/' -e 's/aarch64/arm64/')  # arm64 or amd64
ASSET="ynm_${VERSION}_${OS}_${ARCH}.tar.gz"
BASE="https://github.com/eyelock/ynm/releases/download/v${VERSION}"
curl -fsSLO "$BASE/$ASSET"
curl -fsSLO "$BASE/checksums.txt"
grep " $ASSET\$" checksums.txt | shasum -a 256 -c -   # prints "<asset>: OK"
tar -xzf "$ASSET" ynm
chmod +x ynm
mkdir -p ~/.local/bin && mv ynm ~/.local/bin/
export PATH="$HOME/.local/bin:$PATH"                  # add this line to your shell profile
ynm --version
```

On Linux without `shasum`, use `sha256sum -c -` in its place. The macOS binaries are signed ad
hoc, not notarized: a copy downloaded with a browser carries the quarantine attribute and
Gatekeeper refuses it. `curl` does not set that attribute; for a browser download, run
`xattr -d com.apple.quarantine ynm` once.

## Slim tarball with your own Node

`ynm_<version>_slim.tar.gz` holds `ynm.mjs` (the CLI and the MCP server bundled into one file),
`bin/ynm`, `LICENSE` and `README.md`. The launcher runs `ynm.mjs` on the `node` found on your
`PATH`, or on `YNM_NODE` when set, after checking it is 22.13 or later.

```bash
VERSION=0.1.0
BASE="https://github.com/eyelock/ynm/releases/download/v${VERSION}"
curl -fsSLO "$BASE/ynm_${VERSION}_slim.tar.gz"
curl -fsSLO "$BASE/checksums.txt"
grep " ynm_${VERSION}_slim.tar.gz\$" checksums.txt | shasum -a 256 -c -
mkdir -p ~/.local/share/ynm
tar -xzf "ynm_${VERSION}_slim.tar.gz" -C ~/.local/share/ynm
mkdir -p ~/.local/bin && ln -sf ~/.local/share/ynm/bin/ynm ~/.local/bin/ynm
export PATH="$HOME/.local/bin:$PATH"
ynm --version
```

The launcher follows the symlink to find `ynm.mjs`. With an older Node it stops before running
anything:

```text
ynm needs Node 22.13 or later (found v20.11.1); install it or use the standalone binary
```

## From source

Requires Node 22.13 or later and pnpm.

```bash
git clone https://github.com/eyelock/ynm.git
cd ynm
make deps
make install          # writes ~/.ynm/bin/ynm, a launcher for this checkout
export PATH="$HOME/.ynm/bin:$PATH"
ynm --version
```

To build the release artefacts from the checkout, see [Cut a release](cut-a-release.md#build-the-artefacts-locally).

## Docker image

The image is the hosted service, not a desktop install: the MCP server over HTTP in front of a
bare repo under `/data`, with an optional dream worker on a timer.

```bash
docker run -d --name ynm -p 3000:3000 -v ynm-data:/data \
  -e YNM_MCP_TOKEN=change-me -e YNM_DREAM_EVERY=15m ghcr.io/eyelock/ynm
```

`YNM_MCP_TOKEN` is a static token, a shared secret: everyone who uses it is the same caller,
recorded as `token:static`. A team that wants to know who wrote what signs in through an identity
provider instead.

The image runs as the unprivileged user uid 1001 and contains only the runtime: no sources,
tests or build cache. A bind-mounted `/data` must be writable by that uid
(`sudo chown 1001:1001 /srv/ynm`); a named volume needs nothing.

Tags are `latest` and each version, for `linux/amd64` and `linux/arm64`. Configuration, auth and
backups are in [Operate a hosted store](operate-a-hosted-store.md); connecting clients to it is in
[Connect a client over HTTP](connect-over-http.md).

## AWS Lambda package

Each release attaches `ynm_<version>_lambda.zip`: the hosted service bundled for the Node.js 24
Lambda runtime, one `index.mjs` exporting `handler`. It serves the same MCP endpoint as the
image, with its store in S3 rather than on a disk. Setting up the function, its URL and its
schedules is in [Host ynm on AWS Lambda](host-on-aws-lambda.md).

## Set up your agent clients

`ynm init` in a repository configures the agent clients that repository already uses. It looks
for three signals, and only one of them makes init write files:

- A **project footprint** (the last column) means the repository uses the client. Init writes that
  client's files.
- An **executable on PATH** or a **user-level footprint** only means the client is on this
  machine. Init writes nothing for it and prints one `also` line naming such clients and
  suggesting `ynm client install <name>`. Add one deliberately with that command.

| Client | Executable on PATH | User-level footprint | Project footprint |
|---|---|---|---|
| Claude Code (`claude-code`) | `claude` | `~/.claude/` or `~/.claude.json` | `.mcp.json` or `.claude/` |
| GitHub Copilot CLI (`copilot-cli`) | `copilot` | `~/.copilot/` | none |
| OpenCode (`opencode`) | `opencode` | `~/.config/opencode/` | `opencode.json` or `opencode.jsonc` |
| Pi (`pi`) | `pi` | `~/.pi/agent/` | `.pi/` |
| ynh (`ynh`) | `ynh` | `~/.ynh/`, or `$YNH_HOME` | `.agents/harness/plugin.json` (never acted on by `ynm init`; the older `.ynh-plugin/plugin.json` is still recognised) |

Copilot CLI has no project footprint, so init only ever suggests it. `ynm init --client <name>`
forces a client whatever the signals say.

For each client the project uses, it sets up the following. It edits no file git tracks (a
tracked file is left alone and named on a `left` line) and hides any file it creates in
`.git/info/exclude`, so `git status` is unchanged. `ynm client install <name>` is the manual
form that writes the team-shareable files, such as `.mcp.json` and the guidance block:

| Client | MCP server | Guidance | Hooks |
|---|---|---|---|
| Claude Code | `claude mcp add --scope local` (your own Claude config; a `run:` line if `claude` cannot be run) | none from init: the session-start hook and the server's instructions; `ynm client install` adds the block described below | `SessionStart`, `UserPromptSubmit`, `Stop` in `.claude/settings.local.json` (your personal project settings, not the team's `.claude/settings.json`), each running `ynm hook` |
| Copilot CLI | `~/.copilot/mcp-config.json`: printed as a `run:` line, not written | block in `AGENTS.md` | none (Copilot CLI hooks do not fire in untrusted folders) |
| OpenCode | `opencode.json` | block in `AGENTS.md` | none |
| Pi | `.pi/extensions/ynm.ts` (Pi has no MCP; the extension runs the CLI) | `.pi/skills/ynm-agent/SKILL.md` | none |
| ynh, in a harness: via `ynm client install ynh`, not init | `mcp_servers.ynm` in `.agents/harness/plugin.json` | a skill include (`github.com/eyelock/ynm`, `skills/ynm-agent`) in the manifest; nothing is copied into the harness | `on_session_start`, `before_prompt`, `on_stop` in the manifest, plus `env_passthrough` (see below) |
| ynh, elsewhere | printed as `run: ynh install github.com/eyelock/ynm --path integrations/ynh` | in that harness | in that harness |

The hooks are what make an agent use ynm rather than its own memory: the session-start hook puts
the memory context block in front of the agent, and the prompt hook, when the user asks it to
remember something, tells it to use `memory_remember`. They are subcommands of the `ynm` binary,
so there is no script to install.

With `ynm client install`, Claude Code's guidance block goes into the instruction file Claude Code
actually reads, by its own lookup, and ynm appends to a file that exists rather than creating a sibling:

| The project has | Claude Code reads | ynm puts the block in |
|---|---|---|
| `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in the project directory | those files, not `AGENTS.md` | the one that exists (for example `.claude/CLAUDE.md`), never a new sibling |
| a `CLAUDE.md` that imports `@AGENTS.md` | `CLAUDE.md` and the `AGENTS.md` it pulls in | that `AGENTS.md`, so every client gets it |
| only `AGENTS.md` (or `.claude/AGENTS.md`) | not relied on | that `AGENTS.md`, plus a new `CLAUDE.md` containing just `@AGENTS.md`, so Claude reads it and other clients keep sharing it |
| none of these | nothing | a new `CLAUDE.md` (Copilot CLI and OpenCode get their own `AGENTS.md` when you install them) |

Claude Code reliably reads `CLAUDE.md`, so ynm does not depend on it falling back to `AGENTS.md`.
If a `CLAUDE.md` exists only in a parent directory, Claude reads that and not the project's
`AGENTS.md`, so ynm creates a `CLAUDE.md` in the project directory.
`~/.claude/CLAUDE.md` always loads whatever the project has, so a block already in it counts
as present and ynm adds nothing; `ynm client status` uses the same lookup. Claude Code's hooks go in `.claude/settings.local.json` because
a hook that runs `ynm` would fail for every teammate who lacks it; with `--scope user` they go in
`~/.claude/settings.json`. A hook already in the file being written that runs the same
`ynm hook <event>`, changed or not, is left as it is and no second one is added. A project install
also adds no hook that the team's `.claude/settings.json` or your `~/.claude/settings.json`
already runs. A `--scope user` install does not look at project settings, so in a project with its
own hooks both run.

### Using a ynh harness

If you run your agents through a ynh harness, the repository needs nothing for the agent to have
ynm. The harness declares ynm's server, hooks and memory skill, and ynh assembles them at every
launch, so they follow you into every repository. Add ynm to the harness once, with
`ynm client install` in the harness directory (the name can be left out there; `ynm client
install ynh` is the same; `ynm init` refuses to install into a harness;
a harness is not a project). Without `ynm init` in a repository, the agent's memory goes to your
personal store. Run `ynm init --no-clients` in a repository only to add distributed, team memory: the
flag keeps init from also registering a server and writing hooks that would duplicate what
the harness already provides.

#### The ynm harness installs as `ynm-agent`

To use ynm's own harness instead (`ynh install github.com/eyelock/ynm --path integrations/ynh`),
install it and run it as `ynm-agent`: ynh writes its launcher to `~/.ynh/bin/ynm-agent`, so
it never takes the `ynm` name from the CLI. `ynh uninstall`, `ynh update` and `ynh trust` take the
harness's id, which `ynh ls` shows; for this install it is `github.com/eyelock/ynm/ynm-agent`.

#### Upgrading from v0.6.6 or earlier: the skill is now `ynm-agent`

Up to v0.6.6 the skill was called `ynm-memory` and lived in `integrations/skills/`, and ynm's
harness had the same name. Both are now `ynm-agent`, and the skill is at
`.agents/skills/ynm-agent`. ynh reads ynm's default branch, so for ynh the change applies as soon
as it is merged there, whether or not a new ynm release is out. What to do depends on what you have.

**Your own harness that includes `skills/ynm-memory`.** It keeps running from ynh's cached copy.
The next time ynh fetches (`ynh update`, or a machine with no cache), the update succeeds and then
`ynh run` stops with:

```text
Error: assembling config: pick path not found: skills/ynm-memory (stat .../integrations/skills/ynm-memory: no such file or directory)
```

Upgrade ynm, run `ynm client install ynh` in the harness directory, which replaces the include,
then accept the changed harness with `ynh trust accept <id>`. To stay on the old skill for now, pin
the include with `"ref": "v0.6.6"`.

A ynm of v0.6.6 or earlier still writes the old include when it adds ynm to a harness, so upgrade
ynm before you run `ynm client install ynh`.

**ynm's harness, installed as `ynm-memory`.** `ynh update github.com/eyelock/ynm/ynm-memory` brings
the new manifest and skill, but the id and the launcher stay `ynm-memory`. ynh then refuses to run
it until you review and accept it (`ynh trust accept github.com/eyelock/ynm/ynm-memory`). To get the
new name, reinstall instead:

```sh
ynh uninstall github.com/eyelock/ynm/ynm-memory
ynh install github.com/eyelock/ynm --path integrations/ynh
```

**Pi.** `ynm client install pi` writes `skills/ynm-agent/SKILL.md` and deletes the old
`skills/ynm-memory/SKILL.md`, but only when that file is exactly as a ynm release wrote it. If you
edited it, or it is a symbolic link, ynm leaves it and says so: move your changes, then delete it,
or Pi loads both skills. `ynm init` deletes nothing that git tracks.

**Upgrading from the first releases.** Those installed the harness as `ynm`, and its launcher
`~/.ynh/bin/ynm` shadows the ynm CLI when `~/.ynh/bin` comes first on `PATH`: `ynm status` then
starts a vendor session. Replace it with two commands, taking the id from `ynh ls`:

```sh
ynh uninstall github.com/eyelock/ynm/ynm
ynh install github.com/eyelock/ynm --path integrations/ynh
```

If `ynm` is shadowed, `ynm status` cannot tell you this, but `ynm` is still on your machine: run
the CLI by its full path (`which -a ynm` lists every `ynm` on `PATH`; use the one that is not under
`~/.ynh/bin`), or put the directory with the real `ynm` before `~/.ynh/bin` on
`PATH` for the moment. `ynm client status` and `ynm doctor` report a harness left
under an old name as a warning with the commands to run.

ynh gives an agent's worker only the environment variables a harness lists in its top-level
`env_passthrough`, plus a few process basics. `ynm client install ynh` adds the ynm variables that
choose the store, the person and the configuration (`YNM_HOME`, `YNM_USER`, `YNM_ACTOR`,
`YNM_ANCHOR`, `YNM_REMOTE`, `YNM_PROVIDER`, `YNM_PERSONAL_STORE`, `YNM_INDEX`, `YNM_MOUNTS`), keeping
any entries already there. Without them the server and hooks run with the defaults and use
`~/.ynm`, your real personal store, whatever you configured. API keys are not passed: ynm loads
them from `$YNM_HOME/env`. `ynm client status` and `ynm doctor` report a harness whose list lacks
`YNM_HOME` as not fully configured, and `ynm doctor` also warns when it runs in a ynh worker with
`YNM_HOME` unset. Re-run `ynm client install ynh` to fix either.

To keep what one harness saves and loads apart from another's, set its namespaces when you install:

```sh
ynm client install ynh --save-namespace team/reviewer \
  --load-namespace team/reviewer --load-namespace common=15%
```

This sets `YNM_NAMESPACE` and `YNM_CONTEXT_NAMESPACES` on the ynm server and on each ynm hook line
([session settings](../reference/configuration.md#session-settings)). They are not added to
`env_passthrough`.

A hook line gets them only where they are sure to reach ynm: plain `NAME=value` assignments, then
one command that runs ynm, directly, by path, or through `exec`, `command`, `nohup`, `nice` or
`timeout`. With any other ynm hook line (`cd x && ynm ...`, an `if`, a quoted assignment) the
install writes nothing, exits non-zero and names the file, the event and the line. Make it a plain
ynm line and run the install again, or set the variables by hand on that line and in
`mcp_servers.ynm.env` and install without the two flags.

`ynm client install claude-code` takes the same two flags and writes them to the
`env` of Claude Code's settings; for other clients, set the variables in the environment their
sessions start in.

Under Codex, ynh also gives the ynm MCP server the variables the harness lists, on `ynh run` (one-shot,
interactive and resumed) as well as on an agent's worker, from ynh v0.17.0. Codex starts an MCP server
with only a small default environment, so before that version a ynm server under Codex did not see
`YNM_HOME` and opened `~/.ynm`, even with the variable listed. Upgrade ynh if you run ynm under Codex.

`ynm init --no-clients` skips the step (and so writes nothing to your own Claude Code configuration;
[Set up a project for Claude Code](set-up-a-project-for-claude-code.md) pairs it with `ynm client install claude-code`
for a setup that travels with the repository); `ynm init --client claude-code` configures only the
clients you name, whether the project uses them or not. `ynm client install` is the manual form,
with `--scope user` for a user-wide install and `--no-hooks` to leave the hooks out. The client
name is optional: in a ynh harness directory it means ynh, and anywhere else every client the
project uses (a project footprint; with none, the command exits 2 with `no agent client is
configured in <dir>; name one`). Name a client to install one the project does not use yet. When
everything is already in place it prints `already in place, nothing changed:` followed by a line
for each piece it found (server, guidance, hooks) and where. `ynm validate [dir]`
checks a ynh harness, or the clients a project uses, and prints every check (server, guidance,
hooks, and `ynm` on the PATH) with `ok` or `FAIL`, exiting 1 when something is missing.
`ynm client status` and `ynm doctor` report, per client, whether the server, the guidance and the hooks (and, for ynh, the environment pass-through) are
in place. [Tutorial 7](../tutorial/07-connect-an-agent.md) walks through all of it.

## Next

[Tutorial 1: First memory](../tutorial/01-first-memory.md).

# ynm

**Your named memory.** Persistent memory for coding agents, stored as git notes in the
repositories you already have, served over MCP and a CLI with identical commands. Personal
memory stays on your machine; distributed memory travels with `git push`. Sibling of
[ynh](https://github.com/eyelock/ynh): ynh manages how an agent is guided, ynm what it remembers.

## Quickstart

```bash
brew install eyelock/tap/ynm      # one executable, needs only git
cd your-repo && ynm init          # distributed memory for this repo, and the agent clients it already uses
```

`ynm init` creates the distributed memory mount (personal memory lives in `~/.ynm`) and configures the
agent clients this repository already uses: Claude Code, OpenCode or Pi. Each gets the MCP server,
the memory guidance, and, where the client has them, hooks that load memory when a session starts
and steer "remember this" into ynm rather than the client's own note files. A client found only on
your machine, such as Copilot CLI, gets a one-line suggestion, and a ynh harness gets ynm with
`ynm client install ynh`. `ynm client install <client>` does the same for one client by hand.

Other ways to install (a direct download, the slim build on your own Node, from source, the
Docker image) are in [Install ynm](docs/how-to/install.md).

The agent now has `memory_recall`, `memory_remember` and eleven more tools; every one is also a
CLI command:

```bash
ynm remember --type procedural --level distributed --content "Run pnpm check before pushing"
ynm recall --text "before pushing"
```

`ynm serve` is the MCP server (stdio), `ynm serve --http` the hosted service.

## Use it with your AI assistant

The `ynm-guide` skill helps your assistant answer questions about ynm and do the common jobs with
you. Install it as a plugin:

```bash
claude plugin marketplace add eyelock/ynm && claude plugin install ynm-guide@ynm     # Claude Code
copilot plugin marketplace add eyelock/ynm && copilot plugin install ynm-guide@ynm   # Copilot CLI
codex plugin marketplace add eyelock/ynm && codex plugin add ynm-guide@ynm           # Codex
```

Or include it in a [ynh](https://github.com/eyelock/ynh) harness:

```bash
ynh include add <harness> github.com/eyelock/ynm --path .agents --pick skills/ynm-guide
```

The same marketplace has `ynm-dev`, for working on ynm itself. Neither plugin connects ynm's
memory to your agent: `ynm client install` does that.

## Documentation

[eyelock.github.io/ynm](https://eyelock.github.io/ynm) (source in [`docs/`](docs/README.md)):

- [Tutorials](docs/tutorial/README.md): ordered lessons that double as the acceptance tests.
- [How-to guides](docs/how-to/README.md): hosted stores, keys, releases.
- [Explanation](docs/explanation/README.md): the six memory types, and why ynm works as it does.
- [Reference](docs/reference/README.md): commands, tools, configuration.

Contributing, building and running the evals: [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT

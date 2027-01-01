# ADR-021: Session settings for where memory is saved and loaded

Status: accepted (2027-01-01)
Satisfies: NFR-4

## Context

The personal store is one store for each computer user and opens in every project. Nothing tied a
session to its own namespace: a note saved with no namespace went to `user/<id>` or `common`, and a
load with no namespace named could take notes that belong to other work. The session-start hook
took a list of namespaces as flags, but `ynm context`, `memory_context`, recall and every save did
not see them (ynm #335).

## Decision

1. **Two environment variables.** `YNM_NAMESPACE` is where a note with no namespace is saved, by
   the tools and the command line. `YNM_CONTEXT_NAMESPACES` is the list a load reads when none is
   named: the session-start hook, `ynm context`, `memory_context`, `memory_recall`, `ynm recall`
   and the context block of a session start. Each entry may carry a share, as a `--namespace` flag
   does; recall ignores the share.
2. **Named wins.** A flag or a namespace named in a call is used instead of the setting. With
   neither variable set, ynm behaves as before.
3. **`@me`** means `user/<user id>`, in a setting or where a namespace is named for a save or a
   load. An environment set in a settings file cannot run a command to learn the id.
4. **The environment and the user's own env files.** `$YNM_HOME/env` and an untracked `.env` may
   set both variables; the process's own environment wins over them. A `.env` that git tracks is
   not loaded (ADR-009), and no config key sets them, so no `config.json` can.
5. **A bad value refuses.** Saving or loading somewhere else is what the setting is there to stop,
   so a value that is not a namespace is an error, and the hook then answers `{}`.
6. **One place chooses the load list**, `loadList` on the service. Consolidation passes search the
   whole store and say so.
7. **The process's own.** They never apply to a hosted store's signed-in or shared callers. A
   local ynm writing to a hosted mount sends the chosen namespace with the write.
8. **Passing them on.** Where the client offers it, the session-start hook hands the settings to
   later shell commands: Claude Code's `CLAUDE_ENV_FILE`. Each goes on its own, a bad value as
   written, so a later save or load refuses it. The remember nudge names the save namespace.
9. **Writing them.** `ynm client install` writes them when asked: Claude Code's settings `env`,
   and for a ynh harness the ynm server's `env` and each ynm hook line. Other clients are refused,
   not silently skipped, and so is a ynh harness with a ynm hook line the settings are not sure to
   reach: nothing is written.
10. **Not inherited through ynh.** Neither variable is on the `env_passthrough` list ynm writes, so
    a child session does not take its parent's; each harness sets its own.

## Alternatives

- **Config keys.** A project's config is shared with everyone who clones it, and one person's
  namespaces are not a project's to choose.
- **Flags on every command.** The hook had them; an agent's own `ynm remember` and the MCP tools do
  not carry a harness's flags.

## Consequences

- A session with settings loads only what it names, so a shared namespace it should see must be in
  the list.
- What loads with no setting and no name is unchanged here (ynm #336).
- A dream pass that promotes a working memory still files it under the well-known namespace, not
  under the setting, because it may run over other sessions' memories.

## Open questions

- Settings for Copilot CLI, OpenCode and Pi installs.

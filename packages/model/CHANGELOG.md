# @ynm/model

## 0.4.0

### Minor Changes

- [#341](https://github.com/eyelock/ynm/pull/341) [`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54) Thanks [@eyelock](https://github.com/eyelock)! - `ynm move <from> <to>` renames a namespace, and everything under it, in the personal and project
  stores, keeping ids, history, pins and links; a brief
  and the owner's corrections to it go with their namespace. It is a dry run without `--yes`, refuses a name that
  already has notes unless given `--merge`, and is safe to run twice.

- [#344](https://github.com/eyelock/ynm/pull/344) [`bb0bb98`](https://github.com/eyelock/ynm/commit/bb0bb986f116b1557815f36c405f561104bf8c3d) Thanks [@eyelock](https://github.com/eyelock)! - **A change of default.** With no namespace named and no `YNM_CONTEXT_NAMESPACES`, the
  session-start block and recall now read only your own namespace (`user/<you>`) from the personal
  store, with everything in the project's store and other shared mounts except other people's
  `user/` namespaces. On a hosted store the server applies this for the signed-in person, so it needs
  a server of this version; an older one still loads whole.
  
  - **What was wrong:** the personal store opens in every project, so notes from one project loaded
    in another. One person's `user/` notes in a shared store also loaded for everyone
    using it.
  - **Who it affects:** anyone who files personal notes under other namespaces, or reads another
    person's `user/` notes in a shared store, and relies on them loading unasked.
  - **What to do:** name those namespaces (`--namespace`, or `YNM_CONTEXT_NAMESPACES`), or ask for
    all of them with `--everywhere` (`everywhere: true` on `memory_context` and `memory_recall`).
  
  Also fixed: `@me` against a hosted store now loads what was saved with it.

## 0.3.3

### Patch Changes

- `ynm brief list|remove|rewrite` and the `memory_brief` tool show a namespace's brief with each item's sources and correct it, with a reason. A later dream does not write a corrected item back unless a newer memory supports it, and each version of a brief a dream writes records how many items it added, dropped and found corrected (ynm [#246](https://github.com/eyelock/ynm/issues/246)).

- A context block with named namespaces prints each namespace's brief: pinned memories, the shared namespaces' briefs (all but the first named), each `context.tags` tag's newest, the first namespace's own brief, then end-dated memories written since a brief. A namespace with a brief item standing lists no other memories by rank. `ynm hook session-start` says how many brief items are new or removed since that namespace's last start on this machine, and a `context.tags` limit may be `since-start` (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

- The context block has three sizes in characters: `small` (3,000), `medium` (6,000) and `large` (10,000), chosen by `--memory`, else `AGENT_MEMORY_SIZE`, else `context.size` in config, else `large` when namespaces are named. An unknown value is reported on stderr and passed over. `memory_context` takes `size` too. A block with a size or named namespaces lists pinned memories first, then the newest memories with each tag in `context.tags`, then the rest; prints each item in full (all the lines of a memory, or the summary its writer gave; a hosted store's section is still one line per memory); and ends by saying how many memories were left out and how to find them. With none of these, the block is as before, at 1,500 tokens, and `--budget-tokens` still works (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

## 0.3.2

### Patch Changes

- 12eec8c: `ynm context` and `ynm hook session-start` take `--namespace` more than once, each as `<namespace>` or `<namespace>=<percent>%` of the budget, and then load only those namespaces; `memory_context` takes the same list. A memory whose `validTo` has passed is no longer in the context block, with or without the flag. A line that does not fit the budget no longer ends the block: later ones that fit are still packed (ynm #245).
- c3770de: A hosted judge (TypeSafe) no longer sees personal memory: a personal memory is not judged on write (so it loses the judge's secret check and importance score), recall is not reranked when a personal memory is among the candidates, and `ynm dream` judges anything with a personal side with the judge built on the writer, else the heuristic (both only flag for review). The new setting `dream.hostedJudgePersonal`, off by default and ignored in a repository's committed config, turns the old behaviour back on. `ynm dream --json` reports the judge for each level in `full.judges`, and each personal memory is judged once more by its new judge (ynm #244).
- 8fc6cf6: Tighter limits on what leaves your machine and on what an input may cost.
  
  - The check for similar memories after a write now searches only the mount and level written to, so a new personal memory is not sent to a hosted store.
  - A repository's committed files can no longer choose the dream writer, its address or key: `dream.writer`, `dream.openai.baseUrl`, `dream.openai.apiKeyEnv`, `dream.claude.useApiKey` and `dream.hostedJudgePersonal` are ignored in `.ynm/config.json` and in a `config.local.json` that git tracks, whose other `dream` settings are now merged over yours instead of replacing them. A `.env` that git tracks is no longer loaded.
  - A namespace filter is limited to 512 characters and a list of namespaces to 100, and long inputs that were slow to trim or scan are now handled in linear time.
  - A repository's committed files can no longer set `mounts` or `personalStore`, so a mount your team shared through a committed `.ynm/config.json` must move to your own config. `dream.judge` and `dream.typesafe.apiKeyEnv` are ignored there too, and committed `redaction` patterns are added to yours and cannot remove any.
  - Editing a memory in a hosted store (supersede, annotate, forget, pin, clearing a review flag) now needs its mount: `--mount` on the command, `mount` on the MCP tool. `ynm pin` gains `--mount`, and `ynm review clear` now passes it on.

## 0.3.1

### Patch Changes

- [#80](https://github.com/eyelock/ynm/pull/80) [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda) Thanks [@eyelock](https://github.com/eyelock)! - `ynm dream --dry-run` no longer calls a model; add `--judge` to see the model's verdicts.

- [#80](https://github.com/eyelock/ynm/pull/80) [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d) Thanks [@eyelock](https://github.com/eyelock)! - A namespace filter with a trailing slash now matches, so `--namespace factory/` finds the same
  memories as `--namespace factory`. This applies to list, recall, context, export, session and
  dream, over the CLI, MCP and HTTP.

## 0.3.0

### Minor Changes

- Occurrences, structured recall and clearer identities. A memory tagged `occurrence` records one
  event where repetition is the signal: dream never merges or supersedes it, still reflects on it,
  and keeps it out of the session-start context; after `dream.occurrenceRetention` (default 90
  days, `null` to keep them) dream retires old occurrences, except those the newest reflection on
  their subject was written from (a reflection now links only the episodes it was written from).
  Recall hits carry a memory's `data`, `dataSchema` and `source`. On a hosted store, a write made
  with a static token is recorded as `token:static` and one from an identity-provider token with no
  subject as `client:<id>`, never as the server's own user. The hosted function logs one line per
  request (method, path, status, duration, MCP method and tool, auth kind), answers before API
  Gateway's 30 seconds run out even after a slow cold start, and its alarms page on a sustained
  error rate rather than a single burst. The release binaries for macOS build on macos-26.

## 0.2.0

### Minor Changes

- Hosted and team memory. A hosted ynm runs as an HTTP server or an AWS Lambda over an s3 record
  log, with sign-in through an identity provider (Auth0 on AWS, a local Keycloak to develop
  against). Hosted stores know who wrote what: person ids, nicknames, linked logins and a
  metadata-only audit log. Memory is personal by default, and a hosted store keeps a new memory
  only when sharing is chosen. A local ynm can mount a hosted ynm over MCP, so one ynm holds
  personal memory and the team's store; status and recall say why a store was left out. Hosted
  guidance lets URL-only clients remember intents. Agent integrations live under `integrations/`
  with one client-neutral `ynm-memory` skill. Distributed memory lives at
  `refs/notes/ynm/distributed`. Fixes: dream judges only what changed since the last run and calls
  no model when nothing has; `ynm import` reads piped stdin; `init` says what to commit and `sync`
  sets up fetching for a remote added later; the spend guard charges the estimate when a provider
  omits input tokens; the wiki orphan-branch target keeps deeply nested pages; an empty context
  says "no memory yet" instead of a bare heading.

## 0.1.1

### Patch Changes

- Standalone single-executable binaries and a slim bundle replace the Node-dependent tarball;
  two Homebrew formulae (`ynm`, `ynm-slim`); `make` is the developer front door; fixes from the
  documentation pass: `git push` exits 0 after the hook syncs, wiki ingest re-derives summaries,
  working memory defaults its TTL, sync without a remote reports it, input validation exits 2,
  descriptions and defaults everywhere; `ynm client status` detects ynh.

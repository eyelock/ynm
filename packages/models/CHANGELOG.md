# @ynm/models

## 0.4.7

### Patch Changes

- Updated dependencies [[`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54), [`bb0bb98`](https://github.com/eyelock/ynm/commit/bb0bb986f116b1557815f36c405f561104bf8c3d)]:
  - @ynm/model@0.4.0

## 0.4.6

### Patch Changes

- Updated dependencies [[`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41), [`cfbbe57`](https://github.com/eyelock/ynm/commit/cfbbe577d9dc937e244db8832e20b9448b18e1e7), [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c), [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc)]:
  - @ynm/telemetry@0.4.4

## 0.4.5

### Patch Changes

- `ynm brief list|remove|rewrite` and the `memory_brief` tool show a namespace's brief with each item's sources and correct it, with a reason. A later dream does not write a corrected item back unless a newer memory supports it, and each version of a brief a dream writes records how many items it added, dropped and found corrected (ynm [#246](https://github.com/eyelock/ynm/issues/246)).
- Updated dependencies [`eed2b9c`, `1afb5c6`, `325518d`]:
  - @ynm/model@0.3.3

## 0.4.4

### Patch Changes

- c3770de: A hosted judge (TypeSafe) no longer sees personal memory: a personal memory is not judged on write (so it loses the judge's secret check and importance score), recall is not reranked when a personal memory is among the candidates, and `ynm dream` judges anything with a personal side with the judge built on the writer, else the heuristic (both only flag for review). The new setting `dream.hostedJudgePersonal`, off by default and ignored in a repository's committed config, turns the old behaviour back on. `ynm dream --json` reports the judge for each level in `full.judges`, and each personal memory is judged once more by its new judge (ynm #244).
- 8fc6cf6: Tighter limits on what leaves your machine and on what an input may cost.
  
  - The check for similar memories after a write now searches only the mount and level written to, so a new personal memory is not sent to a hosted store.
  - A repository's committed files can no longer choose the dream writer, its address or key: `dream.writer`, `dream.openai.baseUrl`, `dream.openai.apiKeyEnv`, `dream.claude.useApiKey` and `dream.hostedJudgePersonal` are ignored in `.ynm/config.json` and in a `config.local.json` that git tracks, whose other `dream` settings are now merged over yours instead of replacing them. A `.env` that git tracks is no longer loaded.
  - A namespace filter is limited to 512 characters and a list of namespaces to 100, and long inputs that were slow to trim or scan are now handled in linear time.
  - A repository's committed files can no longer set `mounts` or `personalStore`, so a mount your team shared through a committed `.ynm/config.json` must move to your own config. `dream.judge` and `dream.typesafe.apiKeyEnv` are ignored there too, and committed `redaction` patterns are added to yours and cannot remove any.
  - Editing a memory in a hosted store (supersede, annotate, forget, pin, clearing a review flag) now needs its mount: `--mount` on the command, `mount` on the MCP tool. `ynm pin` gains `--mount`, and `ynm review clear` now passes it on.
- Updated dependencies [12eec8c]
- Updated dependencies [c3770de]
- Updated dependencies [8fc6cf6]
  - @ynm/model@0.3.2
  - @ynm/telemetry@0.4.3

## 0.4.3

### Patch Changes

- [#153](https://github.com/eyelock/ynm/pull/153) [`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326) Thanks [@eyelock](https://github.com/eyelock)! - Every ynm span has a fixed name equal to its `started` event's unit, as ynr conformance rule 5 needs (ynm [#151](https://github.com/eyelock/ynm/issues/151)): `ynm.request`, `ynm.tool`, `ynm.remote`, `ynm.model`, `ynm.dream` and `ynm.dream.pass`, joining `ynm.command` and `ynm.store`. The variable part (HTTP method and route, tool, model provider, dream pass) is in the attributes it already had. Dashboards and queries that match the old names (`POST /mcp`, `tools/call memory_recall`, `model claude-cli`, `dream`, `dream dedupe`) must match the new names and filter on those attributes.
- Updated dependencies [[`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326), [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e)]:
  - @ynm/telemetry@0.4.2

## 0.4.2

### Patch Changes

- Updated dependencies [[`7be4f27`](https://github.com/eyelock/ynm/commit/7be4f275cdb6d0c2189f1b7cdcdb54415899886e)]:
  - @ynm/telemetry@0.4.1

## 0.4.1

### Patch Changes

- [#80](https://github.com/eyelock/ynm/pull/80) [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda) Thanks [@eyelock](https://github.com/eyelock)! - - For Claude Code, a project with no instruction file now gets `CLAUDE.md`, not `AGENTS.md`, and a project with only an `AGENTS.md` keeps the block there and gets a `CLAUDE.md` that imports it.
  - `ynm init` always excludes personal files (`.claude/settings.local.json`, `CLAUDE.local.md`) in `.git/info/exclude`, even when a global ignore file already covers them.
  - The dream report's `fallback` now means a no-model path was used; an uncalibrated judge is reported separately as `uncalibrated`, and a reflection the Writer wrote is no longer a fallback.
  - The `claude` Writer and the `claude --version` probe run in a dedicated temp directory with `--no-session-persistence`, so the project's CLAUDE.md, hooks and session history are not touched.
- Updated dependencies [[`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d)]:
  - @ynm/model@0.3.1

## 0.4.0

### Minor Changes

- [#66](https://github.com/eyelock/ynm/pull/66) [`e00db04`](https://github.com/eyelock/ynm/commit/e00db04fff915b30899f688517820b5376e04397) Thanks [@eyelock](https://github.com/eyelock)! - Telemetry passes the trace on and names people by login name. With telemetry on, every process
  ynm starts (git, the Claude CLI, the agent CLIs `ynm client install` runs) gets `TRACEPARENT` and
  `TRACESTATE` for the span it runs in, and every request to a hosted ynm through a remote mount
  carries the W3C `traceparent` and `tracestate` headers, so the work ynm calls joins its trace. No
  request to a third party, such as an identity provider or a model API, carries trace context. A
  tool call to a hosted ynm and a call to a model are now client spans of their own
  (`tools/call …`, `model …`), with `started` events and duration metrics. With telemetry off
  nothing changes. The `otel` audit sink's `user.name` is now the
  person's login name, the token's `preferred_username`, falling back to its subject, qualified by
  the identity provider's host; a value with an `@` is never used. Who a person is in ynm, and what
  the other audit sinks record, is unchanged.

### Patch Changes

- Updated dependencies [[`1c2a577`](https://github.com/eyelock/ynm/commit/1c2a577f7a2438f64d8fe388edad96d2696a0495), [`e00db04`](https://github.com/eyelock/ynm/commit/e00db04fff915b30899f688517820b5376e04397), [`9b38d8f`](https://github.com/eyelock/ynm/commit/9b38d8fd6fe478821446029506eb25323bee8aba), [`1cd6046`](https://github.com/eyelock/ynm/commit/1cd604621735f4a8c7e28a6a79e5258a5bcb932a)]:
  - @ynm/telemetry@0.4.0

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

### Patch Changes

- Updated dependencies []:
  - @ynm/model@0.3.0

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

### Patch Changes

- Updated dependencies []:
  - @ynm/model@0.2.0

## 0.1.1

### Patch Changes

- Standalone single-executable binaries and a slim bundle replace the Node-dependent tarball;
  two Homebrew formulae (`ynm`, `ynm-slim`); `make` is the developer front door; fixes from the
  documentation pass: `git push` exits 0 after the hook syncs, wiki ingest re-derives summaries,
  working memory defaults its TTL, sync without a remote reports it, input validation exits 2,
  descriptions and defaults everywhere; `ynm client status` detects ynh.
- Updated dependencies []:
  - @ynm/model@0.1.1

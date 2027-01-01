# @ynm/store

## 0.5.0

### Minor Changes

- [#341](https://github.com/eyelock/ynm/pull/341) [`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54) Thanks [@eyelock](https://github.com/eyelock)! - `ynm move <from> <to>` renames a namespace, and everything under it, in the personal and project
  stores, keeping ids, history, pins and links; a brief
  and the owner's corrections to it go with their namespace. It is a dry run without `--yes`, refuses a name that
  already has notes unless given `--merge`, and is safe to run twice.

### Patch Changes

- Updated dependencies [[`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54), [`bb0bb98`](https://github.com/eyelock/ynm/commit/bb0bb986f116b1557815f36c405f561104bf8c3d)]:
  - @ynm/model@0.4.0

## 0.4.10

### Patch Changes

- [#281](https://github.com/eyelock/ynm/pull/281) [`cce94eb`](https://github.com/eyelock/ynm/commit/cce94ebec1d04cdb87856b69240a5715989f8780) Thanks [@eyelock](https://github.com/eyelock)! - `sync` records what it pushed with one `git update-ref` process in all, not one for each shard, and leaves refs that have not changed alone.
- Updated dependencies [[`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41), [`cfbbe57`](https://github.com/eyelock/ynm/commit/cfbbe577d9dc937e244db8832e20b9448b18e1e7), [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c), [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc)]:
  - @ynm/telemetry@0.4.4

## 0.4.9

### Patch Changes

- Updated dependencies [`eed2b9c`, `1afb5c6`, `325518d`]:
  - @ynm/model@0.3.3

## 0.4.8

### Patch Changes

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

## 0.4.7

### Patch Changes

- A `ynm sync` with nothing to push no longer runs `git push`, so it no longer runs the repository's pre-push hooks either: a sync that moved nothing took about a minute behind a slow hook, which timed out every seat's wake and end sync. The skip applies only when this sync's fetch succeeded and the fetch (now pruning) shows the remote holds every local ref; an unreachable remote still fails, and a ref the remote lost, or a new empty remote, is pushed again (ynm [#233](https://github.com/eyelock/ynm/issues/233)).

## 0.4.6

### Patch Changes

- [#178](https://github.com/eyelock/ynm/pull/178) [`fa247bd`](https://github.com/eyelock/ynm/commit/fa247bdb36d271ce3993099df8506ff1465627a6) Thanks [@eyelock](https://github.com/eyelock)! - A purge now survives a sync. The purge marker is authoritative when records are folded: every record of a purged memory is dropped, so lines a sync brings back from a clone that wrote to the same shard are never returned by recall, list, context, the wiki or export. After a sync, `ynm` also removes such lines, keeps the marker and syncs again so the removal reaches the remote (ynm [#175](https://github.com/eyelock/ynm/issues/175)).

- [#176](https://github.com/eyelock/ynm/pull/176) [`4ac78c7`](https://github.com/eyelock/ynm/commit/4ac78c7acb0c78b6521108894a31fe847ef19271) Thanks [@eyelock](https://github.com/eyelock)! - The store lock is no longer broken because it is old: a holder on this host is judged by whether its process is alive, and age counts only for a holder on another host. The lock carries a token and a holder unlinks only its own, and `sync` takes the lock only for its local ref updates, not across `git fetch` and `git push` (ynm [#166](https://github.com/eyelock/ynm/issues/166)).

## 0.4.5

### Patch Changes

- Updated dependencies [[`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326), [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e)]:
  - @ynm/telemetry@0.4.2

## 0.4.4

### Patch Changes

- [#113](https://github.com/eyelock/ynm/pull/113) [`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e) Thanks [@eyelock](https://github.com/eyelock)! - Git calls work when `safe.bareRepository=explicit` is set (ynm [#112](https://github.com/eyelock/ynm/issues/112)).

## 0.4.3

### Patch Changes

- [#106](https://github.com/eyelock/ynm/pull/106) [`345e5f4`](https://github.com/eyelock/ynm/commit/345e5f4feac1a58a3dc48a205c53f8e065fac8f4) Thanks [@eyelock](https://github.com/eyelock)! - A new `sync.auto` setting (off by default) syncs distributed memory in the background from the agent's Stop hook. When it is on and a distributed mount has writes the remote has not seen, the hook starts `ynm sync --quiet` detached: a full fetch, merge and push, never the personal store, and the turn does not wait for it. It runs at most once per `sync.intervalMinutes` per repository (default and minimum 5, because the Stop hook opens the store once per 5 minutes per session; at most 1440), and a write made inside the interval goes out at the first Stop after it. Errors never reach the session.
  
  A successful `ynm sync` now records what the remote holds in the remote-tracking refs for the notes and documents it pushed, so unpushed writes can be detected locally with no network.

## 0.4.2

### Patch Changes

- [#93](https://github.com/eyelock/ynm/pull/93) [`71c7d7d`](https://github.com/eyelock/ynm/commit/71c7d7de2f68b121c403c708180a203ab4147dfa) Thanks [@eyelock](https://github.com/eyelock)! - A git-notes store now reads a shard holding non-ASCII text (an em dash, curly quotes, an accent) correctly. The reader measured each shard in characters where git counts bytes, so it ran past the shard's end into the next one: `ynm doctor` reported a store that was fine as corrupt (`invalid JSON: Unexpected token 'r', "refs/no"`), and in some layouts the shards read after it could be misread. Nothing was written wrongly; stores need no repair.

- [#103](https://github.com/eyelock/ynm/pull/103) [`688845c`](https://github.com/eyelock/ynm/commit/688845cd1766ecde130b45f3ffe2c7e050c9317d) Thanks [@eyelock](https://github.com/eyelock)! - `ynm sync` counts only what it moved. `fetched` is the number of refs the fetch brought something new for, and `pushed` lists the refs the push changed on the remote, so a sync with nothing to move reports `fetched 0, merged 0, pushed 0`. Before, it reported every ref the remote had as fetched and every local ref as pushed, so a run couldn't show whether anything changed.
  
  A command whose output is cut short, such as `ynm sync --json | head`, now exits 0 quietly. Before, it exited 13 with Node's "unsettled top-level await" warning on stderr.
- Updated dependencies [[`7be4f27`](https://github.com/eyelock/ynm/commit/7be4f275cdb6d0c2189f1b7cdcdb54415899886e)]:
  - @ynm/telemetry@0.4.1

## 0.4.1

### Patch Changes

- [#80](https://github.com/eyelock/ynm/pull/80) [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d) Thanks [@eyelock](https://github.com/eyelock)! - A namespace filter with a trailing slash now matches, so `--namespace factory/` finds the same
  memories as `--namespace factory`. This applies to list, recall, context, export, session and
  dream, over the CLI, MCP and HTTP.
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

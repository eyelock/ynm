# @ynm/index

## 0.3.13

### Patch Changes

- [#352](https://github.com/eyelock/ynm/pull/352) [`ae8d6bb`](https://github.com/eyelock/ynm/commit/ae8d6bbd399a72e5b355ef02e694c3fc87278e21) Thanks [@eyelock](https://github.com/eyelock)! - Seats or sessions that start together no longer begin with no memory while the index is being
  built or updated. An opening of the index waits up to 5 seconds for another process; a read that
  still cannot update or open it reads the store. If the store cannot be opened or read, the
  session-start block says so in one line.

## 0.3.12

### Patch Changes

- Updated dependencies [[`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54), [`bb0bb98`](https://github.com/eyelock/ynm/commit/bb0bb986f116b1557815f36c405f561104bf8c3d)]:
  - @ynm/store@0.5.0
  - @ynm/model@0.4.0

## 0.3.11

### Patch Changes

- [#312](https://github.com/eyelock/ynm/pull/312) [`47a7cdd`](https://github.com/eyelock/ynm/commit/47a7cdd83ca2ba986b44d2b7daff7a195ce88df6) Thanks [@eyelock](https://github.com/eyelock)! - A namespace filter is case-sensitive in the SQLite index too: `ORG/X` no longer returns the children of `org/x`, which matches the memory index and the record log (ynm [#299](https://github.com/eyelock/ynm/issues/299)).
- Updated dependencies [[`cce94eb`](https://github.com/eyelock/ynm/commit/cce94ebec1d04cdb87856b69240a5715989f8780)]:
  - @ynm/store@0.4.10

## 0.3.10

### Patch Changes

- A context block with named namespaces prints each namespace's brief: pinned memories, the shared namespaces' briefs (all but the first named), each `context.tags` tag's newest, the first namespace's own brief, then end-dated memories written since a brief. A namespace with a brief item standing lists no other memories by rank. `ynm hook session-start` says how many brief items are new or removed since that namespace's last start on this machine, and a `context.tags` limit may be `since-start` (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

- `ynm context --json` and `memory_context` add `reasons`: each memory in the block with why it is there (`pinned`, `brief`, `tag`, `newest` or `rank`). With named namespaces they now compare with what the last session start saw, as `ynm hook session-start` does, and record nothing, so both give the same block (ynm [#263](https://github.com/eyelock/ynm/issues/263)).

- The context block has three sizes in characters: `small` (3,000), `medium` (6,000) and `large` (10,000), chosen by `--memory`, else `AGENT_MEMORY_SIZE`, else `context.size` in config, else `large` when namespaces are named. An unknown value is reported on stderr and passed over. `memory_context` takes `size` too. A block with a size or named namespaces lists pinned memories first, then the newest memories with each tag in `context.tags`, then the rest; prints each item in full (all the lines of a memory, or the summary its writer gave; a hosted store's section is still one line per memory); and ends by saying how many memories were left out and how to find them. With none of these, the block is as before, at 1,500 tokens, and `--budget-tokens` still works (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

- With the default SQLite index, filtering by a namespace whose name holds an underscore now finds the memories in the namespaces below it, not only in the namespace itself (ynm [#261](https://github.com/eyelock/ynm/issues/261)).
- Updated dependencies [`eed2b9c`, `1afb5c6`, `325518d`]:
  - @ynm/model@0.3.3
  - @ynm/store@0.4.9

## 0.3.9

### Patch Changes

- 12eec8c: `ynm context` and `ynm hook session-start` take `--namespace` more than once, each as `<namespace>` or `<namespace>=<percent>%` of the budget, and then load only those namespaces; `memory_context` takes the same list. A memory whose `validTo` has passed is no longer in the context block, with or without the flag. A line that does not fit the budget no longer ends the block: later ones that fit are still packed (ynm #245).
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
  - @ynm/store@0.4.8

## 0.3.8

### Patch Changes

- Updated dependencies [`016764a`]:
  - @ynm/store@0.4.7

## 0.3.7

### Patch Changes

- Updated dependencies [[`fa247bd`](https://github.com/eyelock/ynm/commit/fa247bdb36d271ce3993099df8506ff1465627a6), [`4ac78c7`](https://github.com/eyelock/ynm/commit/4ac78c7acb0c78b6521108894a31fe847ef19271)]:
  - @ynm/store@0.4.6

## 0.3.6

### Patch Changes

- Updated dependencies []:
  - @ynm/store@0.4.5

## 0.3.5

### Patch Changes

- Updated dependencies [[`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e)]:
  - @ynm/store@0.4.4

## 0.3.4

### Patch Changes

- Updated dependencies [[`345e5f4`](https://github.com/eyelock/ynm/commit/345e5f4feac1a58a3dc48a205c53f8e065fac8f4)]:
  - @ynm/store@0.4.3

## 0.3.3

### Patch Changes

- Updated dependencies [[`71c7d7d`](https://github.com/eyelock/ynm/commit/71c7d7de2f68b121c403c708180a203ab4147dfa), [`688845c`](https://github.com/eyelock/ynm/commit/688845cd1766ecde130b45f3ffe2c7e050c9317d)]:
  - @ynm/store@0.4.2

## 0.3.2

### Patch Changes

- [#80](https://github.com/eyelock/ynm/pull/80) [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d) Thanks [@eyelock](https://github.com/eyelock)! - A namespace filter with a trailing slash now matches, so `--namespace factory/` finds the same
  memories as `--namespace factory`. This applies to list, recall, context, export, session and
  dream, over the CLI, MCP and HTTP.
- Updated dependencies [[`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d)]:
  - @ynm/model@0.3.1
  - @ynm/store@0.4.1

## 0.3.1

### Patch Changes

- Updated dependencies [[`e00db04`](https://github.com/eyelock/ynm/commit/e00db04fff915b30899f688517820b5376e04397)]:
  - @ynm/store@0.4.0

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
  - @ynm/store@0.3.0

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
  - @ynm/store@0.2.0

## 0.1.1

### Patch Changes

- Standalone single-executable binaries and a slim bundle replace the Node-dependent tarball;
  two Homebrew formulae (`ynm`, `ynm-slim`); `make` is the developer front door; fixes from the
  documentation pass: `git push` exits 0 after the hook syncs, wiki ingest re-derives summaries,
  working memory defaults its TTL, sync without a remote reports it, input validation exits 2,
  descriptions and defaults everywhere; `ynm client status` detects ynh.
- Updated dependencies []:
  - @ynm/store@0.1.1
  - @ynm/model@0.1.1

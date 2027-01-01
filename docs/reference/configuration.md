# Configuration reference

Every configuration key, where it is read from, and every environment variable ynm reads. The
key tables are generated from the configuration schemas; the prose around
them is not.

## Files and precedence

ynm reads up to three JSON files and then the environment. Later layers win:

| Order | Source | Read when |
|---|---|---|
| 1 | Built-in defaults (the tables below) | always |
| 2 | `~/.ynm/config.json` (`$YNM_HOME/config.json`) | always |
| 3 | `<repo>/.ynm/config.json` | inside a git repository; `<repo>` is the main work tree |
| 4 | `<worktree>/.ynm/config.local.json` | inside a git repository; the current work tree |
| 5 | `YNM_*` environment variables | always |

Layers are merged one top-level key at a time: a key set in a later layer replaces the whole
value from an earlier one. The exception is a `dream` block in a [committed file](#committed-files),
which is merged into the earlier one key by key. Unknown keys are an error.

`ynm init` writes `<repo>/.ynm/config.json` with the anchor and excludes the whole of `.ynm/` in
`.git/info/exclude`, so it stays in your clone; to share it (extra redaction patterns, dream
thresholds) with a
team, add it on purpose with `git add -f .ynm/config.json`. `config.local.json` is for per-clone overrides and is not meant to be committed.
`ynm status` lists the files that were read.

### Committed files

A file that arrives with a repository is not your own choice, so it cannot decide where your memory
is kept or sent, which model reads it, or whether it is shared. These count as committed:

- `<repo>/.ynm/config.json`, always;
- `config.local.json` and the repository's `.env`, when git tracks them, or a symbolic link leading
  to them.

In a committed `config.json` or `config.local.json`, these keys are ignored: `mounts`,
`personalStore`, `dream.judge`, `dream.typesafe.apiKeyEnv`, `dream.writer`, `dream.openai.baseUrl`,
`dream.openai.apiKeyEnv`, `dream.claude.useApiKey`, `dream.hostedJudgePersonal`, `dream.brief.trigger` and
`dream.share`. Its `redaction`
patterns are added to yours (or to the defaults) and cannot remove any. The rest of its `dream` block is merged over yours. A committed `.env`
is not loaded at all. Set these in `~/.ynm/config.json`, `~/.ynm/env`, or an untracked
`config.local.json` or `.env`.

After merging, three keys get runtime defaults when still unset:

| Key | Runtime default |
|---|---|
| `userId` | The OS user name, lowercased, with characters outside `[a-z0-9._-]` replaced by `-` (`me` if none) |
| `personalStore` | `$YNM_HOME/store.git` |
| `actor` | `user:<userId>` |

## Keys

<!-- gen:config-keys -->
| Key | Type | Default | Description |
|---|---|---|---|
| `anchor` | string |  | Anchor commit for this repository's distributed notes |
| `remote` | string | `origin` | Remote used by sync |
| `provider` | `git-notes` \| `fs` \| `sqlite` \| `memory` | `git-notes` | Default provider |
| `personalStore` | string |  | Path of the personal bare repo; default ~/.ynm/store.git. Ignored in a committed file |
| `userId` | string |  | Used for the default personal namespace user/&lt;id> |
| `actor` | string |  | Provenance actor for writes from this machine |
| `redaction` | array of string | [six patterns](#default-redaction-patterns) | Regex patterns that block distributed writes. A committed file only adds to them |
| `mounts` | array of object |  | Explicit extra mounts (org stores, hosted stores). Ignored in a committed file |
| `mounts[].id` | string |  | Mount id, shown on every hit and accepted by `--mount` |
| `mounts[].level` | `personal` \| `distributed` |  | Which records the mount accepts |
| `mounts[].provider` | `git-notes` \| `fs` \| `sqlite` \| `memory` \| `s3` \| `mcp` | `git-notes` | Record store provider for this mount; `mcp` is a hosted ynm reached over MCP, signed in with `ynm login <id>` |
| `mounts[].path` | string |  | Repository or directory path; required by every provider but `s3` and `mcp` |
| `mounts[].url` | string |  | `mcp` only: the hosted store's MCP endpoint, ending in /mcp |
| `mounts[].anchor` | string |  | Anchor commit for this mount's notes |
| `mounts[].remote` | string |  | Remote used when syncing this mount |
| `mounts[].bucket` | string |  | `s3` only: the bucket that holds the store |
| `mounts[].prefix` | string |  | `s3` only: key prefix the store's objects sit under; default the bucket root |
| `mounts[].region` | string |  | `s3` only: AWS region of the bucket; default from the AWS environment |
| `hooks` | boolean | `true` | Install git hooks on init |
| `index` | `sqlite-fts` \| `memory` | `sqlite-fts` | Index implementation |
| `context` | object |  | The session-start context block |
| `context.size` | string |  | Context block size: small, medium or large; overridden by --memory and AGENT_MEMORY_SIZE |
| `context.tags` | array of object | `[]` | Tags listed first, in this order |
| `context.tags[].tag` | string |  | A tag whose newest memories go in after the pinned ones |
| `context.tags[].limit` | integer >= 1 or `"since-start"` |  | How many of them to show, or "since-start" for all written since this namespace's last session start on this machine |
<!-- /gen:config-keys -->

`anchor` is a full commit id (40 hex characters, or 64 for SHA-256 repositories).

`hooks` is not read by `ynm init` today; the pre-push hook is controlled by `ynm init
--[no-]hooks` alone.

### Mounts and where they live

| Mount | Opened when | `git-notes` location | Other providers |
|---|---|---|---|
| `personal` | always, unless the server runs with `--no-personal` | `personalStore` | `$YNM_HOME/store-<provider>` |
| `project` | the repository has a `.ynm/config.json` | the repository | `<repo>/.ynm/store-<provider>` |
| each `mounts[]` entry outside a [committed file](#committed-files) | always | `path` | `path` (`sqlite`: `path` if it ends in `.sqlite`, else `path/store.sqlite`; `s3`: `s3://<bucket>/<prefix>`) |

An `s3` mount takes `bucket`, and optionally `prefix` and `region`, instead of `path`.
Credentials come from the standard AWS chain. The provider is in the Docker image and a source
checkout, not in the standalone binaries or the slim tarball; see
[Choose the S3 provider](../how-to/choose-the-s3-provider.md). `s3` is a mount provider only,
not a value for the top-level `provider`.

A `mounts[]` entry with the `git-notes` provider must set `anchor`; opening it fails otherwise.

### Default redaction patterns

Applied to every distributed write and every consolidation write. A pattern that starts with
`(?i)` is matched case-insensitively. Setting `redaction` in your own config replaces the list; include these if
you want to keep them. A [committed file](#committed-files) only adds to it.

<!-- gen:redaction-defaults -->
```text
-----BEGIN [A-Z ]*PRIVATE KEY-----
AKIA[0-9A-Z]{16}
gh[pousr]_[A-Za-z0-9]{20,}
(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}
xox[baprs]-[A-Za-z0-9-]{10,}
(?i)bearer\s+[A-Za-z0-9._-]{20,}
```
<!-- /gen:redaction-defaults -->

## The sync block

Automatic sync from the client Stop hook, under the `sync` key. Off by default.

<!-- gen:sync-keys -->
| Key | Type | Default | Description |
|---|---|---|---|
| `sync.auto` | boolean | `false` | Sync distributed memory in the background from the client Stop hook |
| `sync.intervalMinutes` | integer 5..1440 | `5` | Least minutes between automatic syncs of a repository; from 5, because the Stop hook opens the store once per 5 minutes per session, to 1440, a day |
<!-- /gen:sync-keys -->

With `sync.auto` on, the Stop hook (`ynm hook stop`, after every agent turn) starts
`ynm sync --quiet` in the background when a distributed mount holds writes the remote has not
seen and the repository was last synced automatically more than `sync.intervalMinutes` ago. It is
a full sync (fetch, merge, push) of distributed mounts, never the personal store. A write made
inside the interval is not lost or skipped: it is still unsent at the first Stop after the
interval, and goes then. The hook never waits for the sync and never fails because of it.

The interval cannot go below 5 minutes because the Stop hook opens the store at most once per
5 minutes per session, so that is the finest it can act. The last launch is recorded per
repository in `$YNM_HOME/hooks/`, shared by every session in it.

## The dream block

Models and consolidation thresholds, under the `dream` key. See
[Dreaming](../explanation/dreaming.md) for what the bands mean.

<!-- gen:dream-keys -->
| Key | Type | Default | Description |
|---|---|---|---|
| `dream.judge` | `auto` \| `heuristic` \| `typesafe` \| `writer-emulated` | `auto` | Judge seam. `auto`: TypeSafe when its key is set, else emulated over the Writer, else heuristic. Ignored in a committed file |
| `dream.writer` | `auto` \| `none` \| `claude-cli` \| `openai-compatible` | `auto` | Writer seam. `auto`: the `claude` CLI when installed, else an OpenAI-compatible endpoint when a key or `YNM_OPENAI_BASE_URL` is set, else none. Ignored in a committed file |
| `dream.judgeOnWrite` | boolean | `true` | Run the Judge on the write path when one is available |
| `dream.thresholds` | object |  | Confidence bands per pass |
| `dream.thresholds.dedupe` | object |  | Bands for merging near-duplicates |
| `dream.thresholds.dedupe.act` | number 0..1 | `0.85` | At or above: act (calibrated judge only) |
| `dream.thresholds.dedupe.review` | number 0..1 | `0.6` | At or above: flag for review |
| `dream.thresholds.contradict` | object |  | Bands for resolving contradictions |
| `dream.thresholds.contradict.act` | number 0..1 | `0.85` | At or above: act (calibrated judge only) |
| `dream.thresholds.contradict.review` | number 0..1 | `0.6` | At or above: flag for review |
| `dream.thresholds.promote` | object |  | Bands for promoting working memory |
| `dream.thresholds.promote.act` | number 0..1 | `0.7` | At or above: act (calibrated judge only) |
| `dream.thresholds.promote.review` | number 0..1 | `0.5` | At or above: flag for review |
| `dream.thresholds.reflect` | object |  | Settings for the reflect pass |
| `dream.thresholds.reflect.minEpisodes` | integer >= 2 | `3` | Episodes a subject needs before it is reflected on |
| `dream.thresholds.reflect.flagAt` | number 0..1 | `0.7` | A verification question at or above this withholds the draft |
| `dream.brief` | object |  | Settings for the brief pass |
| `dream.brief.maxChars` | integer 500..20000 | `4000` | Size limit of a namespace's brief; a lower-ranked item gives way |
| `dream.brief.qualifyImportance` | number 0..1 | `0.9` | A memory at or above this importance can make a rule by itself |
| `dream.brief.qualifyTags` | array of string (max 64) | `[]` | A memory with one of these tags can make a rule by itself |
| `dream.brief.flagAt` | number 0..1 | `0.7` | A check question at or above this leaves the item out |
| `dream.brief.trigger` | object |  | When a namespace is briefed without being asked |
| `dream.brief.trigger.namespaces` | array of string (max 256) | `[]` | Namespaces the client Stop hook briefs by itself, each by its exact name; empty turns it off. Ignored in a committed file |
| `dream.brief.trigger.newMemories` | integer >= 1 | `20` | New or changed memories that make a namespace due |
| `dream.brief.trigger.maxAgeDays` | integer >= 1 | `14` | Days since the last brief after which one new memory makes it due |
| `dream.share` | object |  | Settings for the share pass |
| `dream.share.enabled` | boolean | `false` | Run the share pass: propose an idea held in several namespaces as one shared memory. Ignored in a committed file |
| `dream.share.minNamespaces` | integer 2..50 | `3` | In how many namespaces of one store an idea must be held to be proposed |
| `dream.share.consent` | boolean | `false` | Also ask each namespace whose memories led to a candidate to say yes or no to it |
| `dream.share.consentDays` | integer 1..365 | `30` | After this many days without an answer, a namespace counts as withdrawn |
| `dream.occurrenceRetention` | string or null | `P90D` | How long the expire pass keeps memories tagged `occurrence`, as an ISO 8601 duration since their last change; `null` keeps them forever. Occurrences the newest reflection on their subject links to, or a brief item rests on, are always kept |
| `dream.maxPairsPerRun` | integer >= 1 | `2000` | Cap on judged pairs per dream run |
| `dream.candidatesPerMemory` | integer 1..20 | `5` | Nearest neighbours considered per memory |
| `dream.rerank` | boolean | `true` | Judge-backed rerank of the top candidates on recall |
| `dream.hostedJudgePersonal` | boolean | `false` | Let a hosted judge (TypeSafe) see personal memories and recall queries over them. Off by default; setting `judge` does not turn it on. Ignored in a committed file |
| `dream.rerankTopK` | integer 1..50 | `15` | Candidates the reranker judges |
| `dream.typesafe` | object |  | TypeSafe judge settings |
| `dream.typesafe.model` | string |  | Model id; default: the service's latest Jev |
| `dream.typesafe.apiKeyEnv` | string | `TYPESAFE_API_KEY` | Environment variable holding the key. Ignored in a committed file |
| `dream.openai` | object |  | OpenAI-compatible writer settings |
| `dream.openai.baseUrl` | string | `http://localhost:11434/v1` | Endpoint base URL (`YNM_OPENAI_BASE_URL` overrides under `auto`). Ignored in a committed file |
| `dream.openai.model` | string | `qwen3:latest` | Model name (`YNM_OPENAI_MODEL` overrides under `auto`) |
| `dream.openai.apiKeyEnv` | string | `OPENAI_API_KEY` | Environment variable holding the key. Ignored in a committed file |
| `dream.claude` | object |  | Claude CLI writer settings |
| `dream.claude.model` | string |  | Model passed to `claude -p`; default: the CLI's own |
| `dream.claude.useApiKey` | boolean | `false` | Keep `ANTHROPIC_API_KEY` for the CLI. By default it is removed so the CLI uses your Claude Code login. Ignored in a committed file |
<!-- /gen:dream-keys -->

An uncalibrated judge (`heuristic`, `writer-emulated`) never reaches the act band: at or above
`act` it flags for review instead.

### The automatic brief

With namespaces listed in `dream.brief.trigger.namespaces`, the Stop hook starts
`ynm dream --auto --namespace=<namespace>` in the background for each one that is due: it holds
`newMemories` memories no brief has read, or at least one and `maxAgeDays` days have passed since
it was last briefed (if never, since the oldest of them was written). The name is exact: a
namespace below a listed one is not briefed by it, and `session/` namespaces never are.

```json
{ "dream": { "brief": { "trigger": { "namespaces": ["user/ada"] } } } }
```

The hook never waits for the run. One run of a namespace goes at a time; a lock left by a run
that crashed is taken over once its process is gone or it is an hour old. A run that writes no
brief, for want of a writer for instance, is a failed one: `ynm status` shows it, and the
namespace is not tried again for an hour. Locks and outcomes are kept in `$YNM_HOME/dream/`.

The trigger sends memory to the configured writer with nobody asking for that run, so a
[committed file](#committed-files) cannot set or remove it. Set it in `~/.ynm/config.json`
(`$YNM_HOME/config.json`) or an untracked `config.local.json`.

## Environment variables

### Configuration

| Variable | Effect |
|---|---|
| `YNM_HOME` | Home for `config.json`, `env`, the personal store and personal indexes. Default `~/.ynm` |
| `YNM_ANCHOR` | Overrides `anchor` |
| `YNM_REMOTE` | Overrides `remote` |
| `YNM_PROVIDER` | Overrides `provider` |
| `YNM_PERSONAL_STORE` | Overrides `personalStore` |
| `YNM_USER` | Overrides `userId` |
| `YNM_ACTOR` | Overrides `actor` |
| `YNM_INDEX` | Overrides `index` |
| `YNM_MOUNTS` | Replaces `mounts` with this JSON array, for a server configured by environment alone (a container or a Lambda function) |
| `AGENT_MEMORY_SIZE` | Context block size for `ynm context` and the session-start hook: `small`, `medium` or `large`. Overrides `context.size`; `--memory` overrides it. Not `YNM_`-prefixed, so any memory tool can read it |

### Session settings

Where one agent session saves and what it loads when no namespace is named. They are environment variables. Your own env
files, `$YNM_HOME/env` and an untracked `.env` at the repository root, [may set them too](#secrets-and-models),
and the process's own environment wins over both files. A `.env` that git tracks and any
`config.json` cannot set them. `$YNM_HOME/env` applies to every session of yours, so a setting there
reaches each one that has none of its own. An empty value is not set. A value that is not a
namespace is an error, never a fallback.

| Variable | Effect |
|---|---|
| `YNM_NAMESPACE` | Where a note with no namespace is saved, by the MCP tools and the command line |
| `YNM_CONTEXT_NAMESPACES` | The namespaces the session-start hook, `ynm context`, `ynm recall`, `memory_context`, `memory_recall` and a session start read when none is named. Comma or space separated, each `<namespace>` or `<namespace>=<percent>%`; recall ignores the percent |

`@me` is `user/<your user id>`, in either variable or in a namespace you name for a save or a load.
A hosted store reads it as the signed-in person's own namespace.
A `--namespace` flag or a namespace named in a call is used instead of the setting. With no save
setting, ynm saves as it did without one.

With no load setting and no namespace named, a load reads `user/<your user id>` from the personal
store, and everything in the project's store and other shared mounts except other people's
`user/` namespaces. A personal note filed under any other namespace, and another person's note in
a shared store, load only when named, or with `--everywhere` (`everywhere: true` over MCP), which
also overrides the setting.

Your own notes in a shared store are those in `user/<your user id>` and under it. On a hosted store
they are the signed-in person's, `user/<person id>`, and the server applies the rule for its caller;
a caller who is no person, such as the static token, gets no `user/` notes. A hosted server older
than 0.8.0 still loads whole, other people's notes included. This narrows loads only: list, find,
export and dreaming see the whole store, so it is not access control.

The session-start hook hands both on to the shell commands Claude Code runs later in the session,
through `CLAUDE_ENV_FILE`. A bad value is handed on as written, so a later save or load refuses it.
`ynm client install claude-code` or `ynh` writes them when given
`--save-namespace` and `--load-namespace`. For `ynh`, it writes nothing and fails when it is not
sure they would reach ynm on one of the harness's ynm hook lines
([which lines](../how-to/install.md)).

The settings are this process's own: a hosted server does not apply its own to signed-in or shared
callers. They are not in the `env_passthrough` ynm writes into a ynh harness, so a child session
does not take its parent's.

### Secrets and models

Secrets are loaded from `$YNM_HOME/env` and then from a `.env` at the repository root, as
`KEY=VALUE` lines (`export` prefixes and quotes allowed). Neither overrides a variable that is
already set. A `.env` that git tracks is [not loaded](#committed-files).

| Variable | Effect |
|---|---|
| `TYPESAFE_API_KEY` | TypeSafe judge key. The name is `dream.typesafe.apiKeyEnv`. With `judge: auto`, its presence selects the TypeSafe judge |
| `OPENAI_API_KEY` | OpenAI-compatible writer key. The name is `dream.openai.apiKeyEnv` |
| `YNM_OPENAI_BASE_URL` | With `writer: auto`, selects the OpenAI-compatible writer at this URL, overriding `dream.openai.baseUrl` |
| `YNM_OPENAI_MODEL` | With `writer: auto`, overrides `dream.openai.model` |
| `YNM_NO_CLAUDE_CLI` | `1` skips probing for the `claude` CLI when `writer` is `auto` |
| `YNM_TOKEN_BUDGET` | Cap on model input tokens per process. Default 2,000,000 |

### Server

Read by `ynm serve` and `ynm-mcp`. Auth mode is chosen in this order: `--token`, then
`YNM_JWKS_URL`, then `YNM_OAUTH_INTROSPECTION_URL`, then `YNM_MCP_TOKEN`, then none. With none, the server starts only on a loopback host, and there it requires the local token: 32 random bytes made on first start into `serve-token` in the ynm home (mode 600, `/health` reports `auth: local-token`). The server's start-up line names that file and never prints the token. `ynm client install <client> --http <loopback url> --scope user` reads that file, so nothing is copied by hand; without `--token`, `--scope project` is refused, because it would write the token into a file in the work tree. `--no-auth` serves a loopback or reachable host with no authentication, for tests and demos.

| Variable | Effect |
|---|---|
| `YNM_JWKS_URL` | Verify bearer tokens as JWTs against this JWKS. A token's `iss` and `sub` identify a person; one with no `sub` writes as `client:<azp or client_id>`, else as the server's own actor |
| `YNM_JWT_ISSUER` | Required JWT issuer. Also advertised to clients as where to sign in, at `/.well-known/oauth-protected-resource` |
| `YNM_JWT_AUDIENCE` | Required JWT audience. When it is a URL and `YNM_PUBLIC_URL` is not set, it is the resource advertised to clients |
| `YNM_PUBLIC_URL` | The URL clients use to reach the server, advertised as the resource tokens must be issued for |
| `YNM_OAUTH_INTROSPECTION_URL` | Verify bearer tokens by RFC 7662 introspection at this URL. A response with no `sub` writes as `client:<client_id>`, else as the server's own actor |
| `YNM_OAUTH_CLIENT_ID` | Client id for introspection |
| `YNM_OAUTH_CLIENT_SECRET` | Client secret for introspection |
| `YNM_MCP_TOKEN` | Static bearer tokens, comma-separated. A shared secret: every caller using one is the same identity, and what they write is recorded as `token:static` |
| `YNM_REQUIRED_SCOPES` | Scopes every token must carry, comma-separated |
| `YNM_AUDIT` | Where each request's audit event goes, as JSON: `{"sink":"stdout"}`, `{"sink":"file","path":"/var/log/ynm/audit.jsonl"}`, `{"sink":"s3"}` (optional `bucket`, `prefix`, `region`; on an S3 store the bucket defaults to the store's and the prefix to `audit/<store prefix>`), `{"sink":"otel"}` (each event an OpenTelemetry event sent with ynm's telemetry, which must be on; the person appears as their login name, the token's `preferred_username` or else its subject, qualified by the identity provider's host, and never as an email), or `{"sink":"off"}`. Unset: stdout when the server checks tokens, else off. Events hold metadata only: when, who (person id and client; a static token has no person and client `static`, and a token with no subject has no person and the client it names), which tools, outcome, duration, memory ids and sizes, never content |
| `YNM_HTTP_HOST` | Bind host when `--host` is not given. Default `localhost` |
| `PORT` | Port when `--port` is not given. Default 3000 |
| `YNM_ALLOWED_HOSTS` | Allowed `Host` headers when `--allow-host` is not given, comma-separated |
| `YNM_DREAM_EVERY` | Consolidation interval when `--dream-every` is not given |
| `YNM_SYNC_EVERY` | Sync interval when `--sync-every` is not given |

### Docker image

| Variable | Effect |
|---|---|
| `YNM_STORE` | Path of the bare repository the container creates or adopts and serves. Default `/data/store.git` |
| `YNM_GIT_DAEMON` | `1` also serves the store over `git://`, read-only, once the server is protected (or `--no-auth` is passed) |
| `YNM_GIT_DAEMON_PUSH` | `1` lets the git daemon accept pushes. `git://` has no authentication, so anyone who can reach port 9418 can write to the store: demos only |
| `YNM_URL` | Server URL used by the compose demo's agent |

The image also sets `YNM_HOME=/data/home`, `YNM_HTTP_HOST=0.0.0.0` and `YNM_NO_CLAUDE_CLI=1`. With none of `YNM_JWKS_URL`, `YNM_OAUTH_INTROSPECTION_URL` or `YNM_MCP_TOKEN` set, the container refuses to start (a `--no-auth` argument overrides, for tests and demos). The container runs as uid 1001, so a bind-mounted `/data` must be writable by it.

### AWS Lambda

The function ([Host ynm on AWS Lambda](../how-to/host-on-aws-lambda.md)) reads the server's
auth variables (`YNM_JWKS_URL` and the rest, `YNM_REQUIRED_SCOPES`) and the configuration
variables above, `YNM_MOUNTS` for its store, plus:

| Variable | Effect |
|---|---|
| `YNM_PUBLIC_URL` | Required. The URL clients use to reach the function, such as `https://memory.example.com/mcp`. Requests are served as if addressed to it, and it is the only allowed `Host`. With JWT auth and an issuer, it is also the resource advertised to clients for sign-in. The function refuses to start without it |
| `YNM_LAMBDA_ALLOW_OPEN` | `1` lets the function start with no authentication configured. Without it, a function with none of the auth variables refuses to start, because a Function URL is public. For local tests only |
| `YNM_SSM_ENV_PATH` | A Parameter Store path; at cold start each parameter under it named like an environment variable becomes that variable unless already set, so secrets stay out of the function's configuration. Values of `unset` are skipped |

On Lambda, `YNM_HOME` defaults to `/tmp/ynm` and `YNM_NO_CLAUDE_CLI` to `1`. The port, bind host,
allowed-host and interval variables do not apply.

### Telemetry

Read by every command and server. Telemetry is off, and no OpenTelemetry code is loaded, until an
endpoint is set or a ynr spool is found; see
[Send telemetry to an OpenTelemetry collector](../how-to/send-telemetry.md). An endpoint wins over
a spool. `ynm hook` never sends telemetry.

| Variable | Effect |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Turns telemetry on: spans, events, logs and metrics go to this OTLP/HTTP endpoint |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | One signal's full URL; set alone, only that signal is sent |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` (default) or `http/json`, also per signal. `grpc` is not supported |
| `OTEL_EXPORTER_OTLP_HEADERS` | Headers sent with each export, also per signal |
| `OTEL_EXPORTER_OTLP_TIMEOUT` | Milliseconds one export may take, retries included. Default 10000; a command and a stdio server use at most 2000 |
| `OTEL_TRACES_EXPORTER`, `OTEL_LOGS_EXPORTER`, `OTEL_METRICS_EXPORTER` | `none` turns that signal off |
| `OTEL_METRIC_EXPORT_INTERVAL` | Milliseconds between metric exports. Default 60000 |
| `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_SERVICE_NAME` | Resource attributes; they win over ynm's `service.name`, `service.version` and `service.instance.id` |
| `OTEL_SDK_DISABLED` | `true` turns telemetry off whatever else is set |
| `TRACEPARENT`, `TRACESTATE` | The W3C trace a command or stdio server joins. With telemetry on, ynm sets them for each process it starts, to the span it runs in |
| `YNR_SPOOL` | With no OTLP endpoint, turns telemetry on and writes OTLP JSON lines into this folder: ynm's own folder in a ynr spool (hosted, `<spool root>/services/ynm`). Created if missing |
| `YNR_RESOURCE_ATTRIBUTES` | The session's resource attributes (`key=value,…`, percent-encoded), added to every record; `OTEL_RESOURCE_ATTRIBUTES` wins for a key both carry, and `service.*` is ignored. Does not turn telemetry on. Read once, at start, so a server shared by several sessions cannot place its records in them |
| `XDG_STATE_HOME` | With no endpoint and no `YNR_SPOOL`, telemetry is written to `$XDG_STATE_HOME/ynr/spool/local` when that folder exists (`ynr init` creates it). ynm keeps its own files there within [256 MiB and 50,000 files](../how-to/send-telemetry.md#what-stays-on-disk). Default `~/.local/state`. A server that found no spool looks again once a minute |
| `YNM_TELEMETRY_NAMESPACES` | `1` adds the namespace a store call was limited to (`ynm.namespace`) to its span. Off by default, because a namespace can name a person |

### Internal

| Variable | Effect |
|---|---|
| `YNM_SYNC_IN_PROGRESS` | Set by sync on its own git calls; the pre-push hook exits when it sees it |
| `YNM_DREAM_IN_PROGRESS` | Set on the dream the Stop hook starts; a hook that sees it starts no other |

### Evals and development

| Variable | Effect |
|---|---|
| `YNM_EVAL_CALIBRATED` | `1` lets model-backed evals use a paid judge when its key is set |
| `YNM_EVAL_CLAUDE_CLI` | `1` lets evals use the `claude` CLI as a writer, and runs the tutorial and hosted-remember evals |
| `YNM_EVAL_TOKEN_BUDGET` | Input-token cap per eval suite. Default 250,000 |
| `YNM_EVAL_MODEL` | Model for the live guidance, hosted-remember and tutorial evals. Default `claude-sonnet-5-6` |
| `YNM_EVAL_SIZE` | Seeded memories in the model-backed dedupe eval. Default 60 |
| `YNM_EVAL_CLEANUP_SIZE` | Seeded memories in the model-backed cleanup eval. Default 120 |
| `YNM_BENCH_LARGE` | `1` adds the 100,000-record sizes to the latency benches |
| `YNM_BENCH_CASES` | Cases per public benchmark dataset. Default 60 |
| `YNM_BENCH_ANSWER` | `1` answers a bounded sample in the public benchmarks |
| `YNM_BENCH_ANSWER_LIMIT` | Cases answered per dataset with `YNM_BENCH_ANSWER=1`. Default 20 |
| `YNM_BENCH_DIR` | Where public benchmark datasets are cached. Default `~/.ynm/bench` |
| `YNM_BASELINE_VERSION` | Baseline file version under `packages/evals/baselines`. Default: the CLI package version |
| `YNM_DEV_BUILD` | Set by the `make install` launcher to the checkout path; `ynm --version` then reports `<version>-dev.<sha>` |
| `YNM_REPO` | Path of your ynm checkout, for the tutorial steps that run its `make` targets and scripts. The tutorial evals set it to the checkout under test |
| `YNM_WRITE_BASELINE` | `1` rewrites the baseline file |
| `YNM_WRITE_GOLDEN` | `1` rewrites golden files |
| `YNM_GATE` | Set by `make gate` to the gate being run |
| `YNM_MILESTONE` | CI variable naming the gate CI runs |

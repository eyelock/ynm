# @ynm/mcp

## 0.5.3

### Patch Changes

- Updated dependencies [[`ae8d6bb`](https://github.com/eyelock/ynm/commit/ae8d6bbd399a72e5b355ef02e694c3fc87278e21)]:
  - @ynm/index@0.3.13
  - @ynm/service@0.8.1

## 0.5.2

### Patch Changes

- Updated dependencies [[`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54), [`af35ea8`](https://github.com/eyelock/ynm/commit/af35ea806c8569ec108091146e97f7f21c933f11), [`bb0bb98`](https://github.com/eyelock/ynm/commit/bb0bb986f116b1557815f36c405f561104bf8c3d)]:
  - @ynm/service@0.8.0
  - @ynm/store@0.5.0
  - @ynm/model@0.4.0
  - @ynm/index@0.3.12
  - @ynm/wiki@0.3.12

## 0.5.1

### Patch Changes

- Updated dependencies [[`c13a774`](https://github.com/eyelock/ynm/commit/c13a774fa548c6fabc088ecfdf7299180dd282ea)]:
  - @ynm/service@0.7.1

## 0.5.0

### Minor Changes

- [#183](https://github.com/eyelock/ynm/pull/183) [`4818593`](https://github.com/eyelock/ynm/commit/481859379920c2079c7c1bc40b44abd1d5cbfa0d) Thanks [@eyelock](https://github.com/eyelock)! - A loopback `ynm serve --http` with no authentication configured now requires a local token, as ADR-017 decides: 32 random bytes generated on first start into `serve-token` in the ynm home (mode 600). A request without it is refused, `/health` reports `auth: local-token`, and `ynm client install <client> --http <loopback url> --scope user` reads the token itself. The start-up line names the token file and never prints the token, and with `--scope project` (the default) and no `--token` the install is refused, so the token is never written into a file in the work tree. `--no-auth` still serves without authentication (ynm [#179](https://github.com/eyelock/ynm/issues/179)).

- [#227](https://github.com/eyelock/ynm/pull/227) [`4633413`](https://github.com/eyelock/ynm/commit/463341312f7e95240157c23ae7cc788f2c4b0acc) Thanks [@eyelock](https://github.com/eyelock)! - On a hosted store, only person `<id>` may change a memory in `user/<id>`, as ADR-019 decides: remember into it, supersede, annotate (and so pin) and forget are refused for any other person and for every shared actor (`token:static`, `client:<id>`), with HTTP 403 and the error code `forbidden_namespace`, audited as a refusal. A call inside a JSON-RPC batch is answered on its own instead: its result carries `forbidden_namespace`, the HTTP status is not 403, and the audit event is the batch's (status 200, outcome `ok`) with that call recorded as status `error`. Every other namespace stays open to every writer. One `canAlter(namespace)` on the service view carries the rule for MCP, the function and the CLI's remote edit; a stdio or locally opened store has no caller and is unaffected. `memory_consolidate` by a caller leaves memories they may not change alone and lists them in `skipped`. There is no override over MCP: an operator uses the ynm CLI on the store (ynm [#169](https://github.com/eyelock/ynm/issues/169)).

### Patch Changes

- [#275](https://github.com/eyelock/ynm/pull/275) [`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41) Thanks [@eyelock](https://github.com/eyelock)! - ynm writes fewer metrics to a ynr spool. A command writes none, except a failure counter that is not zero; a server writes its metrics only when they change, leaving out failure counters at zero, and its full set every 12 hours. Metrics sent to an OTLP endpoint are unchanged. Where `ynr serve` ships the spool, its long-term totals no longer include the duration of ynm commands (ynm [#259](https://github.com/eyelock/ynm/issues/259)).

- [#318](https://github.com/eyelock/ynm/pull/318) [`1b5556d`](https://github.com/eyelock/ynm/commit/1b5556dd675fec7c4ad744387ee324b5950b9832) Thanks [@eyelock](https://github.com/eyelock)! - Local clients no longer offer `memory_people` actions that always failed (ynm [#288](https://github.com/eyelock/ynm/issues/288)). Over stdio, where nobody is signed in, `ynm serve` leaves `memory_people` out. The Pi extension offers `whoami` alone: run `ynm client install pi` again to get it. A hosted server is unchanged.

- [#291](https://github.com/eyelock/ynm/pull/291) [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c) Thanks [@eyelock](https://github.com/eyelock)! - ynm's spans, logs and metrics carry the session's resource attributes from `YNR_RESOURCE_ATTRIBUTES` (ynr ADR-006), so they can be placed in a session under a vendor CLI that does not pass `OTEL_RESOURCE_ATTRIBUTES` on. `OTEL_RESOURCE_ATTRIBUTES` wins for a key both carry. A server shared by several sessions cannot place its records in them (ynm [#253](https://github.com/eyelock/ynm/issues/253)).

- [#317](https://github.com/eyelock/ynm/pull/317) [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc) Thanks [@eyelock](https://github.com/eyelock)! - With no `ynr serve` running, ynm now keeps its own files in the laptop ynr spool within 256 MiB and 50,000 files, removing the oldest about once an hour (a few times in a row while catching up) and counting each removal in `.ynm.trim`. Create the spool once with `ynr init`, or `mkdir -p -m 700 "${XDG_STATE_HOME:-$HOME/.local/state}/ynr/spool/local"` (ynm [#260](https://github.com/eyelock/ynm/issues/260)).
- Updated dependencies [[`30b4616`](https://github.com/eyelock/ynm/commit/30b4616107c16886df992b6fa69a043df1b017ec), [`853a1f6`](https://github.com/eyelock/ynm/commit/853a1f6e0a6474b78fb1bd64c820ef3f0ffd7ddb), [`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41), [`1b5556d`](https://github.com/eyelock/ynm/commit/1b5556dd675fec7c4ad744387ee324b5950b9832), [`4818593`](https://github.com/eyelock/ynm/commit/481859379920c2079c7c1bc40b44abd1d5cbfa0d), [`47a7cdd`](https://github.com/eyelock/ynm/commit/47a7cdd83ca2ba986b44d2b7daff7a195ce88df6), [`4633413`](https://github.com/eyelock/ynm/commit/463341312f7e95240157c23ae7cc788f2c4b0acc), [`cfbbe57`](https://github.com/eyelock/ynm/commit/cfbbe577d9dc937e244db8832e20b9448b18e1e7), [`ef0c400`](https://github.com/eyelock/ynm/commit/ef0c400e063f474deb2fdcc6cb264d39a55d00b1), [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c), [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc), [`cce94eb`](https://github.com/eyelock/ynm/commit/cce94ebec1d04cdb87856b69240a5715989f8780)]:
  - @ynm/service@0.7.0
  - @ynm/telemetry@0.4.4
  - @ynm/index@0.3.11
  - @ynm/store@0.4.10
  - @ynm/wiki@0.3.11

## 0.4.11

### Patch Changes

- Updated dependencies [[`d3f2200`](https://github.com/eyelock/ynm/commit/d3f2200d0e1e617badebc71dd393cc19cdf70011), [`1a7d785`](https://github.com/eyelock/ynm/commit/1a7d78578093cbcb5d5a66446aabdd8837cd580b)]:
  - @ynm/service@0.6.6

## 0.4.10

### Patch Changes

- `ynm brief list|remove|rewrite` and the `memory_brief` tool show a namespace's brief with each item's sources and correct it, with a reason. A later dream does not write a corrected item back unless a newer memory supports it, and each version of a brief a dream writes records how many items it added, dropped and found corrected (ynm [#246](https://github.com/eyelock/ynm/issues/246)).

- A context block with named namespaces prints each namespace's brief: pinned memories, the shared namespaces' briefs (all but the first named), each `context.tags` tag's newest, the first namespace's own brief, then end-dated memories written since a brief. A namespace with a brief item standing lists no other memories by rank. `ynm hook session-start` says how many brief items are new or removed since that namespace's last start on this machine, and a `context.tags` limit may be `since-start` (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

- `ynm context --json` and `memory_context` add `reasons`: each memory in the block with why it is there (`pinned`, `brief`, `tag`, `newest` or `rank`). With named namespaces they now compare with what the last session start saw, as `ynm hook session-start` does, and record nothing, so both give the same block (ynm [#263](https://github.com/eyelock/ynm/issues/263)).

- The context block has three sizes in characters: `small` (3,000), `medium` (6,000) and `large` (10,000), chosen by `--memory`, else `AGENT_MEMORY_SIZE`, else `context.size` in config, else `large` when namespaces are named. An unknown value is reported on stderr and passed over. `memory_context` takes `size` too. A block with a size or named namespaces lists pinned memories first, then the newest memories with each tag in `context.tags`, then the rest; prints each item in full (all the lines of a memory, or the summary its writer gave; a hosted store's section is still one line per memory); and ends by saying how many memories were left out and how to find them. With none of these, the block is as before, at 1,500 tokens, and `--budget-tokens` still works (ynm [#245](https://github.com/eyelock/ynm/issues/245)).
- Updated dependencies [`eed2b9c`, `1afb5c6`, `a12059a`, `325518d`, `2a5aadc`, `252d68a`]:
  - @ynm/model@0.3.3
  - @ynm/service@0.6.5
  - @ynm/index@0.3.10
  - @ynm/store@0.4.9
  - @ynm/wiki@0.3.10

## 0.4.9

### Patch Changes

- 12eec8c: `ynm context` and `ynm hook session-start` take `--namespace` more than once, each as `<namespace>` or `<namespace>=<percent>%` of the budget, and then load only those namespaces; `memory_context` takes the same list. A memory whose `validTo` has passed is no longer in the context block, with or without the flag. A line that does not fit the budget no longer ends the block: later ones that fit are still packed (ynm #245).
- 8fc6cf6: Tighter limits on what leaves your machine and on what an input may cost.
  
  - The check for similar memories after a write now searches only the mount and level written to, so a new personal memory is not sent to a hosted store.
  - A repository's committed files can no longer choose the dream writer, its address or key: `dream.writer`, `dream.openai.baseUrl`, `dream.openai.apiKeyEnv`, `dream.claude.useApiKey` and `dream.hostedJudgePersonal` are ignored in `.ynm/config.json` and in a `config.local.json` that git tracks, whose other `dream` settings are now merged over yours instead of replacing them. A `.env` that git tracks is no longer loaded.
  - A namespace filter is limited to 512 characters and a list of namespaces to 100, and long inputs that were slow to trim or scan are now handled in linear time.
  - A repository's committed files can no longer set `mounts` or `personalStore`, so a mount your team shared through a committed `.ynm/config.json` must move to your own config. `dream.judge` and `dream.typesafe.apiKeyEnv` are ignored there too, and committed `redaction` patterns are added to yours and cannot remove any.
  - Editing a memory in a hosted store (supersede, annotate, forget, pin, clearing a review flag) now needs its mount: `--mount` on the command, `mount` on the MCP tool. `ynm pin` gains `--mount`, and `ynm review clear` now passes it on.
- Updated dependencies [12eec8c]
- Updated dependencies [303710c]
- Updated dependencies [c3770de]
- Updated dependencies [8fc6cf6]
  - @ynm/model@0.3.2
  - @ynm/index@0.3.9
  - @ynm/service@0.6.4
  - @ynm/store@0.4.8
  - @ynm/telemetry@0.4.3
  - @ynm/wiki@0.3.9

## 0.4.8

### Patch Changes

- Updated dependencies [`016764a`]:
  - @ynm/store@0.4.7
  - @ynm/index@0.3.8
  - @ynm/service@0.6.3
  - @ynm/wiki@0.3.8

## 0.4.7

### Patch Changes

- [#177](https://github.com/eyelock/ynm/pull/177) [`312603b`](https://github.com/eyelock/ynm/commit/312603b4ea13a09ecb7ce2d523abb2c67987b4f2) Thanks [@eyelock](https://github.com/eyelock)! - `ynm serve --http` and the Docker image refuse to start with no authentication on a non-loopback bind, unless `--no-auth` is given (ADR-017); the image's git daemon is read-only unless `YNM_GIT_DAEMON_PUSH=1` (ynm [#165](https://github.com/eyelock/ynm/issues/165)).

## 0.4.6

### Patch Changes

- Updated dependencies [[`322baa8`](https://github.com/eyelock/ynm/commit/322baa8155fbbfe84988f17c996d1596f04105e0), [`fa247bd`](https://github.com/eyelock/ynm/commit/fa247bdb36d271ce3993099df8506ff1465627a6), [`f6aef3f`](https://github.com/eyelock/ynm/commit/f6aef3f8247160178a2dd9bf7508fcb451d39870), [`4ac78c7`](https://github.com/eyelock/ynm/commit/4ac78c7acb0c78b6521108894a31fe847ef19271), [`b430052`](https://github.com/eyelock/ynm/commit/b4300521f80bf1d2678e588044ad7fd1cc955e68)]:
  - @ynm/service@0.6.2
  - @ynm/store@0.4.6
  - @ynm/index@0.3.7
  - @ynm/wiki@0.3.7

## 0.4.5

### Patch Changes

- [#153](https://github.com/eyelock/ynm/pull/153) [`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326) Thanks [@eyelock](https://github.com/eyelock)! - Every ynm span has a fixed name equal to its `started` event's unit, as ynr conformance rule 5 needs (ynm [#151](https://github.com/eyelock/ynm/issues/151)): `ynm.request`, `ynm.tool`, `ynm.remote`, `ynm.model`, `ynm.dream` and `ynm.dream.pass`, joining `ynm.command` and `ynm.store`. The variable part (HTTP method and route, tool, model provider, dream pass) is in the attributes it already had. Dashboards and queries that match the old names (`POST /mcp`, `tools/call memory_recall`, `model claude-cli`, `dream`, `dream dedupe`) must match the new names and filter on those attributes.

- [#150](https://github.com/eyelock/ynm/pull/150) [`63839df`](https://github.com/eyelock/ynm/commit/63839df0c86c54e02b2278f81b0145bde017bb69) Thanks [@eyelock](https://github.com/eyelock)! - Telemetry's `service.version`, the MCP server's `serverInfo.version`, `ynm telemetry registry` and `ynm-mcp --version` report ynm's release, the CLI's version, instead of the `@ynm/mcp` package version (ynm [#132](https://github.com/eyelock/ynm/issues/132)). The compiled-in constant is now `RELEASE_VERSION` (was `MCP_VERSION`), generated from `packages/cli/package.json`; a test fails if any of the four drifts.
- Updated dependencies [[`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326), [`6ff31fc`](https://github.com/eyelock/ynm/commit/6ff31fcc84c638bbabd029f96860276bd151e311), [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e)]:
  - @ynm/service@0.6.1
  - @ynm/telemetry@0.4.2
  - @ynm/store@0.4.5
  - @ynm/index@0.3.6
  - @ynm/wiki@0.3.6

## 0.4.4

### Patch Changes

- Updated dependencies [[`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e), [`85cbe3c`](https://github.com/eyelock/ynm/commit/85cbe3c4b31b0d344000b79184c42bc63decc08d), [`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e)]:
  - @ynm/store@0.4.4
  - @ynm/service@0.6.0
  - @ynm/index@0.3.5
  - @ynm/wiki@0.3.5

## 0.4.3

### Patch Changes

- Updated dependencies [[`345e5f4`](https://github.com/eyelock/ynm/commit/345e5f4feac1a58a3dc48a205c53f8e065fac8f4), [`bc22cd3`](https://github.com/eyelock/ynm/commit/bc22cd3c99f964d20e054d3c2a7dfdb7f51cb62c)]:
  - @ynm/service@0.5.0
  - @ynm/store@0.4.3
  - @ynm/index@0.3.4
  - @ynm/wiki@0.3.4

## 0.4.2

### Patch Changes

- [#92](https://github.com/eyelock/ynm/pull/92) [`d7368e1`](https://github.com/eyelock/ynm/commit/d7368e18633a316b2f4fea49e5e1e66410d7d255) Thanks [@eyelock](https://github.com/eyelock)! - A hosted function now logs why its process went away, which Lambda alone does not: an uncaught exception or promise rejection with its stack, the exit code, or a SIGTERM, each with the request or scheduled run in progress at the time (or `between invocations`). A fatal error inside Node is reported on stderr as one line, without the function's environment. Before, such a crash left only Lambda's `Runtime.ExitError` and an empty `500` for the client.
- Updated dependencies [[`71c7d7d`](https://github.com/eyelock/ynm/commit/71c7d7de2f68b121c403c708180a203ab4147dfa), [`9774b45`](https://github.com/eyelock/ynm/commit/9774b456d02943651de7a7e842babd271db5c6e7), [`7be4f27`](https://github.com/eyelock/ynm/commit/7be4f275cdb6d0c2189f1b7cdcdb54415899886e), [`9774b45`](https://github.com/eyelock/ynm/commit/9774b456d02943651de7a7e842babd271db5c6e7), [`679df43`](https://github.com/eyelock/ynm/commit/679df4366d31107dbb06939d2f160feeff36e288), [`688845c`](https://github.com/eyelock/ynm/commit/688845cd1766ecde130b45f3ffe2c7e050c9317d)]:
  - @ynm/store@0.4.2
  - @ynm/service@0.4.2
  - @ynm/telemetry@0.4.1
  - @ynm/index@0.3.3
  - @ynm/wiki@0.3.3

## 0.4.1

### Patch Changes

- [#80](https://github.com/eyelock/ynm/pull/80) [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda) Thanks [@eyelock](https://github.com/eyelock)! - `ynm dream --dry-run` no longer calls a model; add `--judge` to see the model's verdicts.
- Updated dependencies [[`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d), [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda)]:
  - @ynm/service@0.4.1
  - @ynm/model@0.3.1
  - @ynm/index@0.3.2
  - @ynm/store@0.4.1
  - @ynm/wiki@0.3.2

## 0.4.0

### Minor Changes

- [#63](https://github.com/eyelock/ynm/pull/63) [`1c2a577`](https://github.com/eyelock/ynm/commit/1c2a577f7a2438f64d8fe388edad96d2696a0495) Thanks [@eyelock](https://github.com/eyelock)! - OpenTelemetry. Set `OTEL_EXPORTER_OTLP_ENDPOINT` and ynm sends a span for each HTTP request, MCP
  tool call, CLI command, store call and dream pass, each announced by a `started` event and ended
  with its outcome, plus duration metrics and the server's stderr lines as log records. A request's
  `traceparent` header, a tool call's `_meta`, or `TRACEPARENT` in a command's environment joins the
  caller's trace. Nothing is exported that holds memory content: no bodies, summaries, queries, tool
  arguments, subjects or tags, and namespaces only with `YNM_TELEMETRY_NAMESPACES=1`; every string
  passes through the redaction patterns first. `YNM_AUDIT={"sink":"otel"}` sends audit events to the
  collector, naming the person by their sign-in id and identity provider host. Without an endpoint
  nothing is loaded and nothing changes. `ynm telemetry registry --format json` prints every name ynm
  emits.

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

- [#64](https://github.com/eyelock/ynm/pull/64) [`9b38d8f`](https://github.com/eyelock/ynm/commit/9b38d8fd6fe478821446029506eb25323bee8aba) Thanks [@eyelock](https://github.com/eyelock)! - Telemetry to a ynr spool. With no OTLP endpoint set, ynm writes its spans, events and metrics as
  OTLP JSON lines into the folder `YNR_SPOOL` names, or into ynr's laptop spool,
  `~/.local/state/ynr/spool/local` (under `XDG_STATE_HOME` when set), when that folder exists. An
  endpoint still wins. Each command, stdio session and function invocation puts its file on disk
  as it ends, within 2 seconds; files are capped, and what is dropped is counted in
  `ynm.telemetry.spool.dropped` and `ynm.telemetry.spool.errors`. A server started before the spool
  exists looks for it once a minute. A hosted server writes to the spool's `services/ynm` folder
  when its deployment sets `YNR_SPOOL` to it. With neither an endpoint nor a spool, nothing is
  loaded and nothing changes.

### Patch Changes

- Updated dependencies [[`1c2a577`](https://github.com/eyelock/ynm/commit/1c2a577f7a2438f64d8fe388edad96d2696a0495), [`e00db04`](https://github.com/eyelock/ynm/commit/e00db04fff915b30899f688517820b5376e04397), [`9b38d8f`](https://github.com/eyelock/ynm/commit/9b38d8fd6fe478821446029506eb25323bee8aba), [`f97228e`](https://github.com/eyelock/ynm/commit/f97228e80af5d923d538caff445bc757087a711b), [`1cd6046`](https://github.com/eyelock/ynm/commit/1cd604621735f4a8c7e28a6a79e5258a5bcb932a), [`1a3bd91`](https://github.com/eyelock/ynm/commit/1a3bd919f462cfe1492bd9e712c58972116f59fd)]:
  - @ynm/service@0.4.0
  - @ynm/telemetry@0.4.0
  - @ynm/store@0.4.0
  - @ynm/index@0.3.1
  - @ynm/wiki@0.3.1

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
  - @ynm/index@0.3.0
  - @ynm/model@0.3.0
  - @ynm/service@0.3.0
  - @ynm/store@0.3.0
  - @ynm/wiki@0.3.0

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
  - @ynm/index@0.2.0
  - @ynm/model@0.2.0
  - @ynm/service@0.2.0
  - @ynm/store@0.2.0
  - @ynm/wiki@0.2.0

## 0.1.1

### Patch Changes

- Standalone single-executable binaries and a slim bundle replace the Node-dependent tarball;
  two Homebrew formulae (`ynm`, `ynm-slim`); `make` is the developer front door; fixes from the
  documentation pass: `git push` exits 0 after the hook syncs, wiki ingest re-derives summaries,
  working memory defaults its TTL, sync without a remote reports it, input validation exits 2,
  descriptions and defaults everywhere; `ynm client status` detects ynh.
- Updated dependencies []:
  - @ynm/service@0.1.1
  - @ynm/store@0.1.1
  - @ynm/index@0.1.1
  - @ynm/model@0.1.1
  - @ynm/wiki@0.1.1

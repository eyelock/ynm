# @ynm/telemetry

## 0.4.4

### Patch Changes

- [#275](https://github.com/eyelock/ynm/pull/275) [`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41) Thanks [@eyelock](https://github.com/eyelock)! - ynm writes fewer metrics to a ynr spool. A command writes none, except a failure counter that is not zero; a server writes its metrics only when they change, leaving out failure counters at zero, and its full set every 12 hours. Metrics sent to an OTLP endpoint are unchanged. Where `ynr serve` ships the spool, its long-term totals no longer include the duration of ynm commands (ynm [#259](https://github.com/eyelock/ynm/issues/259)).

- [#229](https://github.com/eyelock/ynm/pull/229) [`cfbbe57`](https://github.com/eyelock/ynm/commit/cfbbe577d9dc937e244db8832e20b9448b18e1e7) Thanks [@eyelock](https://github.com/eyelock)! - A remote mount that is not signed in is skipped with a warning, not recorded as a failed call: its span has outcome `skipped`, no error status and a `ynm.warning` attribute, and the read says once that the mount was left out. A timeout, an unreachable store or a tool error stays an error span, now with its reason as the status message (ynm [#228](https://github.com/eyelock/ynm/issues/228)).

- [#291](https://github.com/eyelock/ynm/pull/291) [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c) Thanks [@eyelock](https://github.com/eyelock)! - ynm's spans, logs and metrics carry the session's resource attributes from `YNR_RESOURCE_ATTRIBUTES` (ynr ADR-006), so they can be placed in a session under a vendor CLI that does not pass `OTEL_RESOURCE_ATTRIBUTES` on. `OTEL_RESOURCE_ATTRIBUTES` wins for a key both carry. A server shared by several sessions cannot place its records in them (ynm [#253](https://github.com/eyelock/ynm/issues/253)).

- [#317](https://github.com/eyelock/ynm/pull/317) [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc) Thanks [@eyelock](https://github.com/eyelock)! - With no `ynr serve` running, ynm now keeps its own files in the laptop ynr spool within 256 MiB and 50,000 files, removing the oldest about once an hour (a few times in a row while catching up) and counting each removal in `.ynm.trim`. Create the spool once with `ynr init`, or `mkdir -p -m 700 "${XDG_STATE_HOME:-$HOME/.local/state}/ynr/spool/local"` (ynm [#260](https://github.com/eyelock/ynm/issues/260)).

## 0.4.3

### Patch Changes

- 8fc6cf6: Tighter limits on what leaves your machine and on what an input may cost.
  
  - The check for similar memories after a write now searches only the mount and level written to, so a new personal memory is not sent to a hosted store.
  - A repository's committed files can no longer choose the dream writer, its address or key: `dream.writer`, `dream.openai.baseUrl`, `dream.openai.apiKeyEnv`, `dream.claude.useApiKey` and `dream.hostedJudgePersonal` are ignored in `.ynm/config.json` and in a `config.local.json` that git tracks, whose other `dream` settings are now merged over yours instead of replacing them. A `.env` that git tracks is no longer loaded.
  - A namespace filter is limited to 512 characters and a list of namespaces to 100, and long inputs that were slow to trim or scan are now handled in linear time.
  - A repository's committed files can no longer set `mounts` or `personalStore`, so a mount your team shared through a committed `.ynm/config.json` must move to your own config. `dream.judge` and `dream.typesafe.apiKeyEnv` are ignored there too, and committed `redaction` patterns are added to yours and cannot remove any.
  - Editing a memory in a hosted store (supersede, annotate, forget, pin, clearing a review flag) now needs its mount: `--mount` on the command, `mount` on the MCP tool. `ynm pin` gains `--mount`, and `ynm review clear` now passes it on.

## 0.4.2

### Patch Changes

- [#153](https://github.com/eyelock/ynm/pull/153) [`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326) Thanks [@eyelock](https://github.com/eyelock)! - Every ynm span has a fixed name equal to its `started` event's unit, as ynr conformance rule 5 needs (ynm [#151](https://github.com/eyelock/ynm/issues/151)): `ynm.request`, `ynm.tool`, `ynm.remote`, `ynm.model`, `ynm.dream` and `ynm.dream.pass`, joining `ynm.command` and `ynm.store`. The variable part (HTTP method and route, tool, model provider, dream pass) is in the attributes it already had. Dashboards and queries that match the old names (`POST /mcp`, `tools/call memory_recall`, `model claude-cli`, `dream`, `dream dedupe`) must match the new names and filter on those attributes.

- [#149](https://github.com/eyelock/ynm/pull/149) [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e) Thanks [@eyelock](https://github.com/eyelock)! - `ynr conformance` passes against ynm and runs in CI (ynm [#131](https://github.com/eyelock/ynm/issues/131)). The telemetry registry's manifest is `telemetry/registry/manifest.yaml`, as in ynr, ynh and ynf, and the CLI command and store-call spans are named `ynm.command` and `ynm.store` (the command and the call are the `ynm.command.name` and `ynm.store.operation` attributes), so each matches its `started` event.

## 0.4.1

### Patch Changes

- [#102](https://github.com/eyelock/ynm/pull/102) [`7be4f27`](https://github.com/eyelock/ynm/commit/7be4f275cdb6d0c2189f1b7cdcdb54415899886e) Thanks [@eyelock](https://github.com/eyelock)! - Telemetry runs on OpenTelemetry 3: the API at 1.10, the SDK at 3.0, the OTLP exporters at 0.300, and the ynr spool exporter at 0.3.0. The logs API now comes from `@opentelemetry/api`, so `@opentelemetry/api-logs` is gone. What ynm sends, and where, is unchanged.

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

- [#69](https://github.com/eyelock/ynm/pull/69) [`1cd6046`](https://github.com/eyelock/ynm/commit/1cd604621735f4a8c7e28a6a79e5258a5bcb932a) Thanks [@eyelock](https://github.com/eyelock)! - `ynm telemetry registry --format json` now prints the same shape as the other YN tools: the tool
  and version, the semantic-conventions release, then the attributes, standard attributes, spans,
  events and metrics. The names themselves are unchanged.

# Send telemetry to an OpenTelemetry collector

Goal: see what ynm does, and how long it takes, in your own tracing and metrics backend. ynm
speaks OpenTelemetry (OTLP over HTTP, or OTLP JSON lines into a [ynr](#write-to-a-ynr-spool)
spool folder) and describes its own work: requests, tool calls, commands, store calls and dream
passes, and its calls to a hosted ynm and to models. It never sends memory content.

Telemetry is off until you name an endpoint or a ynr spool is found. With it off, ynm loads none
of the OpenTelemetry SDK, so commands, hooks and servers start and run exactly as they would
without it.

ynm picks where to write once, as it starts, in this order:

1. `OTEL_EXPORTER_OTLP_ENDPOINT` (or a per-signal endpoint) is set: it sends there.
2. Otherwise, `YNR_SPOOL` names a folder, or ynr's laptop spool,
   `$XDG_STATE_HOME/ynr/spool/local` (`~/.local/state/ynr/spool/local` by default), exists: it
   writes there.
3. Otherwise: nothing.

## Turn it on

Set the standard OpenTelemetry endpoint variable wherever ynm runs: a shell, a client's MCP
server settings, the container or the function's environment.

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
ynm recall --text "release gate"
```

Every `ynm` command, `ynm serve` over stdio, `ynm serve --http`, the Docker image and the Lambda
function read it. To try it with a local backend that shows traces, run Jaeger, which takes OTLP
on port 4318 and serves its UI on port 16686:

```bash
docker run -d --name jaeger -p 16686:16686 -p 4318:4318 jaegertracing/jaeger:latest
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
export OTEL_LOGS_EXPORTER=none OTEL_METRICS_EXPORTER=none
ynm status
```

Jaeger keeps traces only, so the last export line turns logs and metrics off. Open
`http://localhost:16686` and pick the `ynm` service. For all three signals, point the endpoint at
an OpenTelemetry Collector instead.

For an agent client that launches ynm over stdio, put the variable in that server's environment,
for example `claude mcp add ynm -e OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 -- ynm serve`.

## Write to a ynr spool

ynr collects the telemetry of the YN* tools from a spool: a folder where each tool writes OTLP
JSON lines, one export per line, and `ynr serve` reads them and ships them on. Writing to disk
instead of a network endpoint means a batch already written survives ynm being killed, and there
is no endpoint to reach.

On a laptop there is nothing to set beyond installing ynr (`brew install eyelock/tap/ynr`) and
creating its spool once. `ynr init` (ynr 0.7.0 or later) creates it, and so does `ynr serve`. Without ynr, make the
folder yourself:

```bash
mkdir -p -m 700 "${XDG_STATE_HOME:-$HOME/.local/state}/ynr/spool/local"
```

From then on, every `ynm` command and server finds `~/.local/state/ynr/spool/local` and writes
there, whether or not `ynr serve` is running:

```bash
ynr init
ynm status
ls ~/.local/state/ynr/spool/local
```

Each process writes its own files, named `ynm-<instance id>-<n>.jsonl`; the one it is still
writing ends `.open.jsonl` and is renamed when the process exits. ynm only writes to the spool. It
never starts `ynr`.

To write somewhere else, set `YNR_SPOOL` to the folder ynm should write in: the folder for ynm's
own files, not the spool's root. ynm creates it if it does not exist. A tool that runs ynm and
gives it a folder of its own, such as ynf for an agent run, sets it for you.

An `OTEL_EXPORTER_OTLP_ENDPOINT` in the environment wins over the spool: if you have one set
globally for other tooling, ynm sends there and the spool receives nothing from it.

A server, `ynm serve` over stdio or HTTP, that starts before the spool exists looks for it again
once a minute and starts writing when it appears. Work already in progress at that moment has no
spans, and a store the server opened before then has no store spans until it restarts. A command
and the Lambda function decide once, as they start.

### What stays on disk

With no `ynr serve` running, nothing ships the spool, so ynm keeps its own files there within a
limit: **256 MiB and 50,000 files** in the folder, plus up to an hour's writing. About once an
hour, or a few times in a row while catching up, a command or server that is writing removes the
oldest of them, and counts each removal in `.ynm.trim` beside them; `ynr doctor` shows the count.
It removes no other tool's files. A file
still open, or left by a killed process, counts towards the limit but is removed only once it has
not been written to for 7 days, so the limit can be passed for a while.

The limit applies only in a folder named `local` or `factory` that is not inside `runs` or
`services`, and not on Windows. ynr's
[spool reference](https://github.com/eyelock/ynr/blob/main/docs/reference/spool.md#the-folder-limit)
has the full rules.

### When hosted

A hosted server writes to a spool when its deployment gives it one: set `YNR_SPOOL` to the
`services/ynm` folder under the spool's root, for example
`YNR_SPOOL=/var/lib/ynr/spool/services/ynm`, on a volume that a `ynr serve` beside the server
also reads. Running that `ynr serve` is the deployment's job; ynm never starts it. Install ynr with
`brew install eyelock/tap/ynr`. A `services/ynm` folder
is not held to the limit above: the `ynr serve` beside the server is what empties it. With no
`YNR_SPOOL` and no endpoint, a hosted server sends nothing, so use an OTLP endpoint if there is no
`ynr` beside it.

## What ynm sends

| Unit of work | Span | Started event | Metric |
|---|---|---|---|
| An HTTP request to `ynm serve --http` or the function | `ynm.request` (server; `http.request.method` is `POST`, `http.route` `/mcp`) | `ynm.request.started` | `ynm.http.request.duration` |
| An MCP tool call | `ynm.tool` (server; `gen_ai.tool.name` is `memory_recall`) | `ynm.tool.started` | `ynm.tool.call.duration` |
| A CLI command | `ynm.command` (`ynm.command.name` is `recall`) | `ynm.command.started` | `ynm.command.duration` |
| A call to a record store | `ynm.store` (client; `ynm.store.operation` is `append`, `scan`, …) | `ynm.store.started` | `ynm.store.operation.duration` |
| A dream run, and each of its passes | `ynm.dream`, `ynm.dream.pass` (`ynm.dream.pass` is `dedupe`, …) | `ynm.dream.started`, `ynm.dream.pass.started` | `ynm.dream.pass.duration` |
| A tool call to a hosted ynm, through a remote mount | `ynm.remote` (client; `gen_ai.tool.name` is `memory_recall`) | `ynm.remote.started` | `ynm.remote.call.duration` |
| A call to a model: the Claude CLI, an OpenAI-compatible endpoint or TypeSafe | `ynm.model` (client; `ynm.model.provider` is `claude-cli`, `openai-compatible` or `typesafe`) | `ynm.model.started` | `ynm.model.call.duration` |

Each unit sends a `started` event as it begins and its span when it ends, so a crash shows as a
start with no finish. Every span ends with `ynm.outcome` (`ok`, `error`, `refused` or `skipped`) and its
status set from it; a failure adds `error.type`, the error's class name. A call to a remote mount
that is not signed in is `skipped`: no error status, and a `ynm.warning` attribute saying to run
`ynm login`. A stored sign-in that the store refuses (expired and not refreshable, or revoked) is not
skipped: it is an `error` span with `error.type` `RemoteSignInRefusedError`. A failed remote call also carries its reason as the status message. A server also forwards
its own stderr lines (the one-line request log and the `[ynm-mcp …]` messages) as log records,
and prints them exactly as before. `ynm hook` sends nothing: it runs on every turn of an agent
session and stays as fast as it was.

Every record carries `service.name` `ynm`, `service.version` and a `service.instance.id` per
process. `OTEL_RESOURCE_ATTRIBUTES` adds to them or overrides them, for example
`OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=staging`.

ynm also merges `YNR_RESOURCE_ATTRIBUTES`, the session's attributes, such as `ynh.session.id`, in
the same format, for a vendor CLI that does not pass `OTEL_RESOURCE_ATTRIBUTES` to the processes
it starts.
For a key both carry, `OTEL_RESOURCE_ATTRIBUTES` wins. A `service.*` key in
`YNR_RESOURCE_ATTRIBUTES` is ignored, as is a pair that cannot be parsed. Unset, nothing changes.

ynm reads it once, as it starts. A shared server, such as `ynm serve --http` serving many
sessions, therefore holds at most one session's values, the ones it was started with: its records
are not placed in the sessions that call it.

To an OTLP endpoint, ynm sends every metric in this table and the failure counters below. To a
ynr spool it writes fewer, because a write stays on disk until something removes it:

- A command (`ynm recall`) writes no metrics, except a failure counter
  (`ynm.telemetry.export.failures`, `ynm.telemetry.spool.dropped` or
  `ynm.telemetry.spool.errors`) that is not zero. Its span already has its duration.
- A server (`ynm serve` over stdio or HTTP, and the Lambda function) writes its metrics only when
  a value changed since its last write, and leaves out failure counters at zero.
- A server also writes its full set, failure counters at zero included, every 12 hours.

So where `ynr serve` runs, its long-term daily totals do not include the duration of ynm
commands. The `ynm.command` spans hold it for as long as records are kept.

`ynm telemetry registry --format json` prints every attribute, event, span and metric with its
meaning, in the same shape as the other YN tools: the tool and its version, the
OpenTelemetry semantic-conventions release it follows, ynm's attributes, the standard attributes
it uses by name, then its spans, events and metrics. A collector can tell which list applies from
`service.name` and `service.version`.

## What it never sends

No memory content of any kind: no record bodies or summaries, no query text, no tool arguments,
no subjects or tags. Spans and events carry ids, counts, sizes, tool names, durations and
outcomes. String values pass through the same redaction patterns that guard distributed writes,
yours as well as the [defaults](../reference/configuration.md#default-redaction-patterns), before
they leave the process.

Namespaces can name a person (`user/<person id>`), so they are left out. Set
`YNM_TELEMETRY_NAMESPACES=1` to add the namespace a store call was limited to, as
`ynm.namespace`; it is never put on a metric.

Telemetry is never written into memory. The store holds the same records with telemetry on as
with it off.

## Join a caller's trace

ynm joins the trace it is given, so its spans appear inside the work that called it:

- A command, or `ynm serve` over stdio, reads `TRACEPARENT` and `TRACESTATE` from its environment.
- `ynm serve --http` and the function read the W3C `traceparent` and `tracestate` request headers.
- A tool call also reads `traceparent` and `tracestate` from the MCP request's `_meta`, which is
  how a client passes trace context over stdio.

With none of these, each request or command starts a trace of its own.

## Pass the trace on

ynm passes its trace on to what it calls, so work it starts appears inside its spans:

- Every process ynm starts gets `TRACEPARENT`, and `TRACESTATE` when there is one, naming the span
  it runs in. That replaces any `TRACEPARENT` ynm itself was given, so the child nests under ynm's
  span rather than beside it. This covers git, the Claude CLI that writes for dream passes, the
  `claude --version` check, and the agent CLIs that `ynm client install` runs. A git hook that
  runs `ynm`, such as the pre-push hook, joins the same trace.
- Every request to a hosted ynm through a remote mount carries the W3C `traceparent` and
  `tracestate` headers, and each tool call carries them in its MCP `_meta` too, so the hosted
  server's spans join the caller's trace.
- Nothing ynm sends to a third party carries the trace: sign-in for a remote mount (`ynm login`),
  token introspection on a hosted server, a token refresh at your identity provider, and requests
  to an OpenAI-compatible endpoint or TypeSafe are sent exactly as they are with telemetry off.

A tool call to a hosted ynm, and each call to a model, is a client span of its own. A git command
is not: it runs inside the store call's span, `ynm.store` with `ynm.store.operation` `sync` or `append`, and is given that
span's trace. The command line of a process ynm starts is never exported.

With telemetry off, nothing changes: a process gets exactly the environment it got before, and a
request carries no trace headers.

## Send audit events too

A hosted server's audit events can go to the collector instead of stdout, a file or S3: set
`YNM_AUDIT` to `{"sink":"otel"}` (see [Audit](operate-a-hosted-store.md#audit)). Each becomes a
`ynm.audit.request` event holding the same metadata, after the redaction patterns run. The person
appears by their handle in `user.name`: their login name at the identity provider, qualified by
its host, such as `idp.example.com/alice`.

- The login name is the token's `preferred_username` (or, from token introspection, `username`).
  Providers such as Keycloak make the token's subject an opaque id, so the login name is what a
  person would recognise.
- A token with no login name falls back to its subject.
- Never a name or an email. A value containing `@` is not used: an email login name falls back to
  the subject, and when the subject is an email too, the event has no `user.name`.

Only the handle reads the login name. Which person a token is, the author recorded on memories,
and the stdout, file and S3 audit events still come from the token's issuer and subject alone, so
a person who changes their login name stays the same person. The `otel` sink needs telemetry on,
and audit stays off, with a message on stderr, if it is not.

## Settings

ynm honours the standard OpenTelemetry variables:

| Variable | Effect |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Turns telemetry on and sends every signal to `<endpoint>/v1/traces`, `/v1/logs` and `/v1/metrics` |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `…_LOGS_ENDPOINT`, `…_METRICS_ENDPOINT` | One signal's full URL; set alone, it turns on that signal only |
| `OTEL_EXPORTER_OTLP_PROTOCOL` (and per signal) | `http/protobuf` (default) or `http/json`. `grpc` is not supported: with only `grpc` asked for, telemetry stays off and says so on stderr |
| `OTEL_EXPORTER_OTLP_HEADERS` (and per signal) | Headers sent with each export, such as an API key for a hosted backend |
| `OTEL_EXPORTER_OTLP_TIMEOUT` | How long one export may take, retries included. Default 10 seconds; a command and a stdio server use at most 2 |
| `OTEL_TRACES_EXPORTER`, `OTEL_LOGS_EXPORTER`, `OTEL_METRICS_EXPORTER` | `none` turns that signal off |
| `OTEL_METRIC_EXPORT_INTERVAL` | Milliseconds between metric exports in a long-running server. Default 60000 |
| `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_SERVICE_NAME` | Resource attributes, which win over ynm's own |
| `OTEL_SDK_DISABLED` | `true` turns telemetry off whatever else is set |
| `TRACEPARENT`, `TRACESTATE` | The trace a command or stdio server joins. ynm sets them for each process it starts (see [Pass the trace on](#pass-the-trace-on)) |

And ynr's:

| Variable | Effect |
|---|---|
| `YNR_SPOOL` | The folder to write OTLP JSON lines in, when no OTLP endpoint is set. Created if missing |
| `YNR_RESOURCE_ATTRIBUTES` | The session's resource attributes, merged under `OTEL_RESOURCE_ATTRIBUTES`. Does not turn telemetry on |
| `XDG_STATE_HOME` | Where ynr's laptop spool lives: ynm writes to `$XDG_STATE_HOME/ynr/spool/local` when it exists and nothing else is set. Default `~/.local/state` |

These and `YNM_TELEMETRY_NAMESPACES` are also in the
[configuration reference](../reference/configuration.md#telemetry).

## It never gets in the way

Spans and logs are sent in batches about once a second, from the background. A command that has
finished waits for its last batch for at most 2 seconds, even when the collector is down, and its
output and exit code are the same as without telemetry. A function sends what an invocation
buffered before it returns, within what is left of its time and never more than 2 seconds. Exports
that fail are dropped and counted in the `ynm.telemetry.export.failures` metric; they are never
retried past their timeout or reported as errors.

Writing to a spool is the same. Batches are written about once a second, and each command, stdio
session and function invocation flushes its file to disk as it ends, giving up after 2 seconds on
a slow disk. Each process's files are capped (8 MiB a file, 64 MiB in all). At that cap, in a
folder held to [the limit below](#what-stays-on-disk), the process removes its own oldest closed
file and counts it in `.ynm.trim`. Where it cannot (in any other folder, for one), and when the folder
cannot be written at all, records are dropped and counted in `ynm.telemetry.spool.dropped`;
failed writes are also counted in `ynm.telemetry.spool.errors`. ynm carries on with its output and
exit code unchanged.

## Turn it off

Unset `OTEL_EXPORTER_OTLP_ENDPOINT` (and any per-signal endpoint) and `YNR_SPOOL`, or set
`OTEL_SDK_DISABLED=true`, which also keeps ynm from writing to a laptop spool.

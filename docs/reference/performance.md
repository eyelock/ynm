# Performance

What ynm's commands, hooks and MCP server cost, measured so that the next release can be
compared with this one ([ynm #258](https://github.com/eyelock/ynm/issues/258)).

## Method

[`scripts/perf.mjs`](https://github.com/eyelock/ynm/blob/develop/scripts/perf.mjs) builds
throwaway stores in a temporary folder and times commands against a copy of them for each binary.
`HOME`, `YNM_HOME`, `XDG_STATE_HOME` and `TMPDIR` all point into that folder, as does `YNR_SPOOL`
in the telemetry runs that set it, and the only remote is a bare repository in it, so nothing
reaches the network or a real store.

```bash
make build
node scripts/perf.mjs --bin release=<released ynm> --bin develop=<develop ynm> --runs 9
```

For the figures below, the develop binary was built with
`make release-standalone OS=darwin ARCH=arm64 VERSION=0.6.5`.

- Binaries are run in turn, so a change in the machine's load falls on both.
- **Warm** is the median of the runs after the first (9 runs; 3 for a recall with no index).
  **Cold** is the first run of a freshly copied binary, and a recall with the search index
  removed. The operating system's file cache is not dropped.
- Git processes are counted in one extra run of each case, which is not timed.
- The stores are filled with the eval corpus generator (`packages/evals`), with fixed seeds.

## What was measured

| | |
|---|---|
| Date | 2026-12-24 |
| Binaries | 0.6.5 (the released `darwin_arm64` binary) and `develop` 1172736 |
| Machine | Apple M2, 8 CPUs, 16 GB, macOS, in use (load average 5 to 7) |
| Project store | 4,300 records over 96 shards, with a `file` remote |
| Personal store | 1,600 records over 48 shards |
| Git | 192 note refs in the project repository (96 shards and their remote-tracking refs) |

The store sizes are those of a busy store in daily use. The two binaries do not differ by more
than the noise in any case below.

## Commands

Times are warm medians, 0.6.5 then `develop`.

| Command | 0.6.5 | develop | `git` processes |
|---|---|---|---|
| `ynm --version` | **132 ms** | **134 ms** | none |
| `ynm --help` | 139 ms | 141 ms | none |
| first run of a freshly copied binary | 1.0 to 1.3 s | 1.0 to 1.1 s | none |
| `ynm status` | 231 ms | 233 ms | 10 |
| `ynm recall` | 224 ms | 226 ms | 8 |
| `ynm recall`, search index removed | 497 ms | 499 ms | 14 |
| `ynm context` | 218 ms | 224 ms | 8 |
| `ynm session start` | 209 ms | 212 ms | 8 |
| `ynm remember` | 307 ms | 313 ms | 17 |
| `ynm sync`, nothing to send | 0.59 s | 0.65 s | 27 |
| `ynm sync`, one new memory | **1.69 s** | **1.69 s** | 126 |

## Hooks

| Hook | 0.6.5 | develop | `git` processes |
|---|---|---|---|
| `ynm hook session-start` | 212 ms | 216 ms | 8 |
| `ynm hook prompt` | **117 ms** | **120 ms** | none |
| `ynm hook stop` (later turns) | **124 ms** | **125 ms** | none |
| `ynm hook stop` (first in five minutes for a session) | 200 ms | 205 ms | |

A client runs the prompt and stop hooks on every turn.

## MCP server

Time from starting `ynm serve` (stdio) to each answer.

| Answer | 0.6.5 | develop |
|---|---|---|
| `initialize` | 192 ms | 194 ms |
| `tools/list` | 195 ms | 197 ms |
| first `memory_recall` | 229 ms | 232 ms |

## Telemetry

Time with telemetry off (`OTEL_SDK_DISABLED=true`) and writing to a spool (`YNR_SPOOL`), in turn.

| Case | 0.6.5 off / spool | develop off / spool | Written per run |
|---|---|---|---|
| `ynm --version` | 124 / 124 ms | 132 / 129 ms | nothing |
| `ynm status` | 232 / 250 ms | 234 / 252 ms | 3.6 kB |
| `ynm recall` | 226 / 247 ms | 226 / 246 ms | 3.6 kB |
| `ynm remember` | 307 / 325 ms | 309 / 329 ms | 5.5 kB |
| `ynm sync`, nothing to send | 485 / 505 ms | 492 / 507 ms | 7.1 kB |
| `ynm sync`, one new memory | 1438 / 1470 ms | 1441 / 1468 ms | 7.4 kB |
| `ynm hook session-start` | 199 / 198 ms | 211 / 211 ms | nothing |
| `ynm serve`, until it exits | 238 / 256 ms | 234 / 251 ms | 4.1 kB |

Writing to the spool adds 15 to 32 ms to a command that sends telemetry. Hooks send none.

The `sync` rows are from a later pass of their own (`--only sync --runs 15`, load average 5 to 6),
so their times with telemetry off are lower than those under [Commands](#commands). Compare them
with each other, not across the tables.

## Where the time goes

Two cases were slow when measured. Both are since fixed.

- **Start-up of the released binary** ([ynm #277](https://github.com/eyelock/ynm/issues/277)), since
  fixed. As measured above, the release's entry imported every command and oclif before it looked
  for a hook, and the binary was built with `useCodeCache` off. The entry now loads the commands
  only when the call is not a hook, and binaries built for the build machine's own platform
  (`darwin_arm64` and `linux_amd64`) carry V8's code cache; `darwin_amd64` and `linux_arm64` do
  not, because a code cache made on one platform is not safe to load on another. Measured on
  2026-12-26 on the same machine and store sizes (15 warm runs), with load average 11 to 15:

  | Case | without | with |
  |---|---|---|
  | `ynm --version` | 151 ms | 126 ms |
  | `ynm hook prompt` | 178 ms | 51 ms |
  | `ynm hook stop` (later turns) | 180 ms | 50 ms |
  | `ynm hook session-start` | 331 ms | 235 ms |
  | `ynm status` | 423 ms | 380 ms |
  | `ynm serve`, to `initialize` | 257 ms | 228 ms |

  Both are `darwin_arm64` binaries built from `develop` ab85152, without and with the fix. The
  machine was busier than for the tables above, so compare the two columns with each other.
- **`sync` with something to send** ([ynm #278](https://github.com/eyelock/ynm/issues/278)), since
  fixed. As measured above, `sync` recorded what the remote holds after a push with one
  `git update-ref` process for every ref it named, changed or not: 96 processes for 96 shards,
  about 10 ms each, in a sync that sends one memory. It now records the changed refs in one
  process. Measured on 2026-12-25 on the same machine and store sizes (7 warm runs), a sync that
  sends one memory takes 31 `git` processes rather than 126, and 0.70 s rather than 1.63 s. Both
  are `develop` 27ae145 run from a checkout with `node`, without and with the fix, so compare them
  with each other and not with the tables above.
  With nothing to send, the sync still takes 27 `git` processes, 14 of them `for-each-ref` at
  about 14 ms each.

The rest is not slow. `status`, `recall` and `context` are start-up and 8 to 10 `git` processes
of about 9 ms each. The first run of a new binary is the operating system checking it, once for
each install.

Not measured: a remote reached over a network, a store mounted from a hosted service, models
(`dream`, `--rerank`), Linux, and Intel Macs.

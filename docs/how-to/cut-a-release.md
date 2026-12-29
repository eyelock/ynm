# Releasing ynm

Releases follow Gitflow (CONTRIBUTING.md, "Branches and pull requests"): changes land on
`develop` through feature pull requests, and a release branch carries them to `main`.

1. Land changesets on `develop` with the features (`make changeset` for each user-visible
   change).
2. Cut `release/vX.Y.Z` from `develop`. On it, `make version` bumps package versions and
   CHANGELOGs from the changesets. Then run `make gen`, which carries the new version into the generated
   files (the ynh `plugin.json` among them); the drift test fails the branch without it. Commit.
3. Freeze the evals for the version on the same branch with one command, `make freeze` (`V=<v>`
   overrides the version, which defaults to the one `make version` set). It needs:
   - the `claude` CLI on your `PATH`: the tier 2 reflect-verify suite and the tier 3 answering use
     it as the writer and skip without one (`YNM_EVAL_CLAUDE_CLI=1`; no other tier 2 suite calls the
     writer);
   - `TYPESAFE_API_KEY` in the environment or in `~/.ynm/env` (the eval code reads that file at
     run time, never overriding the environment): the calibrated judge needs it, together with
     `YNM_EVAL_CALIBRATED=1`. A variable that is set but empty is not replaced by the file's value,
     so `make freeze` stops before running any suite;
   - tokens to spend: the tier 2 suites call paid models, capped by `YNM_EVAL_TOKEN_BUDGET`.

   `make freeze` builds the packages first (a fresh worktree needs `pnpm install` and then the
   build, or the bench fails to resolve `@ynm/store`), sets the `YNM_EVAL_*` variables itself, then
   runs, in order:
   1. `make bench-large` with `YNM_BASELINE_VERSION=<v> YNM_WRITE_BASELINE=1` (the `@100000`
      timings; without them the gate fails on missing keys);
   2. the tier 1 quality suites (`src/tier1/retrieval`, `src/tier1/semantics`), writing the baseline;
   3. the tier 2 suites that record frozen keys (`consolidation`, `rerank`, `faithfulness`,
      `cleanup`), writing the baseline;
   4. `pnpm bench:public` for the tier 3 reports (`packages/evals/reports/<v>/`), with
      `YNM_BENCH_ANSWER=1 YNM_EVAL_CALIBRATED=1 YNM_EVAL_CLAUDE_CLI=1` and the same
      `YNM_BASELINE_VERSION`, so each report has an `answering` block and the calibrated judge, as
      the previous release's do (a plain `make bench-public` has neither);
   5. `biome format --write` over `packages/evals/baselines` and `packages/evals/reports`, because
      the generated JSON otherwise fails `make check`;
   6. `make gate M=M6` (step 4).

   Commit the baseline and reports. It refuses to start without the key or the `claude` CLI,
   since a freeze made without them is missing the tier 2 keys.
4. `make gate M=M6` must be green (`make freeze` has already run it). Its release check builds the slim tarball and this machine's
   standalone binary and runs both (below). It also compares the new baseline and benchmark
   reports with the previous release's: a metric that dropped by more than its suite's
   tolerance, a timing more than 3x slower, a benchmark score that fell, or a benchmark whose two reports were run differently (a different dataset, case count, k or answering model, reported as `<dataset>:setup`) fails the gate. Fix
   the regression; if it is a deliberate trade-off, record it in
   `packages/evals/baselines/<v>.accepted.json` as `{ "<key>": "<reason>" }`, which the release
   pull request then shows for review. The same gate runs as the `release gate` check on every
   pull request into `main`.

   **When only timings fail.** A timing measured on a busy machine can be more than 3x slower with
   no change to the code. It is machine noise, not a regression, when every failure is a timing
   (`<name>@<size>` with a p95 in ms), no metric or benchmark failed, and the machine was busy (other builds or
   evals running). Do not accept it. On a quiet machine, re-run only the
   timing benchmark, writing the version's baseline, then the gate:

   ```bash
   YNM_BASELINE_VERSION=<v> YNM_WRITE_BASELINE=1 make bench-large
   make gate M=M6
   ```

   This is `make freeze`'s own first step. It re-measures every timing at every size (`@1000`,
   `@10000` and `@100000`) and overwrites each key in `packages/evals/baselines/<v>.json`, so no number
   from the busy run is left beside the new ones. Do not use `make bench` for this: it skips the
   `@100000` sizes, which then keep the busy run's numbers. If the gate still fails on a quiet
   machine, it is a regression: fix it, or accept it as above. Commit the new baseline.

   > **Note**: this is how the v0.6.4 freeze passed ([ynm #210](https://github.com/eyelock/ynm/pull/210)):
   > `remember@10000` p95 rose from 103.89 to 561.98 ms on a busy machine, then measured 101.89 ms on a
   > quiet one, and the gate passed with no `0.6.4.accepted.json`.
5. Open a pull request from `release/vX.Y.Z` into `main`; merge it with a true merge (not
   squash) once CI is green. GitHub deletes `release/vX.Y.Z` when that pull request merges
   (delete-on-merge). `develop` must then get the version bump and frozen evals too (the
   mandatory back-merge), through a temporary branch cut from `main`:

   ```bash
   git fetch origin
   git switch -c chore/back-merge-vX.Y.Z origin/main
   git push -u origin chore/back-merge-vX.Y.Z
   ```

   Open a pull request from `chore/back-merge-vX.Y.Z` into `develop` and merge it with a merge
   commit; it is deleted on merge, which is what you want. **Never open a pull request with
   `main` itself as the head**: merging it deletes `main` (this happened on 2026-10-08; the
   ruleset "Never Delete Main or Develop" now blocks it). Alternatively, open the back-merge
   pull request from `release/vX.Y.Z` into `develop` before merging the release pull request,
   so the branch is still there; merge the release pull request first, then the back-merge.
6. Tag `v<version>` on `main` and push the tag. The `release` workflow then:
   - `verify`: re-runs build, check, typecheck, tests and the M6 gate;
   - `build`: on `macos-26` (both darwin targets) and `ubuntu-24.04` (both linux targets),
     builds the four standalone binaries;
   - `smoke-binaries`: runs each binary on a runner of its own OS and architecture
     (`macos-26`, `macos-26-intel`, `ubuntu-24.04`, `ubuntu-24.04-arm`);
   - `release`: builds and smoke-tests the slim tarball and the Lambda package, writes
     `manifest.json` and `checksums.txt`, attests their build provenance, and attaches them with
     every tarball and the zip to a GitHub release;
   - `homebrew`: renders `Formula/ynm.rb` and `Formula/ynm-slim.rb` from the manifest and pushes
     them to `github.com/eyelock/homebrew-tap`, next to `ynh`;
   - `docker`: runs the image and checks `/health`, then pushes `ghcr.io/eyelock/ynm:<version>`
     and `:latest` (linux/amd64 and arm64) with an SBOM and a provenance attestation.

   Only a `v*` tag created by a repository admin starts this: the "Release Tags" ruleset in
   `infra/github/branches.tf` blocks everyone else from creating, moving or deleting one.

## What a release contains

| Asset | Contents | Built by |
|---|---|---|
| `ynm_<v>_darwin_arm64.tar.gz`, `_darwin_amd64`, `_linux_arm64`, `_linux_amd64` | `ynm` (Node single-executable with the bundle inside), `LICENSE`, `README.md` | `scripts/release/build-standalone.mjs` |
| `ynm_<v>_slim.tar.gz` | `ynm.mjs` (the bundle), `bin/ynm` (a launcher that requires Node 22.13 or later), `LICENSE`, `README.md` | `scripts/release/build-slim.mjs` |
| `ynm_<v>_lambda.zip` | `index.mjs`, the MCP server bundled for AWS Lambda (Node.js 24 runtime, arm64 or x86_64), exporting `handler`; see [Host ynm on AWS Lambda](host-on-aws-lambda.md) | `scripts/release/build-lambda.mjs` |
| `manifest.json` | Each asset's file name, kind, os, arch, SHA-256 and size; the formulae are rendered from it | `scripts/release/manifest.mjs` |
| `checksums.txt` | SHA-256 of every tarball and the zip, in `sha256sum` format | `scripts/release/manifest.mjs` |

The formulae: `ynm` (the standalone binaries, per-platform `on_macos` / `on_linux` blocks in the
shape goreleaser writes for `ynh`, `depends_on "git"` only) and `ynm-slim` (the slim tarball,
`depends_on "git"` and `"node"`, launcher pinned to Homebrew's node). They conflict with each
other because both install `ynm`. `ynm serve` is the MCP server, so either formula covers the
CLI, the stdio server clients launch, and the hosted service. How users choose between them is
in [Install ynm](install.md).

## How the artefacts are built

- `scripts/release/bundle.mjs` bundles the CLI and the MCP server with esbuild into
  `dist-release/ynm.mjs` (ESM) and `ynm.cjs` (CommonJS). The guidance markdown is embedded with
  the text loader; oclif is given an in-memory `package.json` and the explicit command map
  (`packages/cli/src/commands/index.ts`), so the bundle reads nothing from disk. A new command
  goes into that map; a test fails when a command file is missing from it.
- `scripts/release/build-standalone.mjs` makes a SEA blob from `ynm.cjs` with the running Node,
  extracts `node` from the official tarball for the target, injects the blob with `postject`
  and, for darwin, signs it ad hoc with `codesign`. The blob must be made by the same Node
  version it is injected into, so `.nvmrc` pins an exact version and the script refuses
  anything else. `scripts/release/fetch-node.mjs` downloads the tarball from nodejs.org and
  verifies it against `SHASUMS256.txt`.
- Only a runner's native binary can be executed. The other architecture on each runner
  (darwin/amd64, linux/arm64) is checked for the injected blob (the SEA fuse is flipped) but not
  run before release.
- `scripts/release/smoke.mjs <version> <command...>` runs `--version`, `--help`,
  `serve --help`, an `init --personal` / `remember` / `recall` round trip in a throwaway
  `YNM_HOME`, and one MCP prompt over stdio, against any build.
- `scripts/release/build-lambda.mjs` bundles `packages/mcp/src/lambda.ts` with esbuild for Node
  24 as one ESM file, `index.mjs`, embedding the guidance as the CLI bundle does, and zips it.
  It is plain JavaScript (`node:sqlite` is part of the runtime), so one zip serves both Lambda
  architectures. `scripts/release/smoke-lambda.mjs <zip>` unpacks it, imports `index.mjs` and
  calls `handler` with a scheduled health event, `GET /health`, an unauthenticated request (401),
  an MCP `initialize` and a prompt, against a throwaway sqlite store.

## Build the artefacts locally

With the Node version in `.nvmrc` active:

```bash
make release-slim          # dist-release/ynm_<v>_slim.tar.gz, smoke-tested through node
make lambda                # dist/lambda.zip, the Lambda package, smoke-tested by calling handler
make release-standalone    # this machine's ynm_<v>_<os>_<arch>.tar.gz, smoke-tested
make release-manifest      # dist-release/manifest.json with every asset's sha256
make release-notes         # dist-release/RELEASE_NOTES.md from the changeset CHANGELOG
```

Each target wraps a script under `scripts/release/` (`build-slim.mjs`, `fetch-node.mjs`,
`build-standalone.mjs`, `smoke.mjs`, `build-lambda.mjs`, `smoke-lambda.mjs`, `manifest.mjs`);
the workflow calls the same scripts. The workflow names the zip `ynm_<v>_lambda.zip`
(`build-lambda.mjs --out`).

`formula.mjs` needs all four standalone targets in the manifest (the gate fills the missing
ones with placeholders to exercise it):
`node scripts/release/formula.mjs dist-release/manifest.json ynm` and `... ynm-slim`. Linux
targets can be built on macOS too; darwin targets need macOS for `codesign`.

## Secrets

`RELEASE_TOKEN` in the ynm repository must be a token with write access to
`eyelock/homebrew-tap` (the same convention ynh uses). No secret is needed to install: every job that installs uses
the workflow's own `GITHUB_TOKEN` (with `packages: read`) to read `@eyelock/otel-spool-exporter`
from GitHub Packages, and the image build gets it as a build secret. `GITHUB_TOKEN` also covers
the release and pushing the image.

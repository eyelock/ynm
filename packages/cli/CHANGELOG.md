# @ynm/cli

## 0.8.1

### Patch Changes

- [#352](https://github.com/eyelock/ynm/pull/352) [`ae8d6bb`](https://github.com/eyelock/ynm/commit/ae8d6bbd399a72e5b355ef02e694c3fc87278e21) Thanks [@eyelock](https://github.com/eyelock)! - Seats or sessions that start together no longer begin with no memory while the index is being
  built or updated. An opening of the index waits up to 5 seconds for another process; a read that
  still cannot update or open it reads the store. If the store cannot be opened or read, the
  session-start block says so in one line.
- Updated dependencies [[`ae8d6bb`](https://github.com/eyelock/ynm/commit/ae8d6bbd399a72e5b355ef02e694c3fc87278e21)]:
  - @ynm/index@0.3.13
  - @ynm/service@0.8.1
  - @ynm/mcp@0.5.3

## 0.8.0

### Minor Changes

- [#341](https://github.com/eyelock/ynm/pull/341) [`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54) Thanks [@eyelock](https://github.com/eyelock)! - `ynm move <from> <to>` renames a namespace, and everything under it, in the personal and project
  stores, keeping ids, history, pins and links; a brief
  and the owner's corrections to it go with their namespace. It is a dry run without `--yes`, refuses a name that
  already has notes unless given `--merge`, and is safe to run twice.

- [#342](https://github.com/eyelock/ynm/pull/342) [`af35ea8`](https://github.com/eyelock/ynm/commit/af35ea806c8569ec108091146e97f7f21c933f11) Thanks [@eyelock](https://github.com/eyelock)! - Session settings: `YNM_NAMESPACE` says where a note with no namespace is saved and
  `YNM_CONTEXT_NAMESPACES` what loads when none is named. `ynm client install claude-code|ynh`
  writes them with `--save-namespace` and `--load-namespace`. A ynh install writes nothing and fails when the
  settings are not sure to reach ynm on one of the harness's ynm hook lines.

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

### Patch Changes

- Updated dependencies [[`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54), [`af35ea8`](https://github.com/eyelock/ynm/commit/af35ea806c8569ec108091146e97f7f21c933f11), [`bb0bb98`](https://github.com/eyelock/ynm/commit/bb0bb986f116b1557815f36c405f561104bf8c3d)]:
  - @ynm/service@0.8.0
  - @ynm/store@0.5.0
  - @ynm/model@0.4.0
  - @ynm/mcp@0.5.2
  - @ynm/index@0.3.12
  - @ynm/wiki@0.3.12
  - @ynm/models@0.4.7

## 0.7.1

### Patch Changes

- [#340](https://github.com/eyelock/ynm/pull/340) [`c13a774`](https://github.com/eyelock/ynm/commit/c13a774fa548c6fabc088ecfdf7299180dd282ea) Thanks [@eyelock](https://github.com/eyelock)! - `ynm client install` keeps a hook you have changed. It looked for its exact line, so after you added `--namespace` to `ynm hook session-start` it added the plain one back beside it and everything loaded again. Now any `ynm hook <event>` already there counts as present, in the Claude Code settings file or ynh harness being written. A Claude Code project install also looks in the team's and your user settings, and adds no hook they already run; a `--scope user` install does not look at project settings. Affects anyone who changed a hook and ran `ynm client install` (or `ynm init`) again: remove the extra plain hook by hand, as ynm does not remove it.
- Updated dependencies [[`c13a774`](https://github.com/eyelock/ynm/commit/c13a774fa548c6fabc088ecfdf7299180dd282ea)]:
  - @ynm/service@0.7.1
  - @ynm/mcp@0.5.1

## 0.7.0

### Minor Changes

- [#224](https://github.com/eyelock/ynm/pull/224) [`853a1f6`](https://github.com/eyelock/ynm/commit/853a1f6e0a6474b78fb1bd64c820ef3f0ffd7ddb) Thanks [@eyelock](https://github.com/eyelock)! - `ynm init` no longer leaves a repository's own pre-push hook alone and ynm's check out: when a pre-push hook already exists (a plain hook, lefthook, husky's generated shim, or a `core.hooksPath` directory), init chains to it. The existing hook runs first, kept beside ynm's as `pre-push.ynm-prev`; if it fails the push stops and ynm's check does not run; then `ynm sync --quiet` runs. `git status --porcelain` is unchanged, so a hook that is tracked, or in an un-ignored directory inside the work tree, is still left alone with a note (part 3 of ynm [#128](https://github.com/eyelock/ynm/issues/128)).

- [#183](https://github.com/eyelock/ynm/pull/183) [`4818593`](https://github.com/eyelock/ynm/commit/481859379920c2079c7c1bc40b44abd1d5cbfa0d) Thanks [@eyelock](https://github.com/eyelock)! - A loopback `ynm serve --http` with no authentication configured now requires a local token, as ADR-017 decides: 32 random bytes generated on first start into `serve-token` in the ynm home (mode 600). A request without it is refused, `/health` reports `auth: local-token`, and `ynm client install <client> --http <loopback url> --scope user` reads the token itself. The start-up line names the token file and never prints the token, and with `--scope project` (the default) and no `--token` the install is refused, so the token is never written into a file in the work tree. `--no-auth` still serves without authentication (ynm [#179](https://github.com/eyelock/ynm/issues/179)).

### Patch Changes

- [#266](https://github.com/eyelock/ynm/pull/266) [`79e13f7`](https://github.com/eyelock/ynm/commit/79e13f79d012c9a0b28a0e32ec5faecb5a9d08da) Thanks [@eyelock](https://github.com/eyelock)! - A namespace listed in `dream.brief.trigger.namespaces` is briefed by itself: the Stop hook starts
  `ynm dream --auto` in the background after 20 new memories, or 14 days with at least one new. Both
  numbers are config. `ynm status` shows when each was last briefed and whether that failed. Off by
  default. A committed file, such as a repository's `.ynm/config.json`, cannot turn it on or off.

- [#293](https://github.com/eyelock/ynm/pull/293) [`a98a38d`](https://github.com/eyelock/ynm/commit/a98a38de99d5aee908b949b9362fd53bbbddac61) Thanks [@eyelock](https://github.com/eyelock)! - With `dream.share.consent` (off by default), each namespace whose memories led to a share
  candidate is asked for a yes or no, with `ynm consent` or the `memory_consent` tool. The review
  queue shows how many said what, never which. A no, or 30 days without an answer, withdraws that
  namespace's memories.

- [#270](https://github.com/eyelock/ynm/pull/270) [`e55edce`](https://github.com/eyelock/ynm/commit/e55edced9b8ee194fc5f195c529e504ed7bc90d7) Thanks [@eyelock](https://github.com/eyelock)! - `ynm dream` can propose an idea held in several namespaces of one store as one shared memory. The
  `share` pass is off until `dream.share.enabled` is set. It puts a personal candidate, in neutral
  words and with the number of namespaces, in the review queue. It needs a Writer.

- [#294](https://github.com/eyelock/ynm/pull/294) [`9715c45`](https://github.com/eyelock/ynm/commit/9715c45d0910095f7d41c57e6a6390a2390c88f9) Thanks [@eyelock](https://github.com/eyelock)! - `ynm review` and the new `memory_review` tool approve or reject a proposed shared memory. Approval
  writes one shared memory with no link back to the personal ones, which are marked as covered by
  it and no longer enter a brief. One changed since it was proposed is not covered, and can be
  proposed again. A rejection takes a reason.

- [#290](https://github.com/eyelock/ynm/pull/290) [`504da46`](https://github.com/eyelock/ynm/commit/504da46c342b332c4e366e75c5deb4aab620bedc) Thanks [@eyelock](https://github.com/eyelock)! - The released binary starts faster. A hook now runs without loading the command-line framework and
  commands first, and binaries built for the build machine's own platform (darwin/arm64 and
  linux/amd64) ship V8's code cache.

- [#275](https://github.com/eyelock/ynm/pull/275) [`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41) Thanks [@eyelock](https://github.com/eyelock)! - ynm writes fewer metrics to a ynr spool. A command writes none, except a failure counter that is not zero; a server writes its metrics only when they change, leaving out failure counters at zero, and its full set every 12 hours. Metrics sent to an OTLP endpoint are unchanged. Where `ynr serve` ships the spool, its long-term totals no longer include the duration of ynm commands (ynm [#259](https://github.com/eyelock/ynm/issues/259)).

- [#318](https://github.com/eyelock/ynm/pull/318) [`1b5556d`](https://github.com/eyelock/ynm/commit/1b5556dd675fec7c4ad744387ee324b5950b9832) Thanks [@eyelock](https://github.com/eyelock)! - Local clients no longer offer `memory_people` actions that always failed (ynm [#288](https://github.com/eyelock/ynm/issues/288)). Over stdio, where nobody is signed in, `ynm serve` leaves `memory_people` out. The Pi extension offers `whoami` alone: run `ynm client install pi` again to get it. A hosted server is unchanged.

- [#312](https://github.com/eyelock/ynm/pull/312) [`47a7cdd`](https://github.com/eyelock/ynm/commit/47a7cdd83ca2ba986b44d2b7daff7a195ce88df6) Thanks [@eyelock](https://github.com/eyelock)! - A namespace filter is case-sensitive in the SQLite index too: `ORG/X` no longer returns the children of `org/x`, which matches the memory index and the record log (ynm [#299](https://github.com/eyelock/ynm/issues/299)).

- [#291](https://github.com/eyelock/ynm/pull/291) [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c) Thanks [@eyelock](https://github.com/eyelock)! - ynm's spans, logs and metrics carry the session's resource attributes from `YNR_RESOURCE_ATTRIBUTES` (ynr ADR-006), so they can be placed in a session under a vendor CLI that does not pass `OTEL_RESOURCE_ATTRIBUTES` on. `OTEL_RESOURCE_ATTRIBUTES` wins for a key both carry. A server shared by several sessions cannot place its records in them (ynm [#253](https://github.com/eyelock/ynm/issues/253)).

- [#317](https://github.com/eyelock/ynm/pull/317) [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc) Thanks [@eyelock](https://github.com/eyelock)! - With no `ynr serve` running, ynm now keeps its own files in the laptop ynr spool within 256 MiB and 50,000 files, removing the oldest about once an hour (a few times in a row while catching up) and counting each removal in `.ynm.trim`. Create the spool once with `ynr init`, or `mkdir -p -m 700 "${XDG_STATE_HOME:-$HOME/.local/state}/ynr/spool/local"` (ynm [#260](https://github.com/eyelock/ynm/issues/260)).

- [#281](https://github.com/eyelock/ynm/pull/281) [`cce94eb`](https://github.com/eyelock/ynm/commit/cce94ebec1d04cdb87856b69240a5715989f8780) Thanks [@eyelock](https://github.com/eyelock)! - `sync` records what it pushed with one `git update-ref` process in all, not one for each shard, and leaves refs that have not changed alone.
- Updated dependencies [[`30b4616`](https://github.com/eyelock/ynm/commit/30b4616107c16886df992b6fa69a043df1b017ec), [`853a1f6`](https://github.com/eyelock/ynm/commit/853a1f6e0a6474b78fb1bd64c820ef3f0ffd7ddb), [`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41), [`1b5556d`](https://github.com/eyelock/ynm/commit/1b5556dd675fec7c4ad744387ee324b5950b9832), [`4818593`](https://github.com/eyelock/ynm/commit/481859379920c2079c7c1bc40b44abd1d5cbfa0d), [`47a7cdd`](https://github.com/eyelock/ynm/commit/47a7cdd83ca2ba986b44d2b7daff7a195ce88df6), [`4633413`](https://github.com/eyelock/ynm/commit/463341312f7e95240157c23ae7cc788f2c4b0acc), [`cfbbe57`](https://github.com/eyelock/ynm/commit/cfbbe577d9dc937e244db8832e20b9448b18e1e7), [`ef0c400`](https://github.com/eyelock/ynm/commit/ef0c400e063f474deb2fdcc6cb264d39a55d00b1), [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c), [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc), [`cce94eb`](https://github.com/eyelock/ynm/commit/cce94ebec1d04cdb87856b69240a5715989f8780)]:
  - @ynm/service@0.7.0
  - @ynm/telemetry@0.4.4
  - @ynm/mcp@0.5.0
  - @ynm/index@0.3.11
  - @ynm/store@0.4.10
  - @ynm/models@0.4.6
  - @ynm/wiki@0.3.11

## 0.6.8

### Patch Changes

- Updated dependencies [[`d3f2200`](https://github.com/eyelock/ynm/commit/d3f2200d0e1e617badebc71dd393cc19cdf70011), [`1a7d785`](https://github.com/eyelock/ynm/commit/1a7d78578093cbcb5d5a66446aabdd8837cd580b)]:
  - @ynm/service@0.6.6
  - @ynm/mcp@0.4.11

## 0.6.7

### Patch Changes

- Pi extension: `memory_context` with a size, `memory_brief`, `memory_session`, `memory_people` and `memory_sync` with `dryRun: false` no longer fail on arguments the CLI refuses (ynm [#285](https://github.com/eyelock/ynm/issues/285)). `ynm sync` takes `--no-dry-run`. Run `ynm client install pi` again to get the fixed extension.

- `ynm brief list|remove|rewrite` and the `memory_brief` tool show a namespace's brief with each item's sources and correct it, with a reason. A later dream does not write a corrected item back unless a newer memory supports it, and each version of a brief a dream writes records how many items it added, dropped and found corrected (ynm [#246](https://github.com/eyelock/ynm/issues/246)).

- A context block with named namespaces prints each namespace's brief: pinned memories, the shared namespaces' briefs (all but the first named), each `context.tags` tag's newest, the first namespace's own brief, then end-dated memories written since a brief. A namespace with a brief item standing lists no other memories by rank. `ynm hook session-start` says how many brief items are new or removed since that namespace's last start on this machine, and a `context.tags` limit may be `since-start` (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

- `ynm context --json` and `memory_context` add `reasons`: each memory in the block with why it is there (`pinned`, `brief`, `tag`, `newest` or `rank`). With named namespaces they now compare with what the last session start saw, as `ynm hook session-start` does, and record nothing, so both give the same block (ynm [#263](https://github.com/eyelock/ynm/issues/263)).

- The context block has three sizes in characters: `small` (3,000), `medium` (6,000) and `large` (10,000), chosen by `--memory`, else `AGENT_MEMORY_SIZE`, else `context.size` in config, else `large` when namespaces are named. An unknown value is reported on stderr and passed over. `memory_context` takes `size` too. A block with a size or named namespaces lists pinned memories first, then the newest memories with each tag in `context.tags`, then the rest; prints each item in full (all the lines of a memory, or the summary its writer gave; a hosted store's section is still one line per memory); and ends by saying how many memories were left out and how to find them. With none of these, the block is as before, at 1,500 tokens, and `--budget-tokens` still works (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

- `ynm dream` has a seventh pass, `brief`: one ranked brief of rules and current facts for each
  namespace, checked against its sources and superseded when a dream changes it. It needs a Writer.

- The `ynm-memory` skill and ynh harness are renamed `ynm-agent`, and the skill moves to
  `.agents/skills/ynm-agent` in ynm's repository.
  
  - A ynh harness of your own that includes `skills/ynm-memory` with no tag or commit ref fails at
    `ynh run` after its next fetch. Upgrade ynm first: v0.6.6 and earlier write the old include again.
    Then run `ynm client install ynh` in the harness, and `ynh trust accept <id>`. Your other includes of the ynm repository are now kept,
    as are your other picks in the replaced include. A pin on a tag without the skill is replaced too.
  - A ynm harness installed as `ynm-memory` keeps that id after `ynh update`. For the new name,
    `ynh uninstall` it by the id `ynh ls` shows, then install again.
  - `ynm client install pi` writes the new skill and deletes the old one only when it is exactly as
    a release wrote it, and `ynm client plan pi` shows the delete. An edited or linked copy is kept,
    with a note.
  - `ynm client status` now reads an installed ynh harness's hooks and environment pass-through
    from the right file, and names harnesses by the id `ynh` takes.
  
  The repository is also a plugin marketplace with two plugins: `ynm-guide`, for using ynm, and
  `ynm-dev`, for working on it.
- Updated dependencies [`eed2b9c`, `1afb5c6`, `a12059a`, `325518d`, `2a5aadc`, `252d68a`]:
  - @ynm/model@0.3.3
  - @ynm/models@0.4.5
  - @ynm/service@0.6.5
  - @ynm/mcp@0.4.10
  - @ynm/index@0.3.10
  - @ynm/store@0.4.9
  - @ynm/wiki@0.3.10

## 0.6.6

### Patch Changes

- 12eec8c: `ynm context` and `ynm hook session-start` take `--namespace` more than once, each as `<namespace>` or `<namespace>=<percent>%` of the budget, and then load only those namespaces; `memory_context` takes the same list. A memory whose `validTo` has passed is no longer in the context block, with or without the flag. A line that does not fit the budget no longer ends the block: later ones that fit are still packed (ynm #245).
- c3770de: A hosted judge (TypeSafe) no longer sees personal memory: a personal memory is not judged on write (so it loses the judge's secret check and importance score), recall is not reranked when a personal memory is among the candidates, and `ynm dream` judges anything with a personal side with the judge built on the writer, else the heuristic (both only flag for review). The new setting `dream.hostedJudgePersonal`, off by default and ignored in a repository's committed config, turns the old behaviour back on. `ynm dream --json` reports the judge for each level in `full.judges`, and each personal memory is judged once more by its new judge (ynm #244).
- c4f591e: `ynm list --json` and `ynm review list --json` give each memory a `recency` from 0 to 1: the recency score recall would give it now. A client can show how far a memory has faded without copying the half-lives.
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
  - @ynm/mcp@0.4.9
  - @ynm/models@0.4.4
  - @ynm/store@0.4.8
  - @ynm/telemetry@0.4.3
  - @ynm/wiki@0.3.9

## 0.6.5

### Patch Changes

- Updated dependencies [`016764a`]:
  - @ynm/store@0.4.7
  - @ynm/index@0.3.8
  - @ynm/mcp@0.4.8
  - @ynm/service@0.6.3
  - @ynm/wiki@0.3.8

## 0.6.4

### Patch Changes

- Docs: the Claude Code setup guide says what each step writes and ignores `.claude/settings.local.json` (ynm [#208](https://github.com/eyelock/ynm/issues/208)), and `ynm client install --help` and the docs say that `--scope user` only prints `claude mcp add` unless given `--yes` (ynm [#209](https://github.com/eyelock/ynm/issues/209)).

## 0.6.3

### Patch Changes

- [#196](https://github.com/eyelock/ynm/pull/196) [`646d3e3`](https://github.com/eyelock/ynm/commit/646d3e308ee6687032119d042c9459520c4f9f73) Thanks [@eyelock](https://github.com/eyelock)! - Document the project setup for Claude Code that leaves the user's own client configuration untouched (`ynm init --no-clients`, then `ynm client install claude-code`, committing `.mcp.json` and `CLAUDE.md`), say in `ynm init --help` which route writes the user's Claude Code config, and test that the setup writes only project files and that a fresh clone reads the first clone's distributed memories (ynm [#195](https://github.com/eyelock/ynm/issues/195)).

- [#177](https://github.com/eyelock/ynm/pull/177) [`312603b`](https://github.com/eyelock/ynm/commit/312603b4ea13a09ecb7ce2d523abb2c67987b4f2) Thanks [@eyelock](https://github.com/eyelock)! - `ynm serve --http` and the Docker image refuse to start with no authentication on a non-loopback bind, unless `--no-auth` is given (ADR-017); the image's git daemon is read-only unless `YNM_GIT_DAEMON_PUSH=1` (ynm [#165](https://github.com/eyelock/ynm/issues/165)).
- Updated dependencies [[`312603b`](https://github.com/eyelock/ynm/commit/312603b4ea13a09ecb7ce2d523abb2c67987b4f2)]:
  - @ynm/mcp@0.4.7

## 0.6.2

### Patch Changes

- [#161](https://github.com/eyelock/ynm/pull/161) [`0e07199`](https://github.com/eyelock/ynm/commit/0e071995ac793d33f14fd83aa6111dfb5a4b12bd) Thanks [@eyelock](https://github.com/eyelock)! - Moves `@oclif/core` to 5.1.12, which declares `minimatch ^11.0.1`, so the bundled CLI takes the fix for GHSA-g3hv-75wg-m249 (minimatch below 11.0.1) from its own dependency and not only from the root override (ynm [#155](https://github.com/eyelock/ynm/issues/155)).

- [#182](https://github.com/eyelock/ynm/pull/182) [`b430052`](https://github.com/eyelock/ynm/commit/b4300521f80bf1d2678e588044ad7fd1cc955e68) Thanks [@eyelock](https://github.com/eyelock)! - `Ynm.sync` now refuses a personal mount unless the caller sets `allowPersonal`, which only `ynm sync --mount personal --remote <name>` does. The `memory_sync` tool can no longer push the personal store by naming `mount: "personal"` (ynm [#168](https://github.com/eyelock/ynm/issues/168)).
- Updated dependencies [[`322baa8`](https://github.com/eyelock/ynm/commit/322baa8155fbbfe84988f17c996d1596f04105e0), [`fa247bd`](https://github.com/eyelock/ynm/commit/fa247bdb36d271ce3993099df8506ff1465627a6), [`f6aef3f`](https://github.com/eyelock/ynm/commit/f6aef3f8247160178a2dd9bf7508fcb451d39870), [`4ac78c7`](https://github.com/eyelock/ynm/commit/4ac78c7acb0c78b6521108894a31fe847ef19271), [`b430052`](https://github.com/eyelock/ynm/commit/b4300521f80bf1d2678e588044ad7fd1cc955e68)]:
  - @ynm/service@0.6.2
  - @ynm/store@0.4.6
  - @ynm/mcp@0.4.6
  - @ynm/index@0.3.7
  - @ynm/wiki@0.3.7

## 0.6.1

### Patch Changes

- [#153](https://github.com/eyelock/ynm/pull/153) [`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326) Thanks [@eyelock](https://github.com/eyelock)! - Every ynm span has a fixed name equal to its `started` event's unit, as ynr conformance rule 5 needs (ynm [#151](https://github.com/eyelock/ynm/issues/151)): `ynm.request`, `ynm.tool`, `ynm.remote`, `ynm.model`, `ynm.dream` and `ynm.dream.pass`, joining `ynm.command` and `ynm.store`. The variable part (HTTP method and route, tool, model provider, dream pass) is in the attributes it already had. Dashboards and queries that match the old names (`POST /mcp`, `tools/call memory_recall`, `model claude-cli`, `dream`, `dream dedupe`) must match the new names and filter on those attributes.

- [#150](https://github.com/eyelock/ynm/pull/150) [`63839df`](https://github.com/eyelock/ynm/commit/63839df0c86c54e02b2278f81b0145bde017bb69) Thanks [@eyelock](https://github.com/eyelock)! - Telemetry's `service.version`, the MCP server's `serverInfo.version`, `ynm telemetry registry` and `ynm-mcp --version` report ynm's release, the CLI's version, instead of the `@ynm/mcp` package version (ynm [#132](https://github.com/eyelock/ynm/issues/132)). The compiled-in constant is now `RELEASE_VERSION` (was `MCP_VERSION`), generated from `packages/cli/package.json`; a test fails if any of the four drifts.

- [#148](https://github.com/eyelock/ynm/pull/148) [`6ff31fc`](https://github.com/eyelock/ynm/commit/6ff31fcc84c638bbabd029f96860276bd151e311) Thanks [@eyelock](https://github.com/eyelock)! - ynm's ynh harness is now named `ynm-memory`, so installing it writes `~/.ynh/bin/ynm-memory` and no longer a `ynm` launcher that shadows the ynm CLI on a PATH with `~/.ynh/bin` first (ynm [#130](https://github.com/eyelock/ynm/issues/130)). A harness installed under the old name is reported as a warning by `ynm client status` and `ynm doctor`, with the steps to replace it (`ynh uninstall ynm`, then `ynh install github.com/eyelock/ynm --path integrations/ynh`), and `ynh update` takes the new name.

- [#149](https://github.com/eyelock/ynm/pull/149) [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e) Thanks [@eyelock](https://github.com/eyelock)! - `ynr conformance` passes against ynm and runs in CI (ynm [#131](https://github.com/eyelock/ynm/issues/131)). The telemetry registry's manifest is `telemetry/registry/manifest.yaml`, as in ynr, ynh and ynf, and the CLI command and store-call spans are named `ynm.command` and `ynm.store` (the command and the call are the `ynm.command.name` and `ynm.store.operation` attributes), so each matches its `started` event.
- Security and dependency fixes bundled into the ynm release artefacts (the standalone binaries, `ynm.mjs` in the slim tarball and the Lambda package), which no changeset covered: `minimatch` is overridden to ^11.0.1 for GHSA-g3hv-75wg-m249 ([#139](https://github.com/eyelock/ynm/pull/139)); `hono` is 4.13.18 and `@hono/node-server` 2.1.8 for their security advisories ([#144](https://github.com/eyelock/ynm/pull/144), [#140](https://github.com/eyelock/ynm/pull/140)); `glob` is overridden to ^14.0.2 for GHSA-3g3m-2fjr-6pw4 ([#147](https://github.com/eyelock/ynm/pull/147)); and the OpenTelemetry semantic conventions package moves from 1.44.0 to 1.45.0 ([#136](https://github.com/eyelock/ynm/pull/136)).

- Updated dependencies [[`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326), [`63839df`](https://github.com/eyelock/ynm/commit/63839df0c86c54e02b2278f81b0145bde017bb69), [`6ff31fc`](https://github.com/eyelock/ynm/commit/6ff31fcc84c638bbabd029f96860276bd151e311), [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e)]:
  - @ynm/mcp@0.4.5
  - @ynm/models@0.4.3
  - @ynm/service@0.6.1
  - @ynm/telemetry@0.4.2
  - @ynm/store@0.4.5
  - @ynm/index@0.3.6
  - @ynm/wiki@0.3.6

## 0.6.0

### Minor Changes

- [#127](https://github.com/eyelock/ynm/pull/127) [`85cbe3c`](https://github.com/eyelock/ynm/commit/85cbe3c4b31b0d344000b79184c42bc63decc08d) Thanks [@eyelock](https://github.com/eyelock)! - `ynm init` leaves `git status` as it found it. It never edits a tracked file (a tracked client file is left alone and named on a `left` line), registers the Claude Code server with `claude mcp add --scope local` instead of writing `.mcp.json`, appends no guidance block to a project instruction file, and excludes `.ynm/` and every client file it creates in `.git/info/exclude`. `ynm client install` still writes the shareable files.

### Patch Changes

- [#113](https://github.com/eyelock/ynm/pull/113) [`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e) Thanks [@eyelock](https://github.com/eyelock)! - Git calls work when `safe.bareRepository=explicit` is set (ynm [#112](https://github.com/eyelock/ynm/issues/112)).

- [#120](https://github.com/eyelock/ynm/pull/120) [`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e) Thanks [@eyelock](https://github.com/eyelock)! - Secret redaction no longer refuses ordinary words that contain `sk-`, such as `desk-asks` (ynm [#116](https://github.com/eyelock/ynm/issues/116)).
- Updated dependencies [[`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e), [`85cbe3c`](https://github.com/eyelock/ynm/commit/85cbe3c4b31b0d344000b79184c42bc63decc08d), [`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e)]:
  - @ynm/store@0.4.4
  - @ynm/service@0.6.0
  - @ynm/index@0.3.5
  - @ynm/mcp@0.4.4
  - @ynm/wiki@0.3.5

## 0.5.0

### Minor Changes

- [#106](https://github.com/eyelock/ynm/pull/106) [`345e5f4`](https://github.com/eyelock/ynm/commit/345e5f4feac1a58a3dc48a205c53f8e065fac8f4) Thanks [@eyelock](https://github.com/eyelock)! - A new `sync.auto` setting (off by default) syncs distributed memory in the background from the agent's Stop hook. When it is on and a distributed mount has writes the remote has not seen, the hook starts `ynm sync --quiet` detached: a full fetch, merge and push, never the personal store, and the turn does not wait for it. It runs at most once per `sync.intervalMinutes` per repository (default and minimum 5, because the Stop hook opens the store once per 5 minutes per session; at most 1440), and a write made inside the interval goes out at the first Stop after it. Errors never reach the session.
  
  A successful `ynm sync` now records what the remote holds in the remote-tracking refs for the notes and documents it pushed, so unpushed writes can be detected locally with no network.

### Patch Changes

- [#107](https://github.com/eyelock/ynm/pull/107) [`bc22cd3`](https://github.com/eyelock/ynm/commit/bc22cd3c99f964d20e054d3c2a7dfdb7f51cb62c) Thanks [@eyelock](https://github.com/eyelock)! - A `--mount` naming a mount that does not exist is now refused with exit 2 and the mounts there are: `no mount "projet" (have: personal, project, team)`. Before, `recall`, `context`, `list`, `export`, `review`, `reindex`, `sync` and `wiki build` matched nothing and exited 0, so a typo, or `--mount project` run outside an initialised repository, looked like an empty store.
- Updated dependencies [[`345e5f4`](https://github.com/eyelock/ynm/commit/345e5f4feac1a58a3dc48a205c53f8e065fac8f4), [`bc22cd3`](https://github.com/eyelock/ynm/commit/bc22cd3c99f964d20e054d3c2a7dfdb7f51cb62c)]:
  - @ynm/service@0.5.0
  - @ynm/store@0.4.3
  - @ynm/mcp@0.4.3
  - @ynm/index@0.3.4
  - @ynm/wiki@0.3.4

## 0.4.2

### Patch Changes

- [#83](https://github.com/eyelock/ynm/pull/83) [`9774b45`](https://github.com/eyelock/ynm/commit/9774b456d02943651de7a7e842babd271db5c6e7) Thanks [@eyelock](https://github.com/eyelock)! - `ynm client install ynh` now adds ynm's store, identity and configuration variables (`YNM_HOME`, `YNM_USER` and the like) to the harness's `env_passthrough`. ynh hides every other variable from a worker, so without them the MCP server and hooks silently used `~/.ynm`, your real personal store. `ynm client status` and `ynm doctor` report a harness without `YNM_HOME` as not fully configured, and `ynm doctor` warns in a ynh worker where `YNM_HOME` is unset.

- [#101](https://github.com/eyelock/ynm/pull/101) [`679df43`](https://github.com/eyelock/ynm/commit/679df4366d31107dbb06939d2f160feeff36e288) Thanks [@eyelock](https://github.com/eyelock)! - `remember`'s note about similar memories now compares a new memory only with memories in its own namespace. A namespace has one owner, so a memory in another one is never a duplicate to supersede; before, two seats writing alike records in their own namespaces were each told to supersede the other's.
  
  `ynm remember` now says the memory's level and namespace as well as its mount: `remembered <id> in project, level distributed, namespace common`. The mount's name (`project`) read like a level, and the only levels are `personal` and `distributed`. A write's JSON result has `namespace` and `level` too.

- [#103](https://github.com/eyelock/ynm/pull/103) [`688845c`](https://github.com/eyelock/ynm/commit/688845cd1766ecde130b45f3ffe2c7e050c9317d) Thanks [@eyelock](https://github.com/eyelock)! - `ynm sync` counts only what it moved. `fetched` is the number of refs the fetch brought something new for, and `pushed` lists the refs the push changed on the remote, so a sync with nothing to move reports `fetched 0, merged 0, pushed 0`. Before, it reported every ref the remote had as fetched and every local ref as pushed, so a run couldn't show whether anything changed.
  
  A command whose output is cut short, such as `ynm sync --json | head`, now exits 0 quietly. Before, it exited 13 with Node's "unsettled top-level await" warning on stderr.
- Updated dependencies [[`71c7d7d`](https://github.com/eyelock/ynm/commit/71c7d7de2f68b121c403c708180a203ab4147dfa), [`9774b45`](https://github.com/eyelock/ynm/commit/9774b456d02943651de7a7e842babd271db5c6e7), [`d7368e1`](https://github.com/eyelock/ynm/commit/d7368e18633a316b2f4fea49e5e1e66410d7d255), [`7be4f27`](https://github.com/eyelock/ynm/commit/7be4f275cdb6d0c2189f1b7cdcdb54415899886e), [`9774b45`](https://github.com/eyelock/ynm/commit/9774b456d02943651de7a7e842babd271db5c6e7), [`679df43`](https://github.com/eyelock/ynm/commit/679df4366d31107dbb06939d2f160feeff36e288), [`688845c`](https://github.com/eyelock/ynm/commit/688845cd1766ecde130b45f3ffe2c7e050c9317d)]:
  - @ynm/store@0.4.2
  - @ynm/service@0.4.2
  - @ynm/mcp@0.4.2
  - @ynm/telemetry@0.4.1
  - @ynm/index@0.3.3
  - @ynm/wiki@0.3.3
  - @ynm/models@0.4.2

## 0.4.1

### Patch Changes

- [#80](https://github.com/eyelock/ynm/pull/80) [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda) Thanks [@eyelock](https://github.com/eyelock)! - - For Claude Code, a project with no instruction file now gets `CLAUDE.md`, not `AGENTS.md`, and a project with only an `AGENTS.md` keeps the block there and gets a `CLAUDE.md` that imports it.
  - `ynm init` always excludes personal files (`.claude/settings.local.json`, `CLAUDE.local.md`) in `.git/info/exclude`, even when a global ignore file already covers them.
  - The dream report's `fallback` now means a no-model path was used; an uncalibrated judge is reported separately as `uncalibrated`, and a reflection the Writer wrote is no longer a fallback.
  - The `claude` Writer and the `claude --version` probe run in a dedicated temp directory with `--no-session-persistence`, so the project's CLAUDE.md, hooks and session history are not touched.

- [#80](https://github.com/eyelock/ynm/pull/80) [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda) Thanks [@eyelock](https://github.com/eyelock)! - `ynm dream --dry-run` no longer calls a model; add `--judge` to see the model's verdicts.

- [#80](https://github.com/eyelock/ynm/pull/80) [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda) Thanks [@eyelock](https://github.com/eyelock)! - `ynm remember` warns when similar memories already exist, as the MCP tool does: a `note:` line
  after `remembered ...`, and a `guidance` string in the JSON. It never refuses.
- Updated dependencies [[`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d), [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda)]:
  - @ynm/models@0.4.1
  - @ynm/service@0.4.1
  - @ynm/model@0.3.1
  - @ynm/mcp@0.4.1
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

- [#75](https://github.com/eyelock/ynm/pull/75) [`1a3bd91`](https://github.com/eyelock/ynm/commit/1a3bd919f462cfe1492bd9e712c58972116f59fd) Thanks [@eyelock](https://github.com/eyelock)! - `ynm client install ynh` now writes ynh's `.agents/harness/plugin.json` layout, and the ynm harness
  under `integrations/ynh` uses it too. A harness that still has its manifest in the deprecated
  `.ynh-plugin/` directory is recognised by `ynm client status` and `ynm doctor`, and
  `ynm client install ynh` moves it to `.agents/harness/` (saying so in its output) before merging
  ynm into it, so a harness never ends up with two manifests.

### Patch Changes

- [#76](https://github.com/eyelock/ynm/pull/76) [`30f1650`](https://github.com/eyelock/ynm/commit/30f1650fe234ffa4e76da8fdb19f54befa9c47a2) Thanks [@eyelock](https://github.com/eyelock)! - The Docker image is smaller and contains only the runtime: one bundled `ynm.mjs`, Node, git and
  tini, with no sources, tests, build cache or dev dependencies (770 MB to about 280 MB). It runs as
  a non-root user, uid 1001, and starts the server with `ynm serve --http`. A bind-mounted `/data`
  must be writable by uid 1001 (`chown 1001:1001`); a named volume needs nothing.

- [#69](https://github.com/eyelock/ynm/pull/69) [`1cd6046`](https://github.com/eyelock/ynm/commit/1cd604621735f4a8c7e28a6a79e5258a5bcb932a) Thanks [@eyelock](https://github.com/eyelock)! - `ynm telemetry registry --format json` now prints the same shape as the other YN tools: the tool
  and version, the semantic-conventions release, then the attributes, standard attributes, spans,
  events and metrics. The names themselves are unchanged.
- Updated dependencies [[`1c2a577`](https://github.com/eyelock/ynm/commit/1c2a577f7a2438f64d8fe388edad96d2696a0495), [`e00db04`](https://github.com/eyelock/ynm/commit/e00db04fff915b30899f688517820b5376e04397), [`9b38d8f`](https://github.com/eyelock/ynm/commit/9b38d8fd6fe478821446029506eb25323bee8aba), [`f97228e`](https://github.com/eyelock/ynm/commit/f97228e80af5d923d538caff445bc757087a711b), [`1cd6046`](https://github.com/eyelock/ynm/commit/1cd604621735f4a8c7e28a6a79e5258a5bcb932a), [`1a3bd91`](https://github.com/eyelock/ynm/commit/1a3bd919f462cfe1492bd9e712c58972116f59fd)]:
  - @ynm/mcp@0.4.0
  - @ynm/service@0.4.0
  - @ynm/telemetry@0.4.0
  - @ynm/models@0.4.0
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
  - @ynm/mcp@0.3.0
  - @ynm/model@0.3.0
  - @ynm/models@0.3.0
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
  - @ynm/mcp@0.2.0
  - @ynm/model@0.2.0
  - @ynm/models@0.2.0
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
  - @ynm/mcp@0.1.1
  - @ynm/service@0.1.1
  - @ynm/store@0.1.1
  - @ynm/index@0.1.1
  - @ynm/model@0.1.1
  - @ynm/models@0.1.1
  - @ynm/wiki@0.1.1

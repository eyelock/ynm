# @ynm/service

## 0.8.1

### Patch Changes

- [#352](https://github.com/eyelock/ynm/pull/352) [`ae8d6bb`](https://github.com/eyelock/ynm/commit/ae8d6bbd399a72e5b355ef02e694c3fc87278e21) Thanks [@eyelock](https://github.com/eyelock)! - Seats or sessions that start together no longer begin with no memory while the index is being
  built or updated. An opening of the index waits up to 5 seconds for another process; a read that
  still cannot update or open it reads the store. If the store cannot be opened or read, the
  session-start block says so in one line.
- Updated dependencies [[`ae8d6bb`](https://github.com/eyelock/ynm/commit/ae8d6bbd399a72e5b355ef02e694c3fc87278e21)]:
  - @ynm/index@0.3.13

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

- Updated dependencies [[`e0e3a65`](https://github.com/eyelock/ynm/commit/e0e3a65cc870760eda6fb556cc8e467e17dc4f54), [`bb0bb98`](https://github.com/eyelock/ynm/commit/bb0bb986f116b1557815f36c405f561104bf8c3d)]:
  - @ynm/store@0.5.0
  - @ynm/store-s3@0.4.0
  - @ynm/model@0.4.0
  - @ynm/index@0.3.12
  - @ynm/wiki@0.3.12
  - @ynm/models@0.4.7

## 0.7.1

### Patch Changes

- [#340](https://github.com/eyelock/ynm/pull/340) [`c13a774`](https://github.com/eyelock/ynm/commit/c13a774fa548c6fabc088ecfdf7299180dd282ea) Thanks [@eyelock](https://github.com/eyelock)! - `ynm client install` keeps a hook you have changed. It looked for its exact line, so after you added `--namespace` to `ynm hook session-start` it added the plain one back beside it and everything loaded again. Now any `ynm hook <event>` already there counts as present, in the Claude Code settings file or ynh harness being written. A Claude Code project install also looks in the team's and your user settings, and adds no hook they already run; a `--scope user` install does not look at project settings. Affects anyone who changed a hook and ran `ynm client install` (or `ynm init`) again: remove the extra plain hook by hand, as ynm does not remove it.

## 0.7.0

### Minor Changes

- [#224](https://github.com/eyelock/ynm/pull/224) [`853a1f6`](https://github.com/eyelock/ynm/commit/853a1f6e0a6474b78fb1bd64c820ef3f0ffd7ddb) Thanks [@eyelock](https://github.com/eyelock)! - `ynm init` no longer leaves a repository's own pre-push hook alone and ynm's check out: when a pre-push hook already exists (a plain hook, lefthook, husky's generated shim, or a `core.hooksPath` directory), init chains to it. The existing hook runs first, kept beside ynm's as `pre-push.ynm-prev`; if it fails the push stops and ynm's check does not run; then `ynm sync --quiet` runs. `git status --porcelain` is unchanged, so a hook that is tracked, or in an un-ignored directory inside the work tree, is still left alone with a note (part 3 of ynm [#128](https://github.com/eyelock/ynm/issues/128)).

- [#183](https://github.com/eyelock/ynm/pull/183) [`4818593`](https://github.com/eyelock/ynm/commit/481859379920c2079c7c1bc40b44abd1d5cbfa0d) Thanks [@eyelock](https://github.com/eyelock)! - A loopback `ynm serve --http` with no authentication configured now requires a local token, as ADR-017 decides: 32 random bytes generated on first start into `serve-token` in the ynm home (mode 600). A request without it is refused, `/health` reports `auth: local-token`, and `ynm client install <client> --http <loopback url> --scope user` reads the token itself. The start-up line names the token file and never prints the token, and with `--scope project` (the default) and no `--token` the install is refused, so the token is never written into a file in the work tree. `--no-auth` still serves without authentication (ynm [#179](https://github.com/eyelock/ynm/issues/179)).

- [#227](https://github.com/eyelock/ynm/pull/227) [`4633413`](https://github.com/eyelock/ynm/commit/463341312f7e95240157c23ae7cc788f2c4b0acc) Thanks [@eyelock](https://github.com/eyelock)! - On a hosted store, only person `<id>` may change a memory in `user/<id>`, as ADR-019 decides: remember into it, supersede, annotate (and so pin) and forget are refused for any other person and for every shared actor (`token:static`, `client:<id>`), with HTTP 403 and the error code `forbidden_namespace`, audited as a refusal. A call inside a JSON-RPC batch is answered on its own instead: its result carries `forbidden_namespace`, the HTTP status is not 403, and the audit event is the batch's (status 200, outcome `ok`) with that call recorded as status `error`. Every other namespace stays open to every writer. One `canAlter(namespace)` on the service view carries the rule for MCP, the function and the CLI's remote edit; a stdio or locally opened store has no caller and is unaffected. `memory_consolidate` by a caller leaves memories they may not change alone and lists them in `skipped`. There is no override over MCP: an operator uses the ynm CLI on the store (ynm [#169](https://github.com/eyelock/ynm/issues/169)).

### Patch Changes

- [#303](https://github.com/eyelock/ynm/pull/303) [`30b4616`](https://github.com/eyelock/ynm/commit/30b4616107c16886df992b6fa69a043df1b017ec) Thanks [@eyelock](https://github.com/eyelock)! - A namespace other than `user/<id>` that holds both shared and private memories now gets a personal brief of its private ones beside its shared briefs, and session start and `ynm context` print the items of both, the same words once. Before, the private memories were left out of the brief.

- [#318](https://github.com/eyelock/ynm/pull/318) [`1b5556d`](https://github.com/eyelock/ynm/commit/1b5556dd675fec7c4ad744387ee324b5950b9832) Thanks [@eyelock](https://github.com/eyelock)! - Local clients no longer offer `memory_people` actions that always failed (ynm [#288](https://github.com/eyelock/ynm/issues/288)). Over stdio, where nobody is signed in, `ynm serve` leaves `memory_people` out. The Pi extension offers `whoami` alone: run `ynm client install pi` again to get it. A hosted server is unchanged.

- [#229](https://github.com/eyelock/ynm/pull/229) [`cfbbe57`](https://github.com/eyelock/ynm/commit/cfbbe577d9dc937e244db8832e20b9448b18e1e7) Thanks [@eyelock](https://github.com/eyelock)! - A remote mount that is not signed in is skipped with a warning, not recorded as a failed call: its span has outcome `skipped`, no error status and a `ynm.warning` attribute, and the read says once that the mount was left out. A timeout, an unreachable store or a tool error stays an error span, now with its reason as the status message (ynm [#228](https://github.com/eyelock/ynm/issues/228)).

- [#236](https://github.com/eyelock/ynm/pull/236) [`ef0c400`](https://github.com/eyelock/ynm/commit/ef0c400e063f474deb2fdcc6cb264d39a55d00b1) Thanks [@eyelock](https://github.com/eyelock)! - A remote mount whose stored sign-in the hosted store refuses (an expired sign-in that cannot be refreshed, or one that was revoked) now fails with its own message and an error span (`RemoteSignInRefusedError`), instead of reading as not signed in and being skipped (ynm [#234](https://github.com/eyelock/ynm/issues/234)).
- Updated dependencies [[`e586a84`](https://github.com/eyelock/ynm/commit/e586a84e26b6e095f2175171ea9b1ac8f4ad9b41), [`47a7cdd`](https://github.com/eyelock/ynm/commit/47a7cdd83ca2ba986b44d2b7daff7a195ce88df6), [`cfbbe57`](https://github.com/eyelock/ynm/commit/cfbbe577d9dc937e244db8832e20b9448b18e1e7), [`488f11b`](https://github.com/eyelock/ynm/commit/488f11b4ccb95d3ba02baaceaee892c9cdd5ce0c), [`17accd0`](https://github.com/eyelock/ynm/commit/17accd090d5fb5dfab95719be8f59a65e21b32cc), [`cce94eb`](https://github.com/eyelock/ynm/commit/cce94ebec1d04cdb87856b69240a5715989f8780)]:
  - @ynm/telemetry@0.4.4
  - @ynm/index@0.3.11
  - @ynm/store@0.4.10
  - @ynm/models@0.4.6
  - @ynm/store-s3@0.3.11
  - @ynm/wiki@0.3.11

## 0.6.6

### Patch Changes

- [#309](https://github.com/eyelock/ynm/pull/309) [`d3f2200`](https://github.com/eyelock/ynm/commit/d3f2200d0e1e617badebc71dd393cc19cdf70011) Thanks [@eyelock](https://github.com/eyelock)! - A trailing slash on a mount url no longer makes the stored sign-in read as missing ([#307](https://github.com/eyelock/ynm/issues/307)).

- [#308](https://github.com/eyelock/ynm/pull/308) [`1a7d785`](https://github.com/eyelock/ynm/commit/1a7d78578093cbcb5d5a66446aabdd8837cd580b) Thanks [@eyelock](https://github.com/eyelock)! - `ynm client status` and `ynm doctor` look for ynh in `YNH_HOME` when it is set, instead of reporting ynh as not installed.

## 0.6.5

### Patch Changes

- Pi extension: `memory_context` with a size, `memory_brief`, `memory_session`, `memory_people` and `memory_sync` with `dryRun: false` no longer fail on arguments the CLI refuses (ynm [#285](https://github.com/eyelock/ynm/issues/285)). `ynm sync` takes `--no-dry-run`. Run `ynm client install pi` again to get the fixed extension.

- `ynm brief list|remove|rewrite` and the `memory_brief` tool show a namespace's brief with each item's sources and correct it, with a reason. A later dream does not write a corrected item back unless a newer memory supports it, and each version of a brief a dream writes records how many items it added, dropped and found corrected (ynm [#246](https://github.com/eyelock/ynm/issues/246)).

- A context block with named namespaces prints each namespace's brief: pinned memories, the shared namespaces' briefs (all but the first named), each `context.tags` tag's newest, the first namespace's own brief, then end-dated memories written since a brief. A namespace with a brief item standing lists no other memories by rank. `ynm hook session-start` says how many brief items are new or removed since that namespace's last start on this machine, and a `context.tags` limit may be `since-start` (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

- `ynm context --json` and `memory_context` add `reasons`: each memory in the block with why it is there (`pinned`, `brief`, `tag`, `newest` or `rank`). With named namespaces they now compare with what the last session start saw, as `ynm hook session-start` does, and record nothing, so both give the same block (ynm [#263](https://github.com/eyelock/ynm/issues/263)).

- The context block has three sizes in characters: `small` (3,000), `medium` (6,000) and `large` (10,000), chosen by `--memory`, else `AGENT_MEMORY_SIZE`, else `context.size` in config, else `large` when namespaces are named. An unknown value is reported on stderr and passed over. `memory_context` takes `size` too. A block with a size or named namespaces lists pinned memories first, then the newest memories with each tag in `context.tags`, then the rest; prints each item in full (all the lines of a memory, or the summary its writer gave; a hosted store's section is still one line per memory); and ends by saying how many memories were left out and how to find them. With none of these, the block is as before, at 1,500 tokens, and `--budget-tokens` still works (ynm [#245](https://github.com/eyelock/ynm/issues/245)).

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
- Updated dependencies [`eed2b9c`, `1afb5c6`, `a12059a`, `325518d`, `2a5aadc`]:
  - @ynm/model@0.3.3
  - @ynm/models@0.4.5
  - @ynm/index@0.3.10
  - @ynm/store@0.4.9
  - @ynm/store-s3@0.3.10
  - @ynm/wiki@0.3.10

## 0.6.4

### Patch Changes

- 12eec8c: `ynm context` and `ynm hook session-start` take `--namespace` more than once, each as `<namespace>` or `<namespace>=<percent>%` of the budget, and then load only those namespaces; `memory_context` takes the same list. A memory whose `validTo` has passed is no longer in the context block, with or without the flag. A line that does not fit the budget no longer ends the block: later ones that fit are still packed (ynm #245).
- 303710c: `ynm dream` keeps a memory's start and end dates (`validFrom`, `validTo`). Before, rewriting a relative date, promoting a working memory or merging duplicates with a Writer wrote a new version without them, so a memory that had ended counted as open again. A merge of two duplicates keeps the widest span either states: the earlier start and the later end, and none where either has none (ynm #250).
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
  - @ynm/index@0.3.9
  - @ynm/models@0.4.4
  - @ynm/store@0.4.8
  - @ynm/store-s3@0.3.9
  - @ynm/telemetry@0.4.3
  - @ynm/wiki@0.3.9

## 0.6.3

### Patch Changes

- Updated dependencies [`016764a`]:
  - @ynm/store@0.4.7
  - @ynm/index@0.3.8
  - @ynm/store-s3@0.3.8
  - @ynm/wiki@0.3.8

## 0.6.2

### Patch Changes

- [#184](https://github.com/eyelock/ynm/pull/184) [`322baa8`](https://github.com/eyelock/ynm/commit/322baa8155fbbfe84988f17c996d1596f04105e0) Thanks [@eyelock](https://github.com/eyelock)! - Supersede, annotate, forget and purge find a memory through the index, which holds its folded state, so an edit by id reads no records at all while the index is fresh. A dream pass over N memories in one namespace is N index lookups, not N scans of that namespace; an id the index does not know still falls back to a full scan (ynm [#171](https://github.com/eyelock/ynm/issues/171)).

- [#178](https://github.com/eyelock/ynm/pull/178) [`fa247bd`](https://github.com/eyelock/ynm/commit/fa247bdb36d271ce3993099df8506ff1465627a6) Thanks [@eyelock](https://github.com/eyelock)! - A purge now survives a sync. The purge marker is authoritative when records are folded: every record of a purged memory is dropped, so lines a sync brings back from a clone that wrote to the same shard are never returned by recall, list, context, the wiki or export. After a sync, `ynm` also removes such lines, keeps the marker and syncs again so the removal reaches the remote (ynm [#175](https://github.com/eyelock/ynm/issues/175)).

- [#180](https://github.com/eyelock/ynm/pull/180) [`f6aef3f`](https://github.com/eyelock/ynm/commit/f6aef3f8247160178a2dd9bf7508fcb451d39870) Thanks [@eyelock](https://github.com/eyelock)! - The redaction gate now checks every string field of a distributed write: subject and tags on remember and supersede, tags, data and reason on annotate, reason on forget, and subject, tags, reason and data on import; and, on every one, the provenance strings (source, session, and on import actor, client and tool) and dataSchema, as ADR-007 promises (ynm [#167](https://github.com/eyelock/ynm/issues/167)).

- [#182](https://github.com/eyelock/ynm/pull/182) [`b430052`](https://github.com/eyelock/ynm/commit/b4300521f80bf1d2678e588044ad7fd1cc955e68) Thanks [@eyelock](https://github.com/eyelock)! - `Ynm.sync` now refuses a personal mount unless the caller sets `allowPersonal`, which only `ynm sync --mount personal --remote <name>` does. The `memory_sync` tool can no longer push the personal store by naming `mount: "personal"` (ynm [#168](https://github.com/eyelock/ynm/issues/168)).
- Updated dependencies [[`fa247bd`](https://github.com/eyelock/ynm/commit/fa247bdb36d271ce3993099df8506ff1465627a6), [`4ac78c7`](https://github.com/eyelock/ynm/commit/4ac78c7acb0c78b6521108894a31fe847ef19271)]:
  - @ynm/store@0.4.6
  - @ynm/index@0.3.7
  - @ynm/store-s3@0.3.7
  - @ynm/wiki@0.3.7

## 0.6.1

### Patch Changes

- [#153](https://github.com/eyelock/ynm/pull/153) [`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326) Thanks [@eyelock](https://github.com/eyelock)! - Every ynm span has a fixed name equal to its `started` event's unit, as ynr conformance rule 5 needs (ynm [#151](https://github.com/eyelock/ynm/issues/151)): `ynm.request`, `ynm.tool`, `ynm.remote`, `ynm.model`, `ynm.dream` and `ynm.dream.pass`, joining `ynm.command` and `ynm.store`. The variable part (HTTP method and route, tool, model provider, dream pass) is in the attributes it already had. Dashboards and queries that match the old names (`POST /mcp`, `tools/call memory_recall`, `model claude-cli`, `dream`, `dream dedupe`) must match the new names and filter on those attributes.

- [#148](https://github.com/eyelock/ynm/pull/148) [`6ff31fc`](https://github.com/eyelock/ynm/commit/6ff31fcc84c638bbabd029f96860276bd151e311) Thanks [@eyelock](https://github.com/eyelock)! - ynm's ynh harness is now named `ynm-memory`, so installing it writes `~/.ynh/bin/ynm-memory` and no longer a `ynm` launcher that shadows the ynm CLI on a PATH with `~/.ynh/bin` first (ynm [#130](https://github.com/eyelock/ynm/issues/130)). A harness installed under the old name is reported as a warning by `ynm client status` and `ynm doctor`, with the steps to replace it (`ynh uninstall ynm`, then `ynh install github.com/eyelock/ynm --path integrations/ynh`), and `ynh update` takes the new name.

- [#149](https://github.com/eyelock/ynm/pull/149) [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e) Thanks [@eyelock](https://github.com/eyelock)! - `ynr conformance` passes against ynm and runs in CI (ynm [#131](https://github.com/eyelock/ynm/issues/131)). The telemetry registry's manifest is `telemetry/registry/manifest.yaml`, as in ynr, ynh and ynf, and the CLI command and store-call spans are named `ynm.command` and `ynm.store` (the command and the call are the `ynm.command.name` and `ynm.store.operation` attributes), so each matches its `started` event.
- Updated dependencies [[`e62daea`](https://github.com/eyelock/ynm/commit/e62daea84b883dc838c6bac432a7ab5044b96326), [`fd58ba0`](https://github.com/eyelock/ynm/commit/fd58ba0ca512f2e632672e73b8abe5119d13415e)]:
  - @ynm/models@0.4.3
  - @ynm/telemetry@0.4.2
  - @ynm/store@0.4.5
  - @ynm/index@0.3.6
  - @ynm/store-s3@0.3.6
  - @ynm/wiki@0.3.6

## 0.6.0

### Minor Changes

- [#127](https://github.com/eyelock/ynm/pull/127) [`85cbe3c`](https://github.com/eyelock/ynm/commit/85cbe3c4b31b0d344000b79184c42bc63decc08d) Thanks [@eyelock](https://github.com/eyelock)! - `ynm init` leaves `git status` as it found it. It never edits a tracked file (a tracked client file is left alone and named on a `left` line), registers the Claude Code server with `claude mcp add --scope local` instead of writing `.mcp.json`, appends no guidance block to a project instruction file, and excludes `.ynm/` and every client file it creates in `.git/info/exclude`. `ynm client install` still writes the shareable files.

### Patch Changes

- [#120](https://github.com/eyelock/ynm/pull/120) [`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e) Thanks [@eyelock](https://github.com/eyelock)! - Secret redaction no longer refuses ordinary words that contain `sk-`, such as `desk-asks` (ynm [#116](https://github.com/eyelock/ynm/issues/116)).
- Updated dependencies [[`e0f7991`](https://github.com/eyelock/ynm/commit/e0f7991e18798779fb3dab113278f2a5fa39e20e)]:
  - @ynm/store@0.4.4
  - @ynm/index@0.3.5
  - @ynm/store-s3@0.3.5
  - @ynm/wiki@0.3.5

## 0.5.0

### Minor Changes

- [#106](https://github.com/eyelock/ynm/pull/106) [`345e5f4`](https://github.com/eyelock/ynm/commit/345e5f4feac1a58a3dc48a205c53f8e065fac8f4) Thanks [@eyelock](https://github.com/eyelock)! - A new `sync.auto` setting (off by default) syncs distributed memory in the background from the agent's Stop hook. When it is on and a distributed mount has writes the remote has not seen, the hook starts `ynm sync --quiet` detached: a full fetch, merge and push, never the personal store, and the turn does not wait for it. It runs at most once per `sync.intervalMinutes` per repository (default and minimum 5, because the Stop hook opens the store once per 5 minutes per session; at most 1440), and a write made inside the interval goes out at the first Stop after it. Errors never reach the session.
  
  A successful `ynm sync` now records what the remote holds in the remote-tracking refs for the notes and documents it pushed, so unpushed writes can be detected locally with no network.

### Patch Changes

- [#107](https://github.com/eyelock/ynm/pull/107) [`bc22cd3`](https://github.com/eyelock/ynm/commit/bc22cd3c99f964d20e054d3c2a7dfdb7f51cb62c) Thanks [@eyelock](https://github.com/eyelock)! - A `--mount` naming a mount that does not exist is now refused with exit 2 and the mounts there are: `no mount "projet" (have: personal, project, team)`. Before, `recall`, `context`, `list`, `export`, `review`, `reindex`, `sync` and `wiki build` matched nothing and exited 0, so a typo, or `--mount project` run outside an initialised repository, looked like an empty store.
- Updated dependencies [[`345e5f4`](https://github.com/eyelock/ynm/commit/345e5f4feac1a58a3dc48a205c53f8e065fac8f4)]:
  - @ynm/store@0.4.3
  - @ynm/index@0.3.4
  - @ynm/store-s3@0.3.4
  - @ynm/wiki@0.3.4

## 0.4.2

### Patch Changes

- [#83](https://github.com/eyelock/ynm/pull/83) [`9774b45`](https://github.com/eyelock/ynm/commit/9774b456d02943651de7a7e842babd271db5c6e7) Thanks [@eyelock](https://github.com/eyelock)! - `ynm client install ynh` now adds ynm's store, identity and configuration variables (`YNM_HOME`, `YNM_USER` and the like) to the harness's `env_passthrough`. ynh hides every other variable from a worker, so without them the MCP server and hooks silently used `~/.ynm`, your real personal store. `ynm client status` and `ynm doctor` report a harness without `YNM_HOME` as not fully configured, and `ynm doctor` warns in a ynh worker where `YNM_HOME` is unset.

- [#83](https://github.com/eyelock/ynm/pull/83) [`9774b45`](https://github.com/eyelock/ynm/commit/9774b456d02943651de7a7e842babd271db5c6e7) Thanks [@eyelock](https://github.com/eyelock)! - The derived `.ynm/index/` folder, and the default `.ynm/wiki/` folder, now hold a `.gitignore` of `*` that ynm writes when it opens the index or builds the wiki, and when an existing folder lacks one. They ignore themselves in every clone, not only the one where `ynm init` wrote `.git/info/exclude`, so a clone that never ran init no longer shows `.ynm/index/project.sqlite` as untracked.

- [#101](https://github.com/eyelock/ynm/pull/101) [`679df43`](https://github.com/eyelock/ynm/commit/679df4366d31107dbb06939d2f160feeff36e288) Thanks [@eyelock](https://github.com/eyelock)! - `remember`'s note about similar memories now compares a new memory only with memories in its own namespace. A namespace has one owner, so a memory in another one is never a duplicate to supersede; before, two seats writing alike records in their own namespaces were each told to supersede the other's.
  
  `ynm remember` now says the memory's level and namespace as well as its mount: `remembered <id> in project, level distributed, namespace common`. The mount's name (`project`) read like a level, and the only levels are `personal` and `distributed`. A write's JSON result has `namespace` and `level` too.
- Updated dependencies [[`71c7d7d`](https://github.com/eyelock/ynm/commit/71c7d7de2f68b121c403c708180a203ab4147dfa), [`7be4f27`](https://github.com/eyelock/ynm/commit/7be4f275cdb6d0c2189f1b7cdcdb54415899886e), [`688845c`](https://github.com/eyelock/ynm/commit/688845cd1766ecde130b45f3ffe2c7e050c9317d)]:
  - @ynm/store@0.4.2
  - @ynm/telemetry@0.4.1
  - @ynm/index@0.3.3
  - @ynm/store-s3@0.3.3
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
- Updated dependencies [[`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`1e1263c`](https://github.com/eyelock/ynm/commit/1e1263c9295cdf31009d4f1745f9794c6248cdda), [`696da43`](https://github.com/eyelock/ynm/commit/696da435f5e38a0d678669199baa543f1e05862d)]:
  - @ynm/models@0.4.1
  - @ynm/model@0.3.1
  - @ynm/index@0.3.2
  - @ynm/store@0.4.1
  - @ynm/store-s3@0.3.2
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

- [#75](https://github.com/eyelock/ynm/pull/75) [`1a3bd91`](https://github.com/eyelock/ynm/commit/1a3bd919f462cfe1492bd9e712c58972116f59fd) Thanks [@eyelock](https://github.com/eyelock)! - `ynm client install ynh` now writes ynh's `.agents/harness/plugin.json` layout, and the ynm harness
  under `integrations/ynh` uses it too. A harness that still has its manifest in the deprecated
  `.ynh-plugin/` directory is recognised by `ynm client status` and `ynm doctor`, and
  `ynm client install ynh` moves it to `.agents/harness/` (saying so in its output) before merging
  ynm into it, so a harness never ends up with two manifests.

### Patch Changes

- [#68](https://github.com/eyelock/ynm/pull/68) [`f97228e`](https://github.com/eyelock/ynm/commit/f97228e80af5d923d538caff445bc757087a711b) Thanks [@eyelock](https://github.com/eyelock)! - The Pi extension runs `ynm` from your `PATH` and no longer reads `YNM_BIN`. To choose which `ynm`
  it runs, put that one first on your `PATH`.
- Updated dependencies [[`1c2a577`](https://github.com/eyelock/ynm/commit/1c2a577f7a2438f64d8fe388edad96d2696a0495), [`e00db04`](https://github.com/eyelock/ynm/commit/e00db04fff915b30899f688517820b5376e04397), [`9b38d8f`](https://github.com/eyelock/ynm/commit/9b38d8fd6fe478821446029506eb25323bee8aba), [`1cd6046`](https://github.com/eyelock/ynm/commit/1cd604621735f4a8c7e28a6a79e5258a5bcb932a)]:
  - @ynm/telemetry@0.4.0
  - @ynm/models@0.4.0
  - @ynm/store@0.4.0
  - @ynm/index@0.3.1
  - @ynm/store-s3@0.3.1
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
  - @ynm/models@0.3.0
  - @ynm/store-s3@0.3.0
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
  - @ynm/models@0.2.0
  - @ynm/store-s3@0.2.0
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
  - @ynm/store@0.1.1
  - @ynm/index@0.1.1
  - @ynm/model@0.1.1
  - @ynm/models@0.1.1
  - @ynm/wiki@0.1.1

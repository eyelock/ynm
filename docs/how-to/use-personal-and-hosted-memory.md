# Use personal memory with a hosted store

Goal: keep your own memory private while also reading, and deliberately sharing
into, a team's hosted store. Memory is personal by default; sharing is something you choose, one
memory at a time.

## Mount the hosted store

Add the hosted store to your local ynm as a mount, in `~/.ynm/config.json`:

```json
{
  "mounts": [
    { "id": "team", "level": "distributed", "provider": "mcp", "url": "https://memory.example.com/mcp" }
  ]
}
```

Then sign in, once:

```bash
ynm login team
```

`ynm login` opens the browser at the store's identity provider and keeps the credentials in
`~/.ynm/auth/team.json`, readable only by you; they refresh on their own. `ynm doctor` shows
whether you are signed in, and `ynm logout team` forgets the credentials.

Install ynm in your agent client as usual (`ynm client install claude-code`). The agent then talks
to one ynm, which reaches the hosted store for you over MCP, signed in as you.

## What happens

- **"Remember this" stays personal.** A memory that names no level goes to your personal store
  and is never shared. A hosted judge does not see it either, unless you allow that; see
  [what is sent](configure-judge-and-writer.md#what-is-sent-when-and-to-whom) for what your model
  calls receive.
- **Sharing is a request.** A memory with `level: distributed` goes to the hosted store when there
  is no project store to take it (name the mount, `team`, to choose it over a project store).
  There it is attributed to you and audited, like any write to the hosted store. To share
  something you already remember, promote it: `ynm promote <id>` copies it to the hosted store,
  and the personal original stays where it is.
- **Recall and context read both.** Results from your personal store and the hosted store come
  back as one list, ranked together, each labelled with its mount. The context block at the start
  of a session has your memory first and a `Shared memory (team)` section after it.
- **A search goes to every store it reads.** To answer from the hosted store too, a recall or
  context call that names no level and no mount sends it the query: the search text and its
  filters, or the context block's namespaces and focus text. That includes text taken from your own
  memory, if you search for it. To keep a search on this machine, give `level: personal`
  (`--level personal`) or name a local mount. The check for similar memories that follows a write
  asks only the store the memory was written to.
- **Edits go where the memory is.** Superseding, annotating or forgetting a memory by id works on
  the hosted store's memories too, when you name its mount (`--mount team`), as recall shows it.
  Without a mount, an id no local mount holds is sent to no hosted store.
- **Offline is fine.** If the hosted store cannot be reached, or you are not signed in, reads
  answer from personal memory and say the shared store was left out; session start waits at most
  three seconds for it. A shared write fails with the reason rather than landing somewhere else.
- **A mount you are not signed in to is skipped, not failed.** The read says once, `Shared memory
  left out: team: not signed in: run \`ynm login team\``, and goes on. With telemetry on, that
  call's span has outcome `skipped`, no error status and a `ynm.warning` attribute; a timeout,
  an unreachable store or a tool error stays an error span with a status message and `error.type`.
- **A sign-in the store refused is a failure.** If you signed in but the store turns the stored
  sign-in down (it expired and could not be refreshed, or was revoked), the call fails with `team:
  the stored sign-in was refused (rejected with 401, or its refresh was): run \`ynm login team\``.
  Its span is an error span with `error.type` `RemoteSignInRefusedError`; run `ynm login team` again.

Tutorial 10 shows all of this against a local server and identity provider.

## Or: two servers side by side

Without a mount, an agent can also be given both stores as separate MCP servers:

```bash
ynm client install claude-code
claude mcp add --scope user --transport http ynm-team https://memory.example.com/mcp
```

The agent then has two sets of tools (`mcp__ynm__memory_recall`, `mcp__ynm-team__memory_recall`).
Unnamed writes still stay personal, because the hosted server stores nothing unless a memory is
shared on purpose, but the agent searches each store separately and gets two context blocks.

## Want to review before anything is shared?

Use a project store as well as, or instead of, the hosted one: `ynm init` in the repository gives
the local ynm a distributed level backed by git notes. Shared memories are written to your clone
first and reach the team only when `ynm sync` pushes them, and `ynm promote <id>` copies a
personal memory into the project store when you decide it belongs there. See
[Share an org store](share-an-org-store.md) and tutorial 8.

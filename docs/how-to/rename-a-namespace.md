# Rename a namespace

Goal: change what a namespace is called and keep every note in it. `ynm move` takes a namespace
and everything under it to a new name, in your personal store and in the project's distributed
store. Ids, history, pins and links stay as they were, and each note stays private or shared as
it was. A namespace's brief, with your corrections to it, goes with it: its subject and summary
are renamed to the new name.

## Before you start

- Run it from the project's folder, so that its distributed store is open too.
- Stop the agents that write to the old name, and [back up](back-up-and-restore.md) both stores.
- `ynm sync` first, so that the move sees what others have written.

## Look first

Without `--yes` nothing is changed:

```bash
ynm move team/old team/new
```

It lists, for each store, the memories under the old name and what each namespace becomes. Only
whole segments match: `team/old` takes `team/old/notes` and leaves `team/older` alone.

## Move

```bash
ynm move team/old team/new --yes
ynm sync
```

If the new name already has notes the command refuses, before writing anything. To put the two
together, add `--merge`.

Running the same move again is safe. It does nothing when the old name is empty, finishes a run
that stopped part way, and takes along notes written to the old name since.

## Then point everything at the new name

`ynm move` changes the notes, not what asks for them. Change every place that names the old
namespace: hook commands (`ynm hook session-start --namespace ...`), agent instructions,
`.ynm/config.json` and scripts.

## Other clones

`ynm sync` carries the move to other clones. A clone that edited a moved memory before it heard
of the move sends the old lines back, and the next sync there takes them to the new name. A note
first written under the old name stays under it: run the move again.

## What it does not move

- A hosted store. Run the command where that store is kept.
- Lines that cannot be read (`ynm doctor` names them). They stay under the old name.
- Working memory cannot leave `session/`; such a move is refused.

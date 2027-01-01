# ADR-020: Moving a namespace

Status: accepted (2027-01-01)
Satisfies: FR-3, FR-5

## Context

A namespace is part of every record (ADR-002) and of the shard that holds it (ADR-003). Renaming
one has to keep ids, history, pins and links. A `supersede` under the new name would not: the
earlier records would stay under the old name, where prefix reads would still return them.

## Decision

- `ynm move <from> <to>` is the one operation that rewrites the `namespace` of existing records.
  A brief is known by a subject that names its namespace, so a brief's `subject`
  (`brief:<namespace>`) is rewritten with it, and so is its `summary` (`Brief of <namespace>`).
  The same applies to the memories and orphan records inside a snapshot. Every other field,
  content and brief data included, is unchanged.
- It is a dry run without `--yes`, works on the local stores only
  and is not an MCP tool.
- A record log gains `relocate`. A provider never removes a record before it is readable under
  its new name: copies are appended first, or, where the record id is a key (sqlite), the row is
  updated in one transaction.
- git-notes keeps the emptied source refs, each with a commit on its old tip, so a push moves the
  remote forward. A deleted ref would be fetched back.
- Each store that held moved records keeps a `moves` document, synced and merged like `people`.
  After a pull, records under a moved name that belong to a memory now under the new name follow
  it. A memory first written under the old name is left for the move to be run again.
- A share consent answer is filed under the namespace it came from, so the move records each one
  again under the new name.
- A target with notes is refused unless `--merge` is given, except in a store that already records
  the same move.

## Alternatives considered

- Superseding each memory into the new name. Rejected: history would be split across two names.
- A permanent alias from the old name to the new. Rejected: every read and write would have to
  resolve it, and the old name could never be used again.
- Deleting the source refs. Rejected: a sync brings them back from the remote.

## Consequences

- Ref history under the old name still holds the moved lines, as it does after a purge without
  `--forget-history`.
- Older ynm versions do not read the `moves` document; lines they send back stay under the old
  name until a newer version syncs.

## Open questions

None.

## History

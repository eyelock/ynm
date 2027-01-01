# ADR-022: With nothing named, a load reads the user's own and the project's notes

Status: accepted (2027-01-01); its last consequence is amended by
[ADR-024](024-other-peoples-notes.md)
Satisfies: NFR-4

## Context

The personal store is one store for each computer user and opens in every project. With no
namespace named, the session-start block and recall could read all of it, so notes filed for one
project or purpose loaded in another (ynm #336). [ADR-021](021-session-settings.md) let a session
say what it loads, but left the load with nothing set as it was.

## Decision

1. **The default.** With no namespace named and no `YNM_CONTEXT_NAMESPACES`, a load takes from the
   personal store only `user/<user id>`, and everything in the project's store and other shared
   mounts, hosted ones included. It covers the session-start hook, `ynm context`, `ynm recall`,
   `memory_context`, `memory_recall`, the context resource and a session start.
2. **Asking for more.** Name the namespaces, or ask for `everywhere`: `--everywhere` on
   `ynm context`, `ynm recall` and `ynm hook session-start`, `everywhere: true` on
   `memory_context` and `memory_recall`. It overrides the load setting, and it is refused
   together with a namespace.
3. **What is not a load.** List, find, export, doctor, dreaming and edits by id see the whole
   store, as before.
4. **`@me` on a hosted store.** A local mount reads `@me` as `user/<user id>`. A hosted store is
   sent `@me` as written and reads it as the signed-in person's `user/<person id>`, as it already
   files a save. A shared caller, who is no person, reads it as `common`.

## Alternatives

- **Filter shared mounts too.** A project's store is the project's own, and a hosted store is one
  a person chose to mount. Neither is the leak.
- **Keep the old default and require a setting.** Every client not yet configured would go on
  leaking.

## Consequences

- A change of default: a personal note filed under any other namespace, `session/<id>` working
  memory included, no longer loads until it is named or everything is asked for.
- A hosted store still loads whole, other people's `user/` namespaces included. Narrowing that is
  not decided here.

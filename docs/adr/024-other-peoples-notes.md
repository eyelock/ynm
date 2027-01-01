# ADR-024: With nothing named, a load leaves out other people's `user/` notes

Status: accepted (2027-01-01)
Satisfies: NFR-4
Amends: [ADR-022](022-default-load.md), its last consequence

## Context

ADR-022 narrowed what a load takes from the personal store, and left a shared store loading whole.
A shared store, git-shared or hosted, holds more than one person's `user/` namespace, so a load
with nothing named put other people's notes in a session (ynm #345).

## Decision

1. **The rule.** With no namespace named, no `YNM_CONTEXT_NAMESPACES` and no `everywhere`, a load
   leaves out every `user/` namespace that is not the caller's own, in every store. Everything else
   in a shared store still loads. It covers the same routes as ADR-022, pinned notes included, and
   what it leaves out is not counted as left out.
2. **Whose is "own".** In a local or git-shared store, `user/<user id>`. In a hosted store, the
   signed-in person's `user/<person id>`; the server applies the rule for its caller, because only
   it knows that id. A shared caller, who is no person, gets no `user/` notes. Names are matched
   whole: `user/uu` is not `user/u`, and `user/u/sub` is `u`'s own.
3. **Asking for more.** Naming a namespace, a `user/` one included, a load setting or `everywhere`
   works as before. A client now sends `everywhere` to a hosted store, and asks again without it if
   the store is too old to know the key.
4. **What is not a load.** List, find, export, dreaming and edits by id are not changed.

## Alternatives

- **Filter in the client.** A client does not know its person id on a hosted store, and a remote's
  block arrives already rendered.
- **Refuse reads of other people's notes.** That is access control, which ADR-019 does not give a
  read. This is about what loads unasked.

## Consequences

- A change of default in shared stores: another person's `user/` notes no longer load until named
  or everything is asked for.
- A hosted server older than 0.8.0 still loads whole.
- A person known by a different user id on another machine does not get, unasked, what they filed
  under the first in a git-shared store.

---
"@ynm/cli": minor
"@ynm/service": minor
"@ynm/model": minor
---

**A change of default.** With no namespace named and no `YNM_CONTEXT_NAMESPACES`, the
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

---
"@ynm/cli": minor
"@ynm/service": minor
"@ynm/model": minor
---

**A change of default.** With no namespace named and no `YNM_CONTEXT_NAMESPACES`, the
session-start block and recall now read only your own namespace (`user/<you>`) from the personal
store, with everything in the project's store and other shared mounts.

- **What was wrong:** the personal store opens in every project, so notes from one project loaded
  in another.
- **Who it affects:** anyone who files personal notes under other namespaces and relies on them
  loading unasked.
- **What to do:** name those namespaces (`--namespace`, or `YNM_CONTEXT_NAMESPACES`), or ask for
  all of them with `--everywhere` (`everywhere: true` on `memory_context` and `memory_recall`).

Also fixed: `@me` against a hosted store now loads what was saved with it.

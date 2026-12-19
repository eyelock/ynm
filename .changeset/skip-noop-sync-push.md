---
"@ynm/store": patch
---

A `ynm sync` with nothing to push no longer runs `git push`, so it no longer runs the repository's pre-push hooks either: a sync that moved nothing took about a minute behind a slow hook, which timed out every seat's wake and end sync. The skip applies only when this sync's fetch succeeded and the fetch (now pruning) shows the remote holds every local ref; an unreachable remote still fails, and a ref the remote lost, or a new empty remote, is pushed again (ynm #233).

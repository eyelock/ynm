---
"@ynm/cli": patch
---

A namespace listed in `dream.brief.trigger.namespaces` is briefed by itself: the Stop hook starts
`ynm dream --auto` in the background after 20 new memories, or 14 days with at least one new. Both
numbers are config. `ynm status` shows when each was last briefed and whether that failed. Off by
default. A committed file, such as a repository's `.ynm/config.json`, cannot turn it on or off.

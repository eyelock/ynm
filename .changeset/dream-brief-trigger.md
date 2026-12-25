---
"@ynm/cli": patch
---

A namespace listed in `dream.brief.trigger.namespaces` is briefed by itself: the Stop hook starts
`ynm dream --auto` in the background after 20 new memories, or 14 days with at least one new. Both
numbers are config. `ynm status` shows when each was last briefed and whether that failed. Off by
default, and set only in your own `~/.ynm/config.json`: nothing in a repository's `.ynm` folder turns
it on or off.

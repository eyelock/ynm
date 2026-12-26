---
"@ynm/store": patch
"@ynm/cli": patch
---

`sync` records what it pushed with one `git update-ref` process in all, not one for each shard, and leaves refs that have not changed alone.

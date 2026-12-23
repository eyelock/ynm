---
"@ynm/model": minor
"@ynm/index": minor
"@ynm/service": minor
"@ynm/cli": minor
"@ynm/mcp": minor
---

`ynm context` and `ynm hook session-start` take `--namespace` more than once, each as `<namespace>` or `<namespace>=<percent>%` of the budget, and then load only those namespaces; `memory_context` takes the same list. A memory whose `validTo` has passed is no longer in the context block, with or without the flag. A line that does not fit the budget no longer ends the block: later ones that fit are still packed (ynm #245).

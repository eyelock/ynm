---
"@ynm/model": patch
"@ynm/models": patch
"@ynm/service": patch
"@ynm/cli": patch
"@ynm/mcp": patch
---

`ynm brief list|remove|rewrite` and the `memory_brief` tool show a namespace's brief with each item's sources and correct it, with a reason. A later dream does not write a corrected item back unless a newer memory supports it, and each version of a brief a dream writes records how many items it added, dropped and found corrected (ynm #246).

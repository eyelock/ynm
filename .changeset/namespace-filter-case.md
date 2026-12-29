---
"@ynm/index": patch
"@ynm/cli": patch
---

A namespace filter is case-sensitive in the SQLite index too: `ORG/X` no longer returns the children of `org/x`, which matches the memory index and the record log (ynm #299).

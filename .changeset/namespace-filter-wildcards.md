---
"@ynm/index": patch
---

With the default SQLite index, filtering by a namespace whose name holds an underscore now finds the memories in the namespaces below it, not only in the namespace itself (ynm #261).

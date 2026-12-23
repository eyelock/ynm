---
"@ynm/service": patch
---

`ynm dream` keeps a memory's start and end dates (`validFrom`, `validTo`). Before, rewriting a relative date, promoting a working memory or merging duplicates with a Writer wrote a new version without them, so a memory that had ended counted as open again. A merge of two duplicates keeps the widest span either states: the earlier start and the later end, and none where either has none (ynm #250).

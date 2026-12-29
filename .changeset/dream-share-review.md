---
"@ynm/cli": patch
---

`ynm review` and the new `memory_review` tool approve or reject a proposed shared memory. Approval
writes one shared memory with no link back to the personal ones, which are marked as covered by
it and no longer enter a brief. One changed since it was proposed is not covered, and can be
proposed again. A rejection takes a reason.

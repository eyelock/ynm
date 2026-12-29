---
"@ynm/cli": patch
---

With `dream.share.consent` (off by default), each namespace whose memories led to a share
candidate is asked for a yes or no, with `ynm consent` or the `memory_consent` tool. The review
queue shows how many said what, never which. A no, or 30 days without an answer, withdraws that
namespace's memories.

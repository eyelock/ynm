---
"@ynm/index": patch
"@ynm/service": patch
"@ynm/cli": patch
"@ynm/mcp": patch
---

`ynm context --json` and `memory_context` add `reasons`: each memory in the block with why it is there (`pinned`, `brief`, `tag`, `newest` or `rank`). With named namespaces they now compare with what the last session start saw, as `ynm hook session-start` does, and record nothing, so both give the same block (ynm #263).

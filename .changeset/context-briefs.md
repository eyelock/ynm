---
"@ynm/model": patch
"@ynm/index": patch
"@ynm/service": patch
"@ynm/cli": patch
"@ynm/mcp": patch
---

A context block with named namespaces prints each namespace's brief: pinned memories, the shared namespaces' briefs (all but the first named), each `context.tags` tag's newest, the first namespace's own brief, then end-dated memories written since a brief. A namespace with a brief item standing lists no other memories by rank. `ynm hook session-start` says how many brief items are new or removed since that namespace's last start on this machine, and a `context.tags` limit may be `since-start` (ynm #245).

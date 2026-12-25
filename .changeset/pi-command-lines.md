---
"@ynm/service": patch
"@ynm/cli": patch
---

Pi extension: `memory_context` with a size, `memory_brief`, `memory_session`, `memory_people` and `memory_sync` with `dryRun: false` no longer fail on arguments the CLI refuses (ynm #285). `ynm sync` takes `--no-dry-run`. Run `ynm client install pi` again to get the fixed extension.

---
"@ynm/model": patch
"@ynm/index": patch
"@ynm/store": patch
"@ynm/store-s3": patch
"@ynm/mcp": patch
"@ynm/models": patch
"@ynm/telemetry": patch
"@ynm/service": patch
"@ynm/cli": patch
---

Tighter limits on what leaves your machine and on what an input may cost.

- The check for similar memories after a write now searches only the mount and level written to, so a new personal memory is not sent to a hosted store.
- A repository's committed files can no longer choose the dream writer, its address or key: `dream.writer`, `dream.openai.baseUrl`, `dream.openai.apiKeyEnv`, `dream.claude.useApiKey` and `dream.hostedJudgePersonal` are ignored in `.ynm/config.json` and in a `config.local.json` that git tracks, whose other `dream` settings are now merged over yours instead of replacing them. A `.env` that git tracks is no longer loaded.
- A namespace filter is limited to 512 characters and a list of namespaces to 100, and long inputs that were slow to trim or scan are now handled in linear time.

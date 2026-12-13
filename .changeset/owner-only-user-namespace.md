---
"@ynm/service": minor
"@ynm/mcp": minor
---

On a hosted store, only person `<id>` may change a memory in `user/<id>`, as ADR-019 decides: remember into it, supersede, annotate (and so pin) and forget are refused for any other person and for every shared actor (`token:static`, `client:<id>`), with HTTP 403 and the error code `forbidden_namespace`, audited as a refusal. A call inside a JSON-RPC batch is answered on its own instead: its result carries `forbidden_namespace`, the HTTP status is not 403, and the audit event is the batch's (status 200, outcome `ok`) with that call recorded as status `error`. Every other namespace stays open to every writer. One `canAlter(namespace)` on the service view carries the rule for MCP, the function and the CLI's remote edit; a stdio or locally opened store has no caller and is unaffected. `memory_consolidate` by a caller leaves memories they may not change alone and lists them in `skipped`. There is no override over MCP: an operator uses the ynm CLI on the store (ynm #169).

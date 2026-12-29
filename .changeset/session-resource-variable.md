---
"@ynm/telemetry": patch
"@ynm/mcp": patch
"@ynm/cli": patch
---

ynm's spans, logs and metrics carry the session's resource attributes from `YNR_RESOURCE_ATTRIBUTES` (ynr ADR-006), so they can be placed in a session under a vendor CLI that does not pass `OTEL_RESOURCE_ATTRIBUTES` on. `OTEL_RESOURCE_ATTRIBUTES` wins for a key both carry. A server shared by several sessions cannot place its records in them (ynm #253).

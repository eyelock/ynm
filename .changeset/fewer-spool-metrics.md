---
"@ynm/telemetry": patch
"@ynm/mcp": patch
"@ynm/cli": patch
---

ynm writes fewer metrics to a ynr spool. A command writes none, except a failure counter that is not zero; a server writes its metrics only when they change, leaving out failure counters at zero, and its full set every 12 hours. Metrics sent to an OTLP endpoint are unchanged. Where `ynr serve` ships the spool, its long-term totals no longer include the duration of ynm commands (ynm #259).

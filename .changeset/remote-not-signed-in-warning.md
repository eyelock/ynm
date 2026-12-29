---
"@ynm/service": patch
"@ynm/telemetry": patch
---

A remote mount that is not signed in is skipped with a warning, not recorded as a failed call: its span has outcome `skipped`, no error status and a `ynm.warning` attribute, and the read says once that the mount was left out. A timeout, an unreachable store or a tool error stays an error span, now with its reason as the status message (ynm #228).

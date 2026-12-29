---
"@ynm/service": patch
"@ynm/mcp": patch
"@ynm/cli": patch
---

Local clients no longer offer `memory_people` actions that always failed (ynm #288). Over stdio, where nobody is signed in, `ynm serve` leaves `memory_people` out. The Pi extension offers `whoami` alone: run `ynm client install pi` again to get it. A hosted server is unchanged.

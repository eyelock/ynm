---
"@ynm/telemetry": patch
"@ynm/mcp": patch
"@ynm/cli": patch
---

With no `ynr serve` running, ynm now keeps its own files in the laptop ynr spool within 256 MiB and 50,000 files, removing the oldest about once an hour (a few times in a row while catching up) and counting each removal in `.ynm.trim`. Create the spool once with `ynr init`, or `mkdir -p -m 700 "${XDG_STATE_HOME:-$HOME/.local/state}/ynr/spool/local"` (ynm #260).

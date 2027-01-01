---
"@ynm/cli": patch
"@ynm/index": patch
"@ynm/service": patch
---

Seats or sessions that start together no longer begin with no memory while the index is being
built or updated. An opening of the index waits up to 5 seconds for another process; a read that
still cannot update it uses the index as it is, or the store. If the store cannot be opened or
read either, the session-start block says so in one line.

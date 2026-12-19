---
"@ynm/service": patch
---

A remote mount whose stored sign-in the hosted store refuses (an expired sign-in that cannot be refreshed, or one that was revoked) now fails with its own message and an error span (`RemoteSignInRefusedError`), instead of reading as not signed in and being skipped. A trailing slash in a mount url no longer signs it out (ynm #234).

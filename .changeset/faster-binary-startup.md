---
"@ynm/cli": patch
---

The released binary starts faster. A hook now runs without loading the command-line framework and
commands first, and binaries built for the build machine's own platform (darwin/arm64 and
linux/amd64) ship V8's code cache.

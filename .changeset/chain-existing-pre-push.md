---
"@ynm/service": minor
"@ynm/cli": minor
---

`ynm init` no longer leaves a repository's own pre-push hook alone and ynm's check out: when a pre-push hook already exists (a plain hook, lefthook, husky's generated shim, or a `core.hooksPath` directory), init chains to it. The existing hook runs first, kept beside ynm's as `pre-push.ynm-prev`; if it fails the push stops and ynm's check does not run; then `ynm sync --quiet` runs. `git status --porcelain` is unchanged, so a hook that is tracked, or in an un-ignored directory inside the work tree, is still left alone with a note (part 3 of ynm #128).

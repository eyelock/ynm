---
"@ynm/service": patch
"@ynm/cli": patch
---

`ynm client install` keeps a hook you have changed. It looked for its exact line, so after you added `--namespace` to `ynm hook session-start` it added the plain one back beside it and everything loaded again. Now any `ynm hook <event>` already there counts as present, in the Claude Code settings file or ynh harness being written. A Claude Code project install also looks in the team's and your user settings, and adds no hook they already run; a `--scope user` install does not look at project settings. Affects anyone who changed a hook and ran `ynm client install` (or `ynm init`) again: remove the extra plain hook by hand, as ynm does not remove it.

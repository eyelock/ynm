---
"@ynm/cli": minor
"@ynm/service": minor
---

Session settings: `YNM_NAMESPACE` says where a note with no namespace is saved and
`YNM_CONTEXT_NAMESPACES` what loads when none is named. `ynm client install claude-code|ynh`
writes them with `--save-namespace` and `--load-namespace`. A ynh install writes nothing and fails when the
settings are not sure to reach ynm on one of the harness's ynm hook lines.

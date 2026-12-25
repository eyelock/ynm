---
"@ynm/service": patch
"@ynm/cli": patch
---

The `ynm-memory` skill and ynh harness are renamed `ynm-agent`, and the skill moves to
`.agents/skills/ynm-agent` in ynm's repository.

- A ynh harness of your own that includes `skills/ynm-memory` with no tag or commit ref fails at
  `ynh run` after its next fetch. Upgrade ynm first: v0.6.6 and earlier write the old include again.
  Then run `ynm client install ynh` in the harness, and `ynh trust accept <id>`. Your other includes of the ynm repository are now kept,
  as are your other picks in the replaced include. A pin on a tag without the skill is replaced too.
- A ynm harness installed as `ynm-memory` keeps that id after `ynh update`. For the new name,
  `ynh uninstall` it by the id `ynh ls` shows, then install again.
- `ynm client install pi` writes the new skill and deletes the old one only when it is exactly as
  a release wrote it, and `ynm client plan pi` shows the delete. An edited or linked copy is kept,
  with a note.
- `ynm client status` now reads an installed ynh harness's hooks and environment pass-through
  from the right file, and names harnesses by the id `ynh` takes.

The repository is also a plugin marketplace with two plugins: `ynm-guide`, for using ynm, and
`ynm-dev`, for working on it.

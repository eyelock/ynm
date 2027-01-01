---
"@ynm/cli": minor
"@ynm/service": minor
"@ynm/store": minor
"@ynm/store-s3": minor
"@ynm/model": minor
---

`ynm move <from> <to>` renames a namespace, and everything under it, in the personal and project
stores, keeping ids, history, pins and links; a brief
and the owner's corrections to it go with their namespace. It is a dry run without `--yes`, refuses a name that
already has notes unless given `--merge`, and is safe to run twice.

# ynm for agents

This repository is ynm, persistent memory for coding agents. Read `CONTRIBUTING.md` for the
build, test and eval commands and the package layout; read `docs/adr/README.md` before changing
a design decision.

## Agent content

Everything this repository ships for agents is under `.agents/`:

| Path | What it is |
|---|---|
| `.agents/skills/ynm-guide/` | the one skill for people **using** ynm. The `ynm-guide` plugin (the manifests at the repository root) is this skill alone |
| `.agents/skills/` (the rest) | the `ynm-dev`, `ynm-build`, `ynm-deploy` and `ynm-release` skills for people **developing** ynm, and `ynm-agent`, the generated skill ynm installs into working agents. The `ynm-dev` plugin is the whole `.agents/` folder |
| `.agents/harness/plugin.json` | the `ynm-dev` harness: all of the above, plus sensors, profiles and focuses |

## Rules

Rules that are easy to get wrong:

- Never commit to `main` or `develop`. Branch from `develop` as `feat/…`, `fix/…` or `docs/…`
  and open a pull request into `develop` (CONTRIBUTING.md, "Branches and pull requests").
  Only `release/*` and `hotfix/*` go into `main`. Run the pre-push checklist there before any
  push, and wait for green CI before merging.

- Never read or print `.env` or any `*_API_KEY` variable. Load secrets into a shell with
  `set -a && . ./.env && set +a` if a command needs them.
- Model-backed evals cost money. They are opt-in (`YNM_EVAL_CALIBRATED=1`, `YNM_EVAL_CLAUDE_CLI=1`)
  and small by default; do not raise their sizes.
- Milestone ids belong only in gate files and ADR history lines.
- `docs/adr` is the design record; `.claude/plans` is scratch and is never committed.

---
name: ynm-dev
description: For changing the source code of ynm, in this repository. Says where the business logic and each feature live (MCP tools, CLI commands, store providers, indexes, client adapters, agent hooks), how tools and CLI stay in parity, and what a change must ship with. Use when someone asks where code goes in this codebase, adds or changes a feature, tool, adapter or provider, or hits a failing test there. Not for installing or using ynm.
---

# dev

The build, test and release commands are in `CONTRIBUTING.md` and the `Makefile` at the repository
root: read them there. What follows is where things live and what a change must ship with. For why
something works the way it does, start at `docs/adr/README.md` and read the ADR it points to.

- Business logic lives only in `packages/service`. An MCP tool is one entry in `TOOL_SPECS`
  (`packages/service/src/tools.ts`); the CLI command is generated from the same Zod schema, and the
  parity test in `packages/evals/src/tier1/parity` fails if they diverge.
- Store providers implement `RecordLog` and must pass `runRecordLogConformance`
  (`packages/store/src/testing/conformance.ts`). Indexes implement `MemoryIndex` and pass the index
  conformance suite.
- A change ships with: unit tests in its package, a tutorial step with an Expected block when it is
  user-visible (`docs/tutorial`), a how-to or reference update, and a new ADR if it changes a decision.
- Client integrations are adapters in `packages/service/src/clients/`; `ynm init` runs the
  project-scope plan of every adapter whose project footprint is present, so a new adapter or a new file it writes shows up in
  init's report and in the tutorials. Agent hooks (`ynm hook`) live in
  `packages/service/src/hooks/`; a hook must print only JSON and always exit 0.
- Do not put milestone ids in code or tests. Keep secrets out of config; they load from `~/.ynm/env`
  or the repo `.env`.
- Verify with `make verify`, then `make test-tutorials`.

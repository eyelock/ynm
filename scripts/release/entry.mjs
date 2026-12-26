// Entry point of the release bundle (scripts/release/bundle.mjs), never run unbundled.
// oclif normally reads package.json from disk and imports the explicit command map by path;
// the bundle has neither, so cli.mjs builds the root plugin from an in-memory package.json and
// hands it the command map directly. No top-level await: the same file becomes the CommonJS
// main script of the single-executable binary.
import { runHookFast } from "../../packages/cli/dist/lib/hook.js";
import { embedGuidance } from "../../packages/model/dist/guidance/index.js";
import sessionStart from "../../packages/model/src/guidance/session-start.md";
import whenToPromote from "../../packages/model/src/guidance/when-to-promote.md";
import whenToRemember from "../../packages/model/src/guidance/when-to-remember.md";

embedGuidance({
  "session-start": sessionStart,
  "when-to-remember": whenToRemember,
  "when-to-promote": whenToPromote,
});

async function main() {
  // Client hooks fire every turn: `ynm hook <event>` skips oclif's startup (ADR-016).
  if (process.argv[2] === "hook" && (await runHookFast(process.argv.slice(2)))) return;
  const { runCli } = await import("./cli.mjs");
  await runCli();
}

main();

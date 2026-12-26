// Everything the release bundle runs that is not a hook: oclif and the command map. entry.mjs
// imports this only after the hook fast path, so esbuild leaves all of it uninitialised for a
// hook (ADR-016).
import { dirname } from "node:path";
import { Config, execute, Plugin } from "@oclif/core";
import { COMMANDS } from "../../packages/cli/dist/commands/index.js";

// Replaced at build time with the CLI's package.json, trimmed to what oclif reads.
const pjson = YNM_PJSON;

export async function runCli() {
  const root = dirname(process.execPath);
  const plugin = new Plugin({ isRoot: true, pjson, root, ignoreManifest: true });
  // oclif's explicit strategy imports `oclif.commands.target` from disk on first use and caches
  // the result here. Seeding the cache is the only way to supply the map in memory.
  plugin.commandCache = COMMANDS;
  await plugin.load();
  const config = await Config.load({ root, pjson, plugins: new Map([[pjson.name, plugin]]) });
  await execute({ loadOptions: config });
}

// Regenerates checked-in client artefacts from the service (ADR-013): the ynh harness, the
// ynm-agent skill and the Pi extension.
import { mkdirSync, writeFileSync } from "node:fs";
import { piExtensionSource } from "../packages/service/dist/clients/pi.js";
import { SKILL_NAME, ynmSkill } from "../packages/service/dist/clients/skill.js";
import { ynhPlugin } from "../packages/service/dist/clients/ynh.js";
import pkg from "../packages/cli/package.json" with { type: "json" };

const plugin = ynhPlugin({ version: pkg.version, transport: { kind: "stdio", command: "ynm", args: ["serve"] } });
mkdirSync("integrations/ynh/.agents/harness", { recursive: true });
writeFileSync("integrations/ynh/.agents/harness/plugin.json", `${JSON.stringify(plugin, null, 2)}\n`);
mkdirSync(`.agents/skills/${SKILL_NAME}`, { recursive: true });
writeFileSync(`.agents/skills/${SKILL_NAME}/SKILL.md`, ynmSkill());
mkdirSync("integrations/pi", { recursive: true });
writeFileSync("integrations/pi/ynm.ts", piExtensionSource());
console.log("wrote .agents/skills/ynm-agent/, integrations/ynh/ and integrations/pi/");

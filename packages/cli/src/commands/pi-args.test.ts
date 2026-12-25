import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Parser } from "@oclif/core";
import { piExtensionSource, TOOL_SPECS, type ToolSpec } from "@ynm/service";
import { z } from "zod";
import { COMMANDS } from "./index.js";

type Json = { type?: string; enum?: unknown[]; items?: Json; anyOf?: Json[] };

/** Values to try for one param: every enum value, both booleans, one of anything else. */
function samples(s: Json): unknown[] {
  if (s.anyOf) return samples(s.anyOf.find((x) => x.type !== "null") ?? {});
  if (s.enum) return s.enum;
  if (s.type === "boolean") return [true, false];
  if (s.type === "integer" || s.type === "number") return [1];
  if (s.type === "array") return [[samples(s.items ?? {})[0]]];
  if (s.type === "object") return [{ k: "v" }];
  return ["x"];
}

/** The tools' params: all of them together, then each value of each on top of that. */
function paramSets(spec: ToolSpec): Array<Record<string, unknown>> {
  const json = z.toJSONSchema(spec.input, { io: "input", unrepresentable: "any" }) as {
    properties?: Record<string, Json>;
  };
  const props = Object.entries(json.properties ?? {});
  const all = Object.fromEntries(props.map(([k, v]) => [k, samples(v)[0]]));
  return [all, ...props.flatMap(([k, v]) => samples(v).map((value) => ({ ...all, [k]: value })))];
}

type ArgsFor = (command: string, params: Record<string, unknown>) => string[];

let dir: string;
let argsFor: ArgsFor;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ynm-pi-args-"));
  writeFileSync(join(dir, "typebox.mjs"), "export const Type = {};\n");
  writeFileSync(
    join(dir, "ynm.mjs"),
    stripTypeScriptTypes(
      piExtensionSource().replace('from "@earendil-works/pi-ai"', 'from "./typebox.mjs"')
    )
  );
  ({ argsFor } = (await import(pathToFileURL(join(dir, "ynm.mjs")).href)) as { argsFor: ArgsFor });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Parses a command line as the command itself would: an unknown flag or argument throws. */
async function parse(line: string[]) {
  const [id, ...argv] = line;
  const command = COMMANDS[id as keyof typeof COMMANDS];
  return Parser.parse(argv, {
    flags: { ...command.flags },
    args: "args" in command ? command.args : {},
    strict: true,
  });
}

describe("the Pi extension's command lines against the CLI's definitions", () => {
  it.each(TOOL_SPECS.map((spec) => [spec.name, spec] as const))(
    "%s: every param is one the command takes",
    async (_name, spec) => {
      for (const params of paramSets(spec))
        await expect(parse(argsFor(spec.command, params))).resolves.toBeDefined();
    }
  );

  it("puts positional params in the command's order", async () => {
    const brief = argsFor("brief", { reason: "r", item: "i", namespace: "n", action: "remove" });
    expect((await parse(brief)).args).toEqual({ action: "remove", namespace: "n", item: "i" });
    const session = argsFor("session", { sessionId: "s", action: "end", expire: false });
    expect((await parse(session)).args).toEqual({ action: "end", sessionId: "s" });
    expect((await parse(argsFor("people", { action: "whoami" }))).args).toEqual({
      action: "whoami",
    });
  });

  it("fails on a flag the command does not have", async () => {
    await expect(parse(argsFor("context", { nothing: "x" }))).rejects.toThrow("--nothing");
  });
});

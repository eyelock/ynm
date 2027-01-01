import { Args, Flags } from "@oclif/core";
import type { MoveReport } from "@ynm/service";
import { YnmCommand } from "../lib/base.js";

function describeMove(r: MoveReport): string {
  const lines: string[] = [];
  for (const m of r.mounts) {
    lines.push(`${m.mount} (${m.level}): ${m.memories} memories, ${m.records} records`);
    for (const n of m.namespaces) lines.push(`  ${n.from} -> ${n.to}: ${n.memories}`);
    if (m.targetMemories) lines.push(`  ${r.to} already holds ${m.targetMemories} memories`);
    if (m.unreadable) lines.push(`  ${m.unreadable} unreadable line(s) stay in ${r.from}`);
  }
  for (const id of r.remotes) lines.push(`${id} is a hosted store and was not looked at`);
  const total = r.mounts.reduce((n, m) => n + m.memories, 0);
  if (r.mounts.every((m) => m.records === 0)) lines.push(`nothing to move: ${r.from} has no notes`);
  else if (r.applied) lines.push(`moved ${total} memories from ${r.from} to ${r.to}`);
  else lines.push("dry run, nothing changed; re-run with --yes to move");
  return lines.join("\n");
}

export default class Move extends YnmCommand {
  static override description =
    "Move a namespace to a new name, keeping ids, history, pins and links (a dry run without --yes)";
  static override examples = [
    "<%= config.bin %> <%= command.id %> team/old team/new",
    "<%= config.bin %> <%= command.id %> team/old team/new --yes",
  ];
  static override args = {
    from: Args.string({
      ignoreStdin: true,
      required: true,
      description: "Namespace to move, with everything under it",
    }),
    to: Args.string({ ignoreStdin: true, required: true, description: "Its new name" }),
  };
  static override flags = {
    ...YnmCommand.baseFlags,
    merge: Flags.boolean({
      description: "Move even though the new name already has notes",
      default: false,
    }),
    yes: Flags.boolean({ description: "Make the move", default: false }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Move);
    const { ynm } = await this.open(flags);
    const report = await ynm.moveNamespace({
      from: args.from,
      to: args.to,
      merge: flags.merge,
      apply: flags.yes,
    });
    this.emit(flags.json, report, () => describeMove(report));
  }
}

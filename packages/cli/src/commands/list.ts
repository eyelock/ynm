import { Flags } from "@oclif/core";
import { RecordFilterSchema, withoutShareSources } from "@ynm/model";
import { YnmCommand } from "../lib/base.js";
import { flagsFromSchema, inputFromFlags } from "../lib/flags.js";
import { withRecency } from "../lib/recency.js";

export default class List extends YnmCommand {
  static override description = "List memories (folded, newest first) across mounts";
  static override examples = [
    "<%= config.bin %> <%= command.id %>",
    "<%= config.bin %> <%= command.id %> --type procedural --level distributed --json",
  ];
  static override flags = {
    ...YnmCommand.baseFlags,
    ...flagsFromSchema(RecordFilterSchema),
    mount: Flags.string({ description: "Only this mount" }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(List);
    const { json, cwd, mount, ...rest } = flags;
    const filter = inputFromFlags(RecordFilterSchema, rest);
    const { ynm } = await this.open({ cwd });
    const memories = (await ynm.list({ ...filter, mount })).map(withoutShareSources);
    const authors = await Promise.all(
      memories.map((m) => ynm.authorOf(m.current.provenance.actor))
    );
    this.emit(json, withRecency(memories), () =>
      memories.length
        ? memories
            .map(
              (m, i) =>
                `${m.memoryId}  ${m.type.padEnd(10)} ${m.level.padEnd(11)} ${m.namespace.padEnd(24)} ${m.pinned ? "* " : ""}${m.current.summary ?? ""}${authors[i] ? `  (${authors[i]})` : ""}`
            )
            .join("\n")
        : "no memories"
    );
  }
}

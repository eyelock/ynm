import { Args, Flags } from "@oclif/core";
import { YnmCommand } from "../lib/base.js";

export default class Pin extends YnmCommand {
  static override description =
    "Pin a memory so it goes into the context block first (or unpin it)";
  static override examples = [
    "<%= config.bin %> <%= command.id %> 01J...",
    "<%= config.bin %> <%= command.id %> 01J... --unpin",
  ];
  static override args = {
    memoryId: Args.string({ ignoreStdin: true, required: true, description: "Memory id" }),
  };
  static override flags = {
    ...YnmCommand.baseFlags,
    unpin: Flags.boolean({ description: "Remove the pin", default: false }),
    mount: Flags.string({
      description:
        "Mount that holds the memory, as recall shows it; required for a memory in a hosted store",
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Pin);
    const { ynm } = await this.open(flags);
    const r = await ynm.pin(args.memoryId, !flags.unpin, flags.mount);
    this.emit(flags.json, r, () => `${flags.unpin ? "unpinned" : "pinned"} ${r.memoryId}`);
  }
}

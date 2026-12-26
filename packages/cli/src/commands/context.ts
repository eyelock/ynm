import { Flags } from "@oclif/core";
import { ContextQuerySchema } from "@ynm/model";
import { CONTEXT_SIZE_ENV, chooseContextSize, emptyContextNote } from "@ynm/service";
import { YnmCommand } from "../lib/base.js";
import { flagsFromSchema, inputFromFlags } from "../lib/flags.js";

export default class Context extends YnmCommand {
  static override description =
    "Print the session-start memory block: pinned first, then ranked, within a size or token budget";
  static override examples = [
    "<%= config.bin %> <%= command.id %>",
    "<%= config.bin %> <%= command.id %> --memory small",
    '<%= config.bin %> <%= command.id %> --text "release" --budget-tokens 800',
    "<%= config.bin %> <%= command.id %> --namespace user/sam --namespace project/api=25%",
  ];
  static override flags = {
    ...YnmCommand.baseFlags,
    ...flagsFromSchema(ContextQuerySchema, { exclude: ["size"] }),
    // Not an enum flag: an unknown size is reported and passed over, never an error.
    memory: Flags.string({
      description:
        "Block size, small (3000 characters), medium (6000) or large (10000); else AGENT_MEMORY_SIZE, else config context.size",
    }),
    namespace: Flags.string({
      multiple: true,
      description:
        "Load only these namespaces (repeatable), each as <namespace> or <namespace>=<percent>% of the budget",
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(Context);
    const { json, cwd, memory: flag, ...rest } = flags;
    const q = inputFromFlags(ContextQuerySchema, rest);
    const { ynm, loaded } = await this.open({ cwd });
    // An explicit token budget stands against a size from the environment or config.
    const size = chooseContextSize({
      flag,
      env: q.budgetTokens ? undefined : process.env[CONTEXT_SIZE_ENV],
      config: q.budgetTokens ? undefined : loaded.config.context.size,
    });
    const block = await ynm.context(size ? { ...q, size } : q);
    this.emit(json, block, () => block.markdown || emptyContextNote(block.truncated));
    this.noteLeftOut(ynm);
  }
}

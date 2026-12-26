import { Args, Flags } from "@oclif/core";
import { type BriefCorrectResult, briefCorrect } from "@ynm/service";
import { YnmCommand } from "../lib/base.js";

export default class Brief extends YnmCommand {
  static override description =
    "List a namespace's brief with each item's sources, or remove or rewrite an item. A later dream does not write a corrected item back unless a newer memory supports it.";
  static override examples = [
    "<%= config.bin %> <%= command.id %> list common",
    '<%= config.bin %> <%= command.id %> remove common 3f9a0c1d2e4b5a69 --reason "no longer true"',
    '<%= config.bin %> <%= command.id %> rewrite common 3f9a0c1d2e4b5a69 --text "Tag from main only." --reason "too broad"',
  ];
  static override args = {
    action: Args.string({
      ignoreStdin: true,
      required: true,
      options: ["list", "remove", "rewrite"],
      description: "list, remove or rewrite",
    }),
    namespace: Args.string({
      ignoreStdin: true,
      required: true,
      description: "The namespace whose brief it is",
    }),
    item: Args.string({ ignoreStdin: true, description: "Item id from list (remove, rewrite)" }),
  };
  static override flags = {
    ...YnmCommand.baseFlags,
    text: Flags.string({ description: "The item's new text (rewrite)" }),
    reason: Flags.string({ description: "Why (remove, rewrite)" }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Brief);
    const { json, cwd, ...rest } = flags;
    if (args.action !== "list") {
      if (!args.item) this.error(`${args.action} needs an item id`, { exit: 2 });
      if (!rest.reason) this.error(`${args.action} needs --reason`, { exit: 2 });
      if (args.action === "rewrite" && !rest.text) this.error("rewrite needs --text", { exit: 2 });
    }
    const { ynm } = await this.open({ cwd });
    const result = await briefCorrect(ynm, { ...args, ...rest });
    this.emit(json, result, () => human(args.action, result));
  }
}

function human(action: string, { namespace, briefs }: BriefCorrectResult): string {
  if (!briefs.length) return `no brief of ${namespace}`;
  const done = action === "list" ? [] : [`${action === "remove" ? "removed" : "rewrote"} the item`];
  return [
    ...done,
    ...briefs.flatMap((b) => [
      `brief of ${namespace} in ${b.mount} (${b.level})`,
      ...(b.items.length
        ? b.items.flatMap((i) => [
            `${i.rank}. [${i.id}] (${i.kind}) ${i.text}`,
            ...i.sources.map(
              (s) =>
                `     ${s.memoryId} ${s.date ?? ""} ${s.content?.replace(/\s+/g, " ").slice(0, 100) ?? "(not here)"}`
            ),
          ])
        : ["no items"]),
    ]),
  ].join("\n");
}

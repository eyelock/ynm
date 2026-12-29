import { Args } from "@oclif/core";
import { type ShareConsentResult, shareConsent } from "@ynm/service";
import { YnmCommand } from "../lib/base.js";

export default class Consent extends YnmCommand {
  static override description =
    "Say yes or no, for a namespace, to sharing an idea its memories led to. list shows each waiting candidate beside that namespace's own memories. No answer is not a yes. Needs dream.share.consent.";
  static override examples = [
    "<%= config.bin %> <%= command.id %> list project/site",
    "<%= config.bin %> <%= command.id %> yes project/site 01J...",
    "<%= config.bin %> <%= command.id %> no project/site 01J...",
  ];
  static override args = {
    action: Args.string({
      ignoreStdin: true,
      required: true,
      options: ["list", "yes", "no"],
      description: "list, yes or no",
    }),
    namespace: Args.string({
      ignoreStdin: true,
      required: true,
      description: "The namespace that is asked",
    }),
    candidate: Args.string({ ignoreStdin: true, description: "Candidate id from list (yes, no)" }),
  };
  static override flags = { ...YnmCommand.baseFlags };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Consent);
    if (args.action !== "list" && !args.candidate)
      this.error(`${args.action} needs a candidate id`, { exit: 2 });
    const { ynm } = await this.open({ cwd: flags.cwd });
    const result = await shareConsent(ynm, args);
    this.emit(flags.json, result, () => human(args.action, result));
  }
}

function human(action: string, { asked, candidates, namespace }: ShareConsentResult): string {
  if (!asked) return "no namespace is asked: dream.share.consent is off";
  if (action !== "list") return `answered ${action} for ${namespace}`;
  if (!candidates.length) return "nothing to answer";
  return candidates
    .flatMap((c) => [
      `${c.id}  ${c.text}  [${c.answer ?? "not answered"}${c.until ? `; until ${c.until}` : ""}]`,
      ...c.sources.map(
        (s) => `     ${s.memoryId} ${s.date} ${s.content.replace(/\s+/g, " ").slice(0, 100)}`
      ),
    ])
    .join("\n");
}

import { Args, Flags } from "@oclif/core";
import { isShareCandidate, type ShareAnswers } from "@ynm/model";
import { YnmCommand } from "../lib/base.js";
import { withRecency } from "../lib/recency.js";

const answered = ({ yes, no, unanswered, open }: ShareAnswers): string =>
  `; ${yes} yes, ${no} no, ${unanswered} not answered${open ? "" : ", time to answer over"}`;

export default class Review extends YnmCommand {
  static override description = "List memories flagged for review, or clear a flag after deciding";
  static override examples = [
    "<%= config.bin %> <%= command.id %> list",
    "<%= config.bin %> <%= command.id %> clear 01J...",
  ];
  static override args = {
    action: Args.string({
      ignoreStdin: true,
      required: true,
      options: ["list", "clear"],
      description: "list or clear",
    }),
    memoryId: Args.string({ ignoreStdin: true, description: "Memory id (for clear)" }),
  };
  static override flags = {
    ...YnmCommand.baseFlags,
    mount: Flags.string({
      description:
        "list: only this mount. clear: the mount that holds the memory; required for a hosted store",
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Review);
    const { ynm } = await this.open(flags);
    if (args.action === "clear") {
      if (!args.memoryId) this.error("memoryId required", { exit: 2 });
      const r = await ynm.annotate({
        memoryId: args.memoryId,
        mount: flags.mount,
        needsReview: false,
        reason: "reviewed",
      });
      this.emit(flags.json, r, () => `cleared review flag on ${r.memoryId}`);
      return;
    }
    const q = await ynm.reviewQueue(flags.mount);
    const authors = await Promise.all(q.map((m) => ynm.authorOf(m.current.provenance.actor)));
    this.emit(flags.json, withRecency(q), () =>
      q.length
        ? q
            .map(
              (m, i) =>
                `${m.memoryId}  ${m.type.padEnd(10)} ${m.mount.padEnd(9)} ${m.current.summary ?? ""}${isShareCandidate(m) ? `  [found in ${m.current.data?.namespaces} namespaces${m.answers ? answered(m.answers) : ""}]` : ""}${authors[i] ? `  (${authors[i]})` : ""}`
            )
            .join("\n")
        : "nothing to review"
    );
  }
}

import { Args, Flags } from "@oclif/core";
import { isShareCandidate, type ShareAnswers } from "@ynm/model";
import { type ApproveResult, review } from "@ynm/service";
import { YnmCommand } from "../lib/base.js";
import { withRecency } from "../lib/recency.js";

const answered = ({ yes, no, unanswered, open }: ShareAnswers): string =>
  `; ${yes} yes, ${no} no, ${unanswered} not answered${open ? "" : ", time to answer over"}`;

export default class Review extends YnmCommand {
  static override description =
    "List memories flagged for review, clear a flag after deciding, or approve or reject a proposed shared memory";
  static override examples = [
    "<%= config.bin %> <%= command.id %> list",
    "<%= config.bin %> <%= command.id %> clear 01J...",
    "<%= config.bin %> <%= command.id %> approve 01J...",
    '<%= config.bin %> <%= command.id %> reject 01J... --reason "too general to help"',
  ];
  static override args = {
    action: Args.string({
      ignoreStdin: true,
      required: true,
      options: ["list", "clear", "approve", "reject"],
      description: "list, clear, approve or reject",
    }),
    memoryId: Args.string({ ignoreStdin: true, description: "Memory id (clear, approve, reject)" }),
  };
  static override flags = {
    ...YnmCommand.baseFlags,
    mount: Flags.string({
      description:
        "list: only this mount. clear: the mount that holds the memory; required for a hosted store. approve: the shared mount to write to",
    }),
    reason: Flags.string({ description: "reject: why" }),
    namespace: Flags.string({
      description: "approve: the shared namespace to write to (default common)",
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Review);
    const { ynm } = await this.open(flags);
    if (args.action !== "list") {
      if (!args.memoryId) this.error("memoryId required", { exit: 2 });
      if (args.action === "reject" && !flags.reason)
        this.error("reject needs --reason", { exit: 2 });
      const r = await review(ynm, {
        action: args.action,
        memoryId: args.memoryId,
        reason: flags.reason,
        namespace: flags.namespace,
        mount: flags.mount,
      });
      this.emit(flags.json, r, () => {
        if (args.action === "clear") return `cleared review flag on ${args.memoryId}`;
        if (args.action === "reject") return `rejected ${args.memoryId}`;
        const a = r as ApproveResult;
        return `approved: shared as ${a.memoryId} in ${a.namespace} (${a.mount}); ${a.covered} memories covered`;
      });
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

import { Flags } from "@oclif/core";
import { ConsolidateInputSchema } from "@ynm/model";
import { Lifecycle, runAutoDream } from "@ynm/service";
import { YnmCommand } from "../lib/base.js";
import { flagsFromSchema, inputFromFlags } from "../lib/flags.js";

/** Passes that ask the model; a dry run without --judge only counts their candidates. */
const MODEL_PASSES = new Set(["promote", "dedupe", "contradict", "reflect", "brief", "share"]);

export default class Dream extends YnmCommand {
  static override description =
    "Run consolidation passes: expire, promote, dedupe, contradict, reflect, normalise, brief, share. Judged by the configured Judge; uncalibrated judges flag for review instead of acting. --dry-run calls no model and lists each pass's candidates; add --judge to see the verdicts.";
  static override examples = [
    "<%= config.bin %> <%= command.id %>",
    "<%= config.bin %> <%= command.id %> --dry-run --json",
    "<%= config.bin %> <%= command.id %> --dry-run --judge",
  ];
  static override flags = {
    ...YnmCommand.baseFlags,
    ...flagsFromSchema(ConsolidateInputSchema),
    auto: Flags.boolean({
      description:
        "The run the Stop hook starts (dream.brief.trigger): the brief pass over exactly --namespace, one at a time, its outcome shown by status",
      dependsOn: ["namespace"],
      exclusive: ["dry-run", "judge", "max-pairs"],
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(Dream);
    const { json, cwd, auto, ...rest } = flags;
    if (auto) return this.runAuto(json, cwd, (rest as { namespace: string }).namespace);
    const input = inputFromFlags(ConsolidateInputSchema, rest);
    const { ynm } = await this.open({ cwd });
    const report = await new Lifecycle(ynm).consolidate(input);
    this.emit(
      json,
      report,
      () =>
        [
          ...Object.entries(report.passes).map(([name, p]) =>
            report.full && !report.full.judged && MODEL_PASSES.has(name) && p.candidates > 0
              ? `${name}: ${p.candidates} candidates (not judged; add --judge)${
                  p.changed.length ? `, ${p.changed.length} would change` : ""
                }`
              : `${name}: ${p.changed.length}/${p.candidates} ${report.dryRun ? "would change" : "changed"}`
          ),
          ...(report.full?.fresh === 0
            ? [
                // The brief pass keeps its own marks, so it can have work when nothing is fresh.
                report.passes.brief || report.passes.share
                  ? `nothing new to judge since the last run; the ${report.passes.brief ? "brief" : "share"} pass still had work`
                  : "nothing new since the last run; only expiry ran",
              ]
            : []),
        ].join("\n") || "no passes ran"
    );
  }

  private async runAuto(json: boolean, cwd: string | undefined, namespace: string): Promise<void> {
    const { ynm, loaded, worktree } = await this.open({ cwd });
    const result = await runAutoDream(ynm, namespace, {
      home: loaded.home,
      repo: worktree.mainRepoPath,
    });
    this.emit(json, { namespace, ...result }, () => {
      if (result.running) return `${namespace}: a dream is already running`;
      return result.error ? `${namespace}: failed: ${result.error}` : `${namespace}: dreamed`;
    });
    if (!result.running && result.error) process.exitCode = 1;
  }
}

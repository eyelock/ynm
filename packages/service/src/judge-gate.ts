import type { DreamConfig, Level } from "@ynm/model";
import { HeuristicJudge, type Judge, type Models, WriterEmulatedJudge } from "@ynm/models";

/**
 * The one gate between memory text and a judge: ask it for the judge before sending anything.
 * A hosted judge may see only distributed memories, unless the user set
 * `dream.hostedJudgePersonal`. `levels` are those of every memory whose text would be sent (on
 * recall, of every candidate, since the query goes too). Otherwise the answer is the judge built
 * on the writer, else the heuristic: both are uncalibrated, so they flag for review and never act,
 * and write and recall, which need a calibrated judge, call neither.
 */
export function judgeFor(
  models: Pick<Models, "judge" | "writer">,
  config: Pick<DreamConfig, "hostedJudgePersonal"> | undefined,
  levels: Iterable<Level>
): Judge {
  const { judge, writer } = models;
  if (!judge.hosted || config?.hostedJudgePersonal) return judge;
  if ([...levels].every((l) => l === "distributed")) return judge;
  return writer.name === "none" ? new HeuristicJudge() : new WriterEmulatedJudge(writer);
}

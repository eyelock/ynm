import { BriefSchema } from "@ynm/model";
import { HeuristicJudge, WriterEmulatedJudge } from "@ynm/models";
import { dream } from "@ynm/service";
import { recordMetric } from "../../baseline.js";
import { availableWriter, seeded } from "../support.js";

const EPISODES = [
  "Release 1.2 on 2026-08-04 slipped by two days because the integration gate was skipped.",
  "Release 1.3 on 2026-08-18 slipped because a hotfix bypassed the integration gate.",
  "Release 1.4 on 2026-09-01 slipped because the integration gate was skipped again.",
];

/** A rule drawn from repeated episodes (ADR-006). Needs a writer; skipped without one. */
describe("tier2 consolidation: the brief pass draws a rule from repeated episodes", () => {
  const writer = availableWriter();
  it.skipIf(writer.name === "none")(
    "writes one rule that cites the episodes and names what repeats",
    async () => {
      const judge = writer.name === "none" ? new HeuristicJudge() : new WriterEmulatedJudge(writer);
      const { ynm, config, now } = await seeded({ seed: 3, count: 0 }, judge, writer);
      const ids: string[] = [];
      for (const content of EPISODES)
        ids.push(
          (await ynm.remember({ type: "episodic", content, namespace: "user/eval" })).memoryId
        );
      await dream(ynm, { passes: ["brief"] }, { judge, writer, config, now });
      const [made] = await ynm.list({ type: "reflective", includeTombstoned: false });
      const items = BriefSchema.safeParse(made?.current.data).data?.items ?? [];
      const rules = items.filter(
        (i) =>
          i.kind === "rule" &&
          /gate/i.test(i.text) &&
          i.sources.filter((s) => ids.includes(s)).length >= 2
      );
      console.info(`brief: ${items.map((i) => `[${i.kind}] ${i.text}`).join(" | ")}`);
      recordMetric(
        { name: `brief-rule-drawn:${writer.name}`, size: 1, value: rules.length ? 1 : 0 },
        0.5
      );
      expect(rules.length).toBeGreaterThan(0);
    },
    900_000
  );
});

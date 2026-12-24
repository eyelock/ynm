import type { ContextBlock } from "@ynm/index";
import type { ConsolidateInput, SessionEndInput, SessionStartInput } from "@ynm/model";
import {
  ConsolidateInputSchema,
  normalizeSessionId,
  SessionEndInputSchema,
  SessionStartInputSchema,
  sessionNamespace,
  ulid,
} from "@ynm/model";
import { dream } from "./dream/engine.js";
import type { DreamReport } from "./dream/types.js";
import { ForbiddenNamespaceError, type Ynm } from "./ynm.js";

/** ISO 8601 duration to milliseconds; enough for the TTL shapes the schema allows. */
export function durationMs(iso: string): number {
  const m =
    /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
      iso
    );
  if (!m) throw new Error(`bad duration ${iso}`);
  const [, y, mo, w, d, h, mi, s] = m.map((x) => (x ? Number(x) : 0));
  return (
    (((y ?? 0) * 365 + (mo ?? 0) * 30 + (w ?? 0) * 7 + (d ?? 0)) * 24 * 3600 +
      (h ?? 0) * 3600 +
      (mi ?? 0) * 60 +
      (s ?? 0)) *
    1000
  );
}

export interface SessionStartResult {
  sessionId: string;
  namespace: string;
  ttl: string;
  context: ContextBlock;
}

export interface ConsolidateReport {
  dryRun: boolean;
  passes: Record<string, { candidates: number; changed: string[] }>;
  /** Present when the full engine ran. */
  full?: DreamReport;
  /** Memories the caller may not change (ADR-019), left alone. Present on a caller's view only. */
  skipped?: string[];
}

/** Session lifecycle and the entry point to consolidation (ADR-006). */
export class Lifecycle {
  constructor(
    private readonly ynm: Ynm,
    private readonly now: () => Date = () => new Date()
  ) {}

  async start(raw: SessionStartInput | Record<string, unknown>): Promise<SessionStartResult> {
    const input = SessionStartInputSchema.parse(raw);
    const sessionId = normalizeSessionId(input.sessionId ?? ulid());
    const context = await this.ynm.context({
      namespace: input.namespace,
      size: input.size,
      budgetTokens: input.budgetTokens,
    });
    return { sessionId, namespace: sessionNamespace(sessionId), ttl: input.ttl, context };
  }

  async end(
    raw: SessionEndInput | Record<string, unknown>
  ): Promise<{ sessionId: string; expired: string[] }> {
    const input = SessionEndInputSchema.parse(raw);
    const expired = input.expire
      ? ((
          await this.consolidate({
            passes: ["expire"],
            namespace: sessionNamespace(input.sessionId),
          })
        ).passes.expire?.changed ?? [])
      : [];
    return { sessionId: input.sessionId, expired };
  }

  /** Runs consolidation passes (ADR-006); the full engine when models are configured, else expire only. */
  async consolidate(raw: ConsolidateInput | Record<string, unknown>): Promise<ConsolidateReport> {
    if (!this.ynm.caller && !this.ynm.sharedActor) return this.runConsolidate(this.ynm, raw);
    const skipped = new Set<string>();
    const report = await this.runConsolidate(this.skipping(skipped), raw);
    return { ...report, skipped: [...skipped] };
  }

  /**
   * The view a caller consolidates through: memories the caller may not change are left out of
   * every candidate list and counted as skipped (ADR-019), and an edit that is refused anyway
   * is skipped rather than failing the run.
   */
  private skipping(skipped: Set<string>): Ynm {
    const base = this.ynm;
    const view = Object.create(base) as Ynm;
    const skipRefused =
      <A extends { memoryId: string }, R>(edit: (input: A) => Promise<R>) =>
      async (input: A): Promise<R> => {
        try {
          return await edit.call(base, input);
        } catch (err) {
          if (!(err instanceof ForbiddenNamespaceError)) throw err;
          skipped.add(input.memoryId);
          return { memoryId: input.memoryId } as R;
        }
      };
    Object.assign(view, {
      list: async (f?: Parameters<Ynm["list"]>[0]) =>
        (await base.list(f)).filter((m) => {
          if (base.canAlter(m.namespace)) return true;
          skipped.add(m.memoryId);
          return false;
        }),
      supersede: skipRefused(base.supersede),
      annotate: skipRefused(base.annotate),
      forget: skipRefused(base.forget),
    });
    return view;
  }

  private async runConsolidate(
    ynm: Ynm,
    raw: ConsolidateInput | Record<string, unknown>
  ): Promise<ConsolidateReport> {
    const input = ConsolidateInputSchema.parse(raw);
    if (ynm.models && ynm.dreamConfig) {
      const full = await dream(ynm, input, {
        judge: ynm.models.judge,
        writer: ynm.models.writer,
        config: ynm.dreamConfig,
        now: this.now,
      });
      return {
        dryRun: full.dryRun,
        passes: Object.fromEntries(
          Object.entries(full.passes).map(([k, v]) => [
            k,
            { candidates: v.candidates, changed: v.changed },
          ])
        ),
        full,
      };
    }
    const report: ConsolidateReport = { dryRun: input.dryRun, passes: {} };
    if (input.passes.includes("expire"))
      report.passes.expire = await this.expireWorking(input.namespace, input.dryRun, ynm);
    return report;
  }

  /**
   * Expires a session's due working memory with the expire pass alone, never the model-backed
   * engine: cheap and idempotent, so a client hook may call it every turn.
   */
  async expireSession(sessionId: string): Promise<{ sessionId: string; expired: string[] }> {
    const { changed } = await this.expireWorking(sessionNamespace(sessionId), false);
    return { sessionId, expired: changed };
  }

  private async expireWorking(
    namespace: string | undefined,
    dryRun: boolean,
    ynm: Ynm = this.ynm
  ): Promise<{ candidates: number; changed: string[] }> {
    const changed: string[] = [];
    let candidates = 0;
    const now = this.now().getTime();
    for (const m of await ynm.list({ type: "working", namespace, includeTombstoned: false })) {
      const ttl = m.current.ttl;
      if (!ttl) continue;
      candidates += 1;
      if (Date.parse(m.updatedAt) + durationMs(ttl) <= now) {
        if (!dryRun) await ynm.forget({ memoryId: m.memoryId, reason: "expired" });
        changed.push(m.memoryId);
      }
    }
    return { candidates, changed };
  }
}

/**
 * What of its metrics ynm writes to a ynr spool (ADR-018). With no `ynr serve` cleaning the spool,
 * a write stays on disk until the folder limit removes it, so ynm writes less there than it sends
 * to an OTLP endpoint. Only loaded by `sdk.ts`.
 */
import { ExportResultCode } from "@opentelemetry/core";
import type { MetricData, PushMetricExporter, ResourceMetrics } from "@opentelemetry/sdk-metrics";
import {
  METRIC_YNM_TELEMETRY_EXPORT_FAILURES,
  METRIC_YNM_TELEMETRY_SPOOL_DROPPED,
  METRIC_YNM_TELEMETRY_SPOOL_ERRORS,
} from "./registry.gen.js";

/** How often a server writes its full set of metrics, changed or not. */
export const FULL_METRICS_MS = 12 * 60 * 60 * 1000;

const FAILURE_COUNTERS: ReadonlySet<string> = new Set([
  METRIC_YNM_TELEMETRY_EXPORT_FAILURES,
  METRIC_YNM_TELEMETRY_SPOOL_DROPPED,
  METRIC_YNM_TELEMETRY_SPOOL_ERRORS,
]);

/** `metrics` with only the data points `keep` accepts; a metric or scope left empty goes too. */
function select(
  metrics: ResourceMetrics,
  keep: (name: string, value: unknown) => boolean
): ResourceMetrics {
  const scopeMetrics = metrics.scopeMetrics
    .map((scope) => ({
      ...scope,
      metrics: scope.metrics
        .map(
          (m) =>
            ({
              ...m,
              dataPoints: m.dataPoints.filter((p) => keep(m.descriptor.name, p.value)),
            }) as MetricData
        )
        .filter((m) => m.dataPoints.length > 0),
    }))
    .filter((scope) => scope.metrics.length > 0);
  return { resource: metrics.resource, scopeMetrics };
}

/** The values alone, without the times that move at every collection. */
const valuesOf = (metrics: ResourceMetrics) =>
  JSON.stringify(
    metrics.scopeMetrics.flatMap((s) =>
      s.metrics.flatMap((m) => m.dataPoints.map((p) => [m.descriptor.name, p.attributes, p.value]))
    )
  );

/**
 * `inner`, given less to write. A command (`server` false) writes only the failure counters that
 * are not zero: its span already has its duration. A server writes its metrics, without the
 * failure counters at zero, only when a value changed since its last write, and its full set every
 * `FULL_METRICS_MS`, so its file does not look abandoned and every day has a value. The clock is
 * the wall clock, which also runs while the machine sleeps.
 */
export function quietMetrics(inner: PushMetricExporter, server: boolean): PushMetricExporter {
  let fullAt = Date.now();
  let written: string | undefined;
  return {
    export(metrics, done) {
      let out = select(metrics, (name, value) =>
        FAILURE_COUNTERS.has(name) ? value !== 0 : server
      );
      if (server) {
        const values = valuesOf(out);
        if (Date.now() - fullAt >= FULL_METRICS_MS) {
          fullAt = Date.now();
          out = metrics;
        } else if (values === written) {
          return done({ code: ExportResultCode.SUCCESS });
        }
        written = values;
      }
      if (out.scopeMetrics.length === 0) return done({ code: ExportResultCode.SUCCESS });
      inner.export(out, done);
    },
    selectAggregationTemporality: inner.selectAggregationTemporality?.bind(inner),
    forceFlush: () => inner.forceFlush(),
    shutdown: () => inner.shutdown(),
  };
}

import { auditSinkFromEnv } from "./audit.js";

describe("YNM_AUDIT", () => {
  it("trims a long s3 prefix in linear time", async () => {
    const prefix = `a${"/".repeat(60_000)}b`;
    let used: string | undefined;
    const start = performance.now();
    await auditSinkFromEnv(
      { YNM_AUDIT: JSON.stringify({ sink: "s3", bucket: "b", prefix: `//${prefix}//` }) },
      { authenticated: false },
      async () => ({
        s3AuditSink: (options) => {
          used = options.prefix;
          return { write: async () => {} };
        },
      })
    );
    expect(performance.now() - start).toBeLessThan(1000);
    expect(used).toBe(prefix);
  });
});

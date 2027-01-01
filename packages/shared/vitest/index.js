import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Shared vitest config. Unit tests sit next to code; integration tests live in test/.
 *
 * Coverage has no global thresholds: CI gates on the lines a change adds or modifies
 * (scripts/coverage-diff.mjs, reading each package's coverage/lcov.info), so overall totals
 * are reported but never fail a run.
 */
export default defineConfig({
  test: {
    globals: true,
    setupFiles: ["./tmpdir-cleanup.js", "./trace-env.js"].map((f) =>
      fileURLToPath(new URL(f, import.meta.url))
    ),
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    // A developer running ynr has a spool at ~/.local/state/ynr/spool/local, which would turn
    // telemetry on in every test; point it somewhere that does not exist. Tests that want a
    // spool set YNR_SPOOL themselves. A run inside a ynh session would add its resource attributes.
    // YNH_HOME says where ynh is installed; an empty value reads as unset, and a test that wants
    // one passes its own env.
    env: {
      YNH_HOME: "",
      YNR_SPOOL: "",
      YNR_RESOURCE_ATTRIBUTES: "",
      XDG_STATE_HOME: join(tmpdir(), "ynm-test-no-xdg-state"),
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html", "lcov"],
      include: ["src/**/*.ts"],
      // index.ts files are measured: several hold logic (clients/index.ts, mcp/src/index.ts, hooks).
      // A file that only re-exports has no statements for v8 to count, so it never appears.
      exclude: ["src/**/*.test.ts", "src/**/*.d.ts"],
    },
  },
});

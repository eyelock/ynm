// Preloaded with `node --import`: records every module resolved from an @opentelemetry package or
// the ynr spool exporter, by import or require, and writes the list to $YNM_TEST_MODULES_OUT as
// the process exits. The proof that a process with telemetry off loads none of either.
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

const seen = new Set();
// The MCP SDK (2.5.0 and later) loads the inert @opentelemetry/api itself; that is not ynm's
// telemetry, so the API as the SDK imports it, and the API's own files, are not recorded.
const viaMcpSdk = (url) => /[\\/]node_modules[\\/]\.pnpm[\\/]@modelcontextprotocol\+/.test(url ?? "");
const inertApi = (url) => /[\\/]@opentelemetry[\\/]api[\\/]/.test(url ?? "");
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (inertApi(resolved.url) && (viaMcpSdk(context.parentURL) || inertApi(context.parentURL)))
      return resolved;
    if (
      specifier.startsWith("@opentelemetry/") ||
      specifier.startsWith("@eyelock/otel-spool-exporter") ||
      /[\\/](@opentelemetry|@eyelock[\\/]otel-spool-exporter)[\\/]/.test(resolved.url)
    )
      seen.add(resolved.url);
    return resolved;
  },
});
process.on("exit", () => {
  if (process.env.YNM_TEST_MODULES_OUT)
    writeFileSync(process.env.YNM_TEST_MODULES_OUT, JSON.stringify([...seen]));
});

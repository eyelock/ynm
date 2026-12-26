// Proves from esbuild's metafile what a bundle loads at startup: what a path from an entry reaches
// without crossing a dynamic import().

/** The inputs that loading the named entries evaluates. */
function eagerInputs(inputs, entrySuffixes) {
  const eager = new Set();
  const stack = entrySuffixes.map((suffix) => {
    const entry = Object.keys(inputs).find((p) => p.endsWith(suffix));
    if (!entry) throw new Error(`bundle startup check: no input ending ${suffix}`);
    return entry;
  });
  while (stack.length) {
    const path = stack.pop();
    if (eager.has(path)) continue;
    eager.add(path);
    for (const imp of inputs[path]?.imports ?? [])
      if (!imp.external && imp.kind !== "dynamic-import") stack.push(imp.path);
  }
  return [...eager];
}

// A hook answers before oclif and the commands are loaded (ADR-016).
export function checkHookIsLean(metafile, entrySuffix) {
  const heavy = eagerInputs(metafile.inputs, [entrySuffix]).filter(
    (p) => /(^|[\\/])@oclif[\\/]/.test(p) || /(^|[\\/])cli[\\/]dist[\\/]commands[\\/]/.test(p)
  );
  if (heavy.length)
    throw new Error(
      `the bundle loads the CLI before the hook fast path; import it dynamically:\n  ${heavy.slice(0, 10).join("\n  ")}`
    );
}

// No OpenTelemetry module is loaded at startup (ADR-018): the SDK and the ynr spool exporter load
// only when telemetry starts, and both must still be in the bundle for when it does.
export function checkTelemetryIsLazy(metafile, ...entrySuffixes) {
  const inputs = metafile.inputs;
  const eager = eagerInputs(inputs, entrySuffixes);
  const sdk = (p) => /(^|[\\/])@opentelemetry[\\/]/.test(p);
  const spool = (p) => /(^|[\\/])@eyelock[\\/]otel-spool-exporter[\\/]/.test(p);
  const otel = (p) => sdk(p) || spool(p);
  const loadedAtStartup = eager.filter(otel);
  if (loadedAtStartup.length)
    throw new Error(
      `the bundle loads OpenTelemetry at startup; import it dynamically:\n  ${loadedAtStartup.slice(0, 10).join("\n  ")}`
    );
  if (!Object.keys(inputs).some(sdk))
    throw new Error("the bundle has no OpenTelemetry SDK, so telemetry could never start");
  if (!Object.keys(inputs).some(spool))
    throw new Error("the bundle has no spool exporter, so telemetry could never write to a ynr spool");
}

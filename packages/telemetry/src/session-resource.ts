/**
 * The session resource variable of ynr ADR-006: the attributes of the session a process was
 * started in, under a name the vendor CLIs that drop `OTEL_RESOURCE_ATTRIBUTES` leave alone.
 */

const decode = (s: string): string | undefined => {
  try {
    return decodeURIComponent(s.trim());
  } catch {
    return undefined;
  }
};

/**
 * The attributes in `YNR_RESOURCE_ATTRIBUTES`: comma-separated `key=value` pairs, percent-encoded.
 * A pair that cannot be parsed is skipped and the rest are kept, and `service.*` is ignored.
 */
export function sessionAttributes(env: NodeJS.ProcessEnv): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const pair of (env.YNR_RESOURCE_ATTRIBUTES ?? "").split(",")) {
    const at = pair.indexOf("=");
    if (at < 0) continue;
    const key = decode(pair.slice(0, at));
    const value = decode(pair.slice(at + 1));
    if (!key || value === undefined || key.startsWith("service.")) continue;
    attributes[key] = value;
  }
  return attributes;
}

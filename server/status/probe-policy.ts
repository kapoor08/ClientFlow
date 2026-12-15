import "server-only";
import { parsePublicHttpsUrl } from "@/server/security/outbound-http";
import { probeConfigSchema } from "@/schemas/admin/status-components";
import type { ProbeConfig } from "@/db/schemas/status";
import { DomainError } from "@/server/domain-errors";

const denied = () =>
  DomainError.validation(
    "Probe destination or credential is not permitted by the configured status policy.",
  );
function localOrigin(url: URL) {
  return (
    ["development", "test"].includes(process.env.NODE_ENV ?? "") &&
    process.env.STATUS_PROBE_ALLOW_LOCAL === "1" &&
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
    !url.username &&
    !url.password
  );
}
function origin(value: string): URL {
  const url = new URL(value);
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password)
    throw denied();
  if (!localOrigin(url)) parsePublicHttpsUrl(value);
  return url;
}
export function approvedHttpProbe(input: ProbeConfig) {
  const parsed = probeConfigSchema.safeParse(input);
  if (!parsed.success || parsed.data.kind !== "http") throw denied();
  const config = parsed.data;
  try {
    const app = origin(process.env.NEXT_PUBLIC_APP_URL ?? "");
    const expanded = config.url.startsWith("{APP_URL}/")
      ? app.origin + config.url.slice("{APP_URL}".length)
      : config.url;
    if (expanded.includes("{APP_URL}") || /[\s\\\u0000-\u001f\u007f]/.test(expanded))
      throw denied();
    const url = new URL(expanded);
    if (url.username || url.password || url.hash) throw denied();
    const local = localOrigin(app) && url.origin === app.origin;
    if (!local) parsePublicHttpsUrl(expanded);
    const allowed = new Set([app.origin]);
    for (const value of (process.env.STATUS_PROBE_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)) {
      const additional = parsePublicHttpsUrl(value);
      if (additional.pathname !== "/" || additional.search) throw denied();
      allowed.add(additional.origin);
    }
    if (!allowed.has(url.origin)) throw denied();
    if (
      config.authValueEnv &&
      (url.origin !== app.origin ||
        url.pathname !== "/api/v1/clients" ||
        url.search ||
        config.method !== "GET")
    )
      throw denied();
    return { config, url, local };
  } catch {
    throw denied();
  }
}

/** Validate persisted inputs at write time too; runtime enforcement remains mandatory. */
export function assertProbePolicy(config: ProbeConfig) {
  if (config.kind === "http") approvedHttpProbe(config);
}

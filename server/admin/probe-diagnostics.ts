import "server-only";
import { desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { statusComponents, statusCheckResults } from "@/db/schema";
import { approvedHttpProbe } from "@/server/status/probe-policy";
import { deriveCurrentState } from "@/server/status/state";
import { probeConfigSchema } from "@/schemas/admin/status-components";

/** Never forward legacy exception text: it may contain URLs, credentials or provider responses. */
export function safeProbeCheck(row: typeof statusCheckResults.$inferSelect) {
  let category = row.success ? "Passed" : "Probe unavailable";
  let explanation = row.success
    ? "The recorded probe met its success condition."
    : "Check destination policy, configuration and service health. Raw error details are withheld.";
  if (!row.success && row.httpStatus !== null) {
    category = [401, 403].includes(row.httpStatus)
      ? "Target authentication rejected"
      : "Unexpected target HTTP status";
    explanation = [401, 403].includes(row.httpStatus)
      ? "The target rejected authentication or authorization. Check the dedicated monitoring key and its workspace access."
      : "The target response did not match the probe's expected status.";
  } else if (!row.success && row.error === "The status monitoring credential is not configured.") {
    category = "Monitoring credential missing";
    explanation = "Configure the dedicated monitoring API key on the server and redeploy.";
  } else if (!row.success && /^Signal stale \(\d+m old, threshold \d+m\)$/.test(row.error ?? "")) {
    category = "Signal stale";
    explanation = "The recorded heartbeat was older than its freshness threshold.";
  } else if (
    !row.success &&
    /^Signal "[a-z0-9_]+" has never been observed$/.test(row.error ?? "")
  ) {
    category = "Signal not observed";
    explanation = "No heartbeat had been recorded when this check ran.";
  }
  return {
    id: row.id,
    checkedAt: row.checkedAt.toISOString(),
    success: row.success,
    latencyMs: row.latencyMs,
    httpStatus: row.httpStatus,
    category,
    explanation,
  };
}

export async function getAdminProbeDiagnostics(id: string) {
  const [component] = await db
    .select({
      id: statusComponents.id,
      name: statusComponents.name,
      isActive: statusComponents.isActive,
      currentState: statusComponents.currentState,
      stateUpdatedAt: statusComponents.stateUpdatedAt,
      probeConfig: statusComponents.probeConfig,
      autoOpenIncidentAfterMin: statusComponents.autoOpenIncidentAfterMin,
    })
    .from(statusComponents)
    .where(eq(statusComponents.id, id))
    .limit(1);
  if (!component) return null;
  const [rows, derivedState] = await Promise.all([
    db
      .select()
      .from(statusCheckResults)
      .where(eq(statusCheckResults.componentId, id))
      .orderBy(desc(statusCheckResults.checkedAt), desc(statusCheckResults.id))
      .limit(50),
    deriveCurrentState(id),
  ]);
  let configuration = "Unknown probe configuration";
  let credential = "Not required";
  const parsed = probeConfigSchema.safeParse(component.probeConfig);
  const config = parsed.success ? parsed.data : null;
  if (config?.kind === "http") {
    try {
      const target = approvedHttpProbe(config);
      configuration = `HTTP ${target.config.method}; approved origin ${target.url.origin}; expected status ${target.config.expectedStatus}`;
      credential = target.config.authValueEnv
        ? process.env.STATUS_MONITORING_API_KEY
          ? "Monitoring key configured (validity not checked)"
          : "Monitoring key missing"
        : "Not required";
    } catch {
      configuration = "HTTP configuration blocked by the current destination/credential policy";
      credential = "Configuration unsupported; no credentials disclosed";
    }
  } else if (config?.kind === "stripe_balance") {
    configuration = "Stripe balance availability";
    credential = process.env.STRIPE_SECRET_KEY
      ? "Stripe key configured (validity not checked)"
      : "Stripe key missing";
  } else if (config?.kind === "signal")
    configuration = `Heartbeat freshness threshold: ${config.staleAfterMin} minutes`;
  return {
    id: component.id,
    name: component.name,
    isActive: component.isActive,
    currentState: component.currentState,
    stateUpdatedAt: component.stateUpdatedAt?.toISOString() ?? null,
    derivedState,
    configuration,
    credential,
    autoOpenIncidentAfterMin: component.autoOpenIncidentAfterMin,
    checks: rows.map(safeProbeCheck),
  };
}

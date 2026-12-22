import { DomainError } from "@/server/domain-errors";
import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { statusComponents } from "@/db/schema";
import { runProbe, type ProbeResult } from "./probe";
import { recordProbeResult } from "./probe-lifecycle";
import { publishLifecycleChanges } from "./auto-incident";
import { logger } from "@/server/observability/logger";
import type { ComponentState } from "@/db/schemas/status";

/**
 * Concurrency limit for the per-cycle probe sweep. 5 in-flight HTTP probes
 * at a time keeps total wall-clock low (a 1-min cadence with 7 components
 * runs in ~2 batches) without making the function look like an attacker
 * to upstream rate limits.
 */
const CONCURRENCY = 5;

export type RunProbesSummary = {
  probed: number;
  errors: number;
  results: Array<{
    componentId: string;
    slug: string;
    success: boolean;
    state: ComponentState;
    latencyMs: number;
    error?: string;
  }>;
};

export async function runAllProbes(): Promise<RunProbesSummary> {
  const components = await db
    .select()
    .from(statusComponents)
    .where(eq(statusComponents.isActive, true));

  let probed = 0;
  let errors = 0;
  const results: RunProbesSummary["results"] = [];

  for (let i = 0; i < components.length; i += CONCURRENCY) {
    const batch = components.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (component) => {
        try {
          const checkedAt = new Date();
          const probeResult = await runProbe(component.probeConfig);
          const { state, changes } = await recordProbeResult(component, probeResult, checkedAt);
          await publishLifecycleChanges(changes);
          probed++;
          results.push({
            componentId: component.id,
            slug: component.slug,
            success: probeResult.success,
            state,
            latencyMs: probeResult.latencyMs,
            error: probeResult.error,
          });
        } catch (err) {
          errors++;
          logger.error("status.probe.unexpected_failure", err, {
            componentId: component.id,
          });
        }
      }),
    );
  }

  return { probed, errors, results };
}

/**
 * Run a single component's probe and persist the result. Used by the
 * "probe now" admin button so an operator can trigger an immediate check
 * during incident investigation.
 */
export async function runSingleProbe(componentId: string): Promise<{
  state: ComponentState;
  result: ProbeResult;
}> {
  const [component] = await db
    .select()
    .from(statusComponents)
    .where(eq(statusComponents.id, componentId))
    .limit(1);

  if (!component) {
    throw DomainError.notFound("Status component not found.");
  }

  const checkedAt = new Date();
  const probeResult = await runProbe(component.probeConfig);
  const { state, changes } = await recordProbeResult(component, probeResult, checkedAt);
  await publishLifecycleChanges(changes);
  return { state, result: probeResult };
}

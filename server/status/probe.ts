import "server-only";

import { eq } from "drizzle-orm";
import { stripe } from "@/server/third-party/stripe";
import { db } from "@/server/db/client";
import { statusServiceSignals } from "@/db/schema";
import type { ProbeConfig } from "@/db/schemas/status";
import { approvedHttpProbe } from "./probe-policy";
import { safeOutboundRequest } from "@/server/security/outbound-http";
import { localProbeRequest } from "./local-probe";
import { probeConfigSchema } from "@/schemas/admin/status-components";

export type ProbeResult = {
  success: boolean;
  latencyMs: number;
  httpStatus?: number;
  error?: string;
};

const PROBE_TIMEOUT_MS = 5_000;

/**
 * Run a single component's probe. Never throws - the orchestrator wants to
 * record every result, including the failure-to-probe case.
 *
 * `http`           hit a URL, expect a specific status code
 * `stripe_balance` cheap outbound Stripe call - tests the Stripe path
 * `signal`         freshness check on a heartbeat key bumped from inside
 *                  the live app (e.g. "email_send_success")
 */
export async function runProbe(config: ProbeConfig): Promise<ProbeResult> {
  const startedAt = Date.now();
  try {
    const parsed = probeConfigSchema.parse(config);
    switch (parsed.kind) {
      case "http":
        return await runHttpProbe(parsed);
      case "stripe_balance":
        return await runStripeProbe();
      case "signal":
        return await runSignalProbe(parsed);
    }
  } catch {
    return {
      success: false,
      latencyMs: Date.now() - startedAt,
      error: "Probe configuration invalid or service unavailable.",
    };
  }
}

/**
 * URL templates may use `{APP_URL}` to resolve to `NEXT_PUBLIC_APP_URL` at
 * probe time. Lets the same component config work in dev (localhost) and
 * prod (the real domain) without a per-environment seed.
 */
async function runHttpProbe(config: Extract<ProbeConfig, { kind: "http" }>): Promise<ProbeResult> {
  const startedAt = Date.now();
  try {
    const target = approvedHttpProbe(config);
    const headers: Record<string, string> = {};
    if (target.config.authValueEnv) {
      const key = process.env.STATUS_MONITORING_API_KEY;
      if (!key)
        return {
          success: false,
          latencyMs: Date.now() - startedAt,
          error: "The status monitoring credential is not configured.",
        };
      headers["X-API-Key"] = key;
    }
    const status = target.local
      ? await localProbeRequest(target.config, headers)
      : (
          await safeOutboundRequest(target.url.href, {
            method: target.config.method,
            headers,
            body: target.config.body,
            timeoutMs: PROBE_TIMEOUT_MS,
            discardBody: true,
          })
        ).status;
    const latencyMs = Date.now() - startedAt;
    const success = status === config.expectedStatus;
    return {
      success,
      latencyMs,
      httpStatus: status,
      error: success ? undefined : `Expected status ${config.expectedStatus}, got ${status}`,
    };
  } catch {
    return {
      success: false,
      latencyMs: Date.now() - startedAt,
      error:
        "HTTP probe blocked or unavailable. Check the approved origin, credential policy and destination health.",
    };
  }
}

async function runStripeProbe(): Promise<ProbeResult> {
  const startedAt = Date.now();
  if (!process.env.STRIPE_SECRET_KEY) {
    return { success: false, latencyMs: 0, error: "STRIPE_SECRET_KEY is unset" };
  }
  try {
    await stripe.balance.retrieve();
    return { success: true, latencyMs: Date.now() - startedAt };
  } catch {
    return {
      success: false,
      latencyMs: Date.now() - startedAt,
      error: "Stripe probe unavailable. Check provider configuration and health.",
    };
  }
}

async function runSignalProbe(
  config: Extract<ProbeConfig, { kind: "signal" }>,
): Promise<ProbeResult> {
  const startedAt = Date.now();
  const [row] = await db
    .select({ lastObservedAt: statusServiceSignals.lastObservedAt })
    .from(statusServiceSignals)
    .where(eq(statusServiceSignals.signalKey, config.signalKey))
    .limit(1);

  const latencyMs = Date.now() - startedAt;

  if (!row) {
    return {
      success: false,
      latencyMs,
      error: `Signal "${config.signalKey}" has never been observed`,
    };
  }

  const ageMs = Date.now() - row.lastObservedAt.getTime();
  const ageMinutes = Math.floor(ageMs / 60_000);
  const fresh = ageMinutes < config.staleAfterMin;

  return {
    success: fresh,
    latencyMs,
    error: fresh
      ? undefined
      : `Signal stale (${ageMinutes}m old, threshold ${config.staleAfterMin}m)`,
  };
}

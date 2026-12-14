import { reviewedEvent } from "./events";
import cronJobs from "@/config/cron-jobs.json";
export type DiagnosticLevel = "debug" | "info" | "warn" | "error";
const numericFields = [
  "attempt",
  "maxAttempts",
  "elapsedMs",
  "outageMs",
  "recipientCount",
  "componentsProcessed",
  "daysProcessed",
  "errors",
  "failed",
  "failures",
  "notified",
  "processed",
  "rawRowsPruned",
  "rollupsWritten",
  "sent",
  "suppressed",
  "throttled",
  "total",
  "retryAfterSeconds",
] as const;
const enumFields: Record<string, readonly string[]> = {
  deliveryMode: ["inngest", "sync"],
  provider: ["resend", "emailjs", "stripe", "razorpay"],
  template: ["auth", "verify_email", "reset_password", "sign_in_otp"],
  reason: [
    "configuration",
    "timeout",
    "invalid_response",
    "provider",
    "invalid_signature",
    "missing_signature",
    "invalid_timestamp",
    "expired",
    "missing_secret",
  ],
  policy: ["local_development", "fail_closed"],
  limiter: [
    "auth",
    "api",
    "v1",
    "v1_ip",
    "api_key",
    "upload",
    "other",
    "rl:auth",
    "rl:api",
    "rl:v1:ip",
    "rl:v1:key",
    "rl:upload",
    "rl:api:v1:ip",
    "rl:api:key",
    "auth:signin:failures:v1",
  ],
  cron: cronJobs.jobs.map((job) => job.id),
  bounceType: ["Permanent", "Transient", "Undetermined"],
  status: ["provider_accepted", "queued", "not_delivered", "failed"],
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function safeRequestId(value: unknown): string | null {
  return typeof value === "string" && value.length === 36 && uuid.test(value)
    ? value.toLowerCase()
    : null;
}
/** Only named own data properties: never invoke getters or serialization hooks. */
export function safeField(context: unknown, name: string): unknown {
  try {
    if (!context || typeof context !== "object") return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(context, name);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}
export function diagnosticContext(context: unknown): Record<string, number | boolean | string> {
  const result: Record<string, number | boolean | string> = {};
  for (const key of numericFields) {
    const value = safeField(context, key);
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1e12)
      result[key] = value;
  }
  const retry = safeField(context, "willRetry");
  if (typeof retry === "boolean") result.willRetry = retry;
  const deliveryId = safeRequestId(safeField(context, "deliveryId"));
  if (deliveryId) result.deliveryId = deliveryId;
  for (const [key, values] of Object.entries(enumFields)) {
    const value = safeField(context, key);
    if (typeof value === "string" && value.length <= 64 && values.includes(value))
      result[key] = value;
  }
  return result;
}
/** Sole application console sink. No identity, request URL/query/body, nested
 * payload, Error message/stack/cause or arbitrary caller string is serialized. */
export function writeDiagnostic(
  level: DiagnosticLevel,
  event: unknown,
  context?: unknown,
  requestId?: unknown,
): void {
  try {
    if (!["debug", "info", "warn", "error"].includes(level)) return;
    if (level === "debug" && process.env.NODE_ENV === "production") return;
    const id = safeRequestId(requestId);
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event: reviewedEvent(event),
      ...(id ? { requestId: id } : {}),
      ...diagnosticContext(context),
    });
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else if (level === "info") console.info(line);
    else console.debug(line);
  } catch {
    /* A broken sink must not change behavior or recurse. */
  }
}
/** Runtime-neutral legacy adapter for browser/server diagnostics and Promise
 * catch handlers. Keep the reviewed source event; discard all legacy arguments. */
export function reportDiagnostic(
  level: DiagnosticLevel,
  event: string,
  ..._discarded: unknown[]
): void {
  void _discarded;
  writeDiagnostic(level, event);
}

/** Never print SQL text or bound parameters, even when query logging is enabled. */
export const safeQueryLogger = {
  logQuery(_query: string, _params: unknown[]) {
    void _query;
    void _params;
    writeDiagnostic("debug", "database.query");
  },
};

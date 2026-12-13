import { safeField, writeDiagnostic } from "./observability/diagnostics";
/** Monitoring must never change an admission decision or mask configuration errors. */
export function emitRateLimitEvent(level: "error" | "warn" | "info", event: object): void {
  writeDiagnostic(level, safeField(event, "event"), event);
}

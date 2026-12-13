import { headers } from "next/headers";
import { writeDiagnostic, type DiagnosticLevel } from "./diagnostics";
type LogContext = Record<string, unknown>;
async function emit(level: DiagnosticLevel, event: string, context?: LogContext) {
  let requestId: string | null = null;
  try {
    requestId = (await headers()).get("x-request-id");
  } catch {
    /* Background task. */
  }
  writeDiagnostic(level, event, context, requestId);
}
/** Only reviewed event names, primitive counters and fixed enum fields are
 * emitted. Exception text, identities and arbitrary context are discarded. */
export const logger = {
  debug(event: string, context?: LogContext) {
    if (process.env.NODE_ENV !== "production") void emit("debug", event, context);
  },
  info(event: string, context?: LogContext) {
    void emit("info", event, context);
  },
  warn(event: string, context?: LogContext) {
    void emit("warn", event, context);
  },
  error(event: string, _error: unknown, context?: LogContext) {
    void emit("error", event, context);
  },
};
export type Logger = typeof logger;

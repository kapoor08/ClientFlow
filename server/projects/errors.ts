import "server-only";
import { DomainError } from "@/server/domain-errors";

/** Classify only the trigger's exact rollback signal, including wrapped driver errors. */
export function databaseProjectClientError(error: unknown): DomainError | undefined {
  const seen = new Set<unknown>();
  for (
    let current = error;
    current && typeof current === "object" && !seen.has(current);
    current = (current as { cause?: unknown }).cause
  ) {
    seen.add(current);
    const row = current as { code?: unknown; message?: unknown };
    if (row.code === "P0001" && row.message === "CF103_PROJECT_CLIENT_UNAVAILABLE")
      return DomainError.conflict(
        "The project's client is no longer available. Refresh and select a current client.",
      );
  }
}

import "server-only";
import { PlanLimitError } from "./plan-enforcement";

/** Only the database's explicit quota exception proves quota-trigger rollback.
 * Never classify an arbitrary transport failure or a message substring as such.
 */
export function databaseQuotaError(error: unknown): PlanLimitError | undefined {
  const seen = new Set<unknown>();
  for (
    let value = error;
    value && typeof value === "object" && !seen.has(value);
    value = (value as { cause?: unknown }).cause
  ) {
    seen.add(value);
    const row = value as { code?: unknown; message?: unknown; detail?: unknown };
    if (
      row.code !== "P0001" ||
      row.message !== "CF031_QUOTA_EXCEEDED" ||
      typeof row.detail !== "string"
    )
      continue;
    try {
      const meta = JSON.parse(row.detail) as Record<string, unknown>;
      if (
        ![
          "clients",
          "projects",
          "team_members",
          "files_per_project",
          "tasks_created",
          "comments_created",
          "files_uploaded",
        ].includes(String(meta.featureKey)) ||
        !Number.isSafeInteger(meta.limit) ||
        Number(meta.limit) < 0 ||
        !Number.isSafeInteger(meta.current) ||
        Number(meta.current) < 0
      )
        return;
      return new PlanLimitError(
        "You've reached your plan's limit. Upgrade or free capacity before retrying.",
        {
          featureKey: String(meta.featureKey),
          limit: Number(meta.limit),
          current: Number(meta.current),
          upgradeUrl: "/billing",
        },
      );
    } catch {
      return;
    }
  }
}

export function databaseUploadIntentError(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (
    let value = error;
    value && typeof value === "object" && !seen.has(value);
    value = (value as { cause?: unknown }).cause
  ) {
    seen.add(value);
    const row = value as { code?: unknown; message?: unknown };
    if (
      row.code === "P0001" &&
      ["CF031_INVALID_UPLOAD_INTENT", "CF104_UPLOAD_UNAVAILABLE"].includes(String(row.message))
    )
      return true;
  }
  return false;
}

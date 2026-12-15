import "server-only";

// Deliberately shallow: omit unknown keys, nested config and URL/credential
// fields at the client/export boundary. Add fields only after reviewing their use.
const fields = new Set([
  "slug",
  "probeKind",
  "autoOpenIncidentAfterMin",
  "name",
  "planId",
  "newPlanId",
  "status",
  "isActive",
  "enabled",
  "displayOrder",
  "days",
  "trialEndsAt",
  "newTrialEnd",
  "cancelAtPeriodEnd",
  "monthlyPriceCents",
  "yearlyPriceCents",
  "trialDays",
  "maxSeats",
  "maxProjects",
  "maxClients",
  "monthlyApiCallsLimit",
  "amountCents",
  "amountRefundedCents",
  "keyPrefix",
  "bulk",
  "deletedAt",
  "suspendedAt",
  "restoredAt",
  "outcome",
]);
export function auditSnapshot(
  value: unknown,
): Record<string, string | number | boolean | null> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, item] of Object.entries(value)) {
    if (
      fields.has(key) &&
      (item === null ||
        typeof item === "boolean" ||
        (typeof item === "number" && Number.isFinite(item)) ||
        typeof item === "string")
    )
      result[key] = typeof item === "string" ? item.slice(0, 500) : item;
  }
  return Object.keys(result).length ? result : null;
}

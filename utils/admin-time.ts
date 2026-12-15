export type AdminDateValue = Date | string | number | null | undefined;

export function parseAdminDate(value: AdminDateValue): Date | null {
  if (value == null) return null;
  // Date-only ISO strings are UTC. Treat offset-less ISO timestamps as UTC too;
  // locale-dependent strings are deliberately unsupported at this boundary.
  if (typeof value === "string") {
    if (
      !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value)
    )
      return null;
    if (value.includes("T") && !/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) value += "Z";
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Explicit UTC output is independent of the server/browser locale and timezone. */
export function adminTimestamp(value: AdminDateValue): string {
  return parseAdminDate(value)?.toISOString() ?? "—";
}

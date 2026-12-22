/** The one-minute probe schedule permits a three-minute observation gap. */
export const PROBE_MAX_AGE_MS = 180_000;
export const PROBE_CLOCK_SKEW_MS = 5_000;
export function checkFreshness(
  checkedAt: Date | null,
  now = new Date(),
): "fresh" | "stale" | "missing" {
  if (!checkedAt) return "missing";
  const age = now.getTime() - checkedAt.getTime();
  return Number.isFinite(age) && age >= -PROBE_CLOCK_SKEW_MS && age <= PROBE_MAX_AGE_MS
    ? "fresh"
    : "stale";
}

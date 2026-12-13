/** v1 retains an aggregate abuse ceiling without imposing the browser quota. */
export const RATE_LIMIT_POLICY = {
  api: { limit: 120, windowMs: 60_000 },
  v1Ip: { limit: 10_000, windowMs: 60_000 },
  apiKey: { limit: 1_000, windowMs: 60_000 },
} as const;

export function isV1ApiPath(pathname: string): boolean {
  return pathname === "/api/v1" || pathname.startsWith("/api/v1/");
}

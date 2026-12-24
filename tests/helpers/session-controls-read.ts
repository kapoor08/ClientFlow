import type { APIRequestContext } from "@playwright/test";

/** Retry only Playwright's ECONNRESET transport case on this read-only request.
 * HTTP failures are returned unchanged; authentication/MFA writes are not retried.
 */
export async function readSessionControls(request: APIRequestContext, origin: string) {
  try {
    return await request.get(new URL("/api/security/sessions", origin).href, { maxRetries: 2 });
  } catch {
    // Playwright request errors can include session cookies in their call log.
    throw new Error("Session controls request failed after bounded transport retries.");
  }
}

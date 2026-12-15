import { expect, type BrowserContext } from "@playwright/test";
import { createOTP } from "@better-auth/utils/otp";
import { platformTotpSecret } from "../../../scripts/critical-tests/seed.mjs";
/** Synthetic owned fixture only. Used after password sign-in issues the MFA challenge. */
export async function completePlatformMfa(context: BrowserContext) {
  const response = await context.request.post(
    "http://127.0.0.1:3187/api/auth/two-factor/verify-totp",
    {
      headers: { Origin: "http://127.0.0.1:3187" },
      data: { code: await createOTP(platformTotpSecret).totp() },
    },
  );
  expect(response.status()).toBe(200);
}

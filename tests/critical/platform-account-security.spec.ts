import { test, expect } from "@playwright/test";
import { createOTP } from "@better-auth/utils/otp";
import { base32 } from "@better-auth/utils/base32";
import { readSessionControls } from "../helpers/session-controls-read";
const base = "http://127.0.0.1:3187";
const password = "Gate-Fixture-Password1!";
test("admin enrollment, session proof, backup recovery and self-session controls", async ({
  page,
  context,
  browser,
}) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  expect(await (await context.request.get(`${base}/__cf087_${identity}.txt`)).text()).toBe(
    identity,
  );
  const login = async (request: typeof context.request) =>
    request.post(`${base}/api/auth/sign-in/email`, {
      headers: { Origin: base },
      data: { email: "gate-platform-enroll@example.invalid", password },
    });
  expect((await login(context.request)).status()).toBe(200);
  const older = await browser.newContext();
  expect((await login(older.request)).status()).toBe(200);
  try {
    const denied = await context.request.get(`${base}/api/admin/audit-logs/export`);
    expect(denied.status()).toBe(403);
    expect((await denied.json()).code).toBe("PLATFORM_MFA_REQUIRED");
    await page.goto(`${base}/admin/organizations/gate-org-a`);
    await expect(page).toHaveURL(`${base}/account/security`);
    await expect(
      page.getByRole("heading", { name: "Account security", exact: true }),
    ).toBeVisible();
    const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
    if (await reject.isVisible()) await reject.click();
    expect((await readSessionControls(context.request, base)).status()).toBe(200);
    let externalSecretRequest = false;
    page.on("request", (request) => {
      if (request.url().includes("qrserver.com")) externalSecretRequest = true;
    });
    await page.getByRole("button", { name: "Enable", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Enable Two-Factor Authentication" });
    await dialog.getByLabel("Current password", { exact: true }).fill(password);
    await dialog.getByRole("button", { name: "Continue", exact: true }).click();
    const key = await dialog.getByTestId("authenticator-setup-key").innerText();
    await dialog
      .getByLabel("Verification code", { exact: true })
      .fill(await createOTP(base32.decode(key)).totp());
    await dialog.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeVisible();
    const backupCodes = await dialog.locator(".grid span").allTextContents();
    expect(backupCodes.length).toBeGreaterThan(0);
    // Next's refresh can retain an RSC navigation stream; assert the rendered result below.
    await dialog.getByRole("button", { name: "Done", exact: true }).click({ noWaitAfter: true });
    await expect(
      page.getByRole("status").filter({ hasText: "This session is verified" }),
    ).toBeVisible();
    expect(externalSecretRequest).toBe(false);
    expect((await context.request.get(`${base}/api/admin/audit-logs/export`)).status()).toBe(200);
    await expect(page.getByRole("button", { name: "Disable", exact: true })).toHaveCount(0);
    expect((await older.request.get(`${base}/api/admin/audit-logs/export`)).status()).toBe(403);
    for (const path of ["enable", "disable", "get-totp-uri", "generate-backup-codes"]) {
      expect(
        (
          await older.request.post(`${base}/api/auth/two-factor/${path}`, {
            headers: { Origin: base },
            data: { password },
          })
        ).status(),
      ).toBe(403);
    }
    const recoveryPage = await older.newPage();
    await recoveryPage.goto(`${base}/account/security`);
    const recoveryConsent = recoveryPage.getByRole("button", {
      name: "Reject non-essential",
      exact: true,
    });
    if (await recoveryConsent.isVisible()) await recoveryConsent.click();
    const recoveryForm = recoveryPage.locator("form").filter({ hasText: "Verify this session" });
    await recoveryForm.getByRole("button", { name: "Use a backup code", exact: true }).click();
    await recoveryForm.getByLabel("Backup code", { exact: true }).fill("invalid-backup-code");
    await recoveryForm
      .getByRole("button", { name: "Verify session", exact: true })
      .click({ noWaitAfter: true });
    await expect(recoveryForm.getByRole("alert")).toBeVisible();
    await recoveryForm.getByLabel("Backup code", { exact: true }).fill(backupCodes[0]);
    await recoveryForm
      .getByRole("button", { name: "Verify session", exact: true })
      .click({ noWaitAfter: true });
    await expect(recoveryPage).toHaveURL(`${base}/admin`);
    expect((await older.request.get(`${base}/api/admin/audit-logs/export`)).status()).toBe(200);
    const replay = await older.request.post(`${base}/api/auth/two-factor/verify-backup-code`, {
      headers: { Origin: base },
      data: { code: backupCodes[0] },
    });
    expect(replay.ok()).toBe(false);
    const sessions = await (await readSessionControls(context.request, base)).json();
    expect(JSON.stringify(sessions)).not.toContain('"token"');
    expect(
      (
        await context.request.post(`${base}/api/security/sessions/revoke-all`, {
          headers: { Origin: base },
        })
      ).status(),
    ).toBe(200);
    expect((await readSessionControls(older.request, base)).status()).toBe(401);
  } finally {
    await older.close();
  }
});

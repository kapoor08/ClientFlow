import { test, expect } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";
const base = "http://127.0.0.1:3187";
test("billing opens with the actual plan selected and discards canceled drafts", async ({
  page,
  context,
}) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  const marker = await context.request.get(`${base}/__cf087_${identity}.txt`);
  expect(marker.status()).toBe(200);
  expect(await marker.text()).toBe(identity);
  const login = await context.request.post(`${base}/api/auth/sign-in/email`, {
    headers: { Origin: base },
    data: { email: "gate-platform@example.invalid", password: "Gate-Fixture-Password1!" },
  });
  expect(login.status()).toBe(200);
  await completePlatformMfa(context);
  await page.goto(`${base}/admin/billing?q=Gate%20workspace%20A`);
  const row = page.locator("tbody tr").filter({ hasText: "Gate workspace A" });
  await row.getByRole("button", { name: "Change plan", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox", { name: "New plan" })).toHaveText(
    "Gate professional (professional)",
  );
  await dialog.getByLabel("Reason", { exact: true }).fill("Canceled fixture draft");
  await expect(dialog.getByRole("button", { name: "Change plan", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await row.getByRole("button", { name: "Change plan", exact: true }).click();
  await expect(dialog.getByLabel("Reason", { exact: true })).toHaveValue("");
  await expect(dialog.getByRole("combobox", { name: "New plan" })).toHaveText(
    "Gate professional (professional)",
  );
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
});

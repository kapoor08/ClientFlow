import { test, expect } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";
const base = "http://127.0.0.1:3187";
test.beforeEach(async ({ context }) => {
  expect(
    await (
      await context.request.get(`${base}/__cf087_${process.env.CLIENTFLOW_CRITICAL_IDENTITY!}.txt`)
    ).text(),
  ).toBe(process.env.CLIENTFLOW_CRITICAL_IDENTITY);
});
test("canceled account can retry a failed sign-out and switch to platform administration", async ({
  page,
  context,
}) => {
  const login = await context.request.post(`${base}/api/auth/sign-in/email`, {
    headers: { Origin: base },
    data: { email: "gate-expired@example.invalid", password: "Gate-Fixture-Password1!" },
  });
  expect(login.status()).toBe(200);
  await page.goto(`${base}/plans`);
  const account = page.getByRole("region", { name: "Current account" });
  await expect(account).toContainText("gate-expired@example.invalid");
  await expect(account).toContainText("Gate workspace EXPIRED");
  const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
  if (await reject.isVisible()) await reject.click();
  let attempts = 0;
  await page.route("**/api/auth/sign-out", async (route) => {
    attempts++;
    if (attempts === 1)
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ code: "FIXTURE_REJECTION", message: "private provider detail" }),
      });
    else await route.continue();
  });
  const billingRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/billing\/(trial|checkout)/.test(request.url())) billingRequests.push(request.url());
  });
  await account
    .getByRole("button", { name: "Sign out and switch account" })
    .click({ noWaitAfter: true });
  await expect(
    page.getByText("Unable to switch accounts. Please try again.").first(),
  ).toBeVisible();
  await expect(page).toHaveURL(`${base}/plans`);
  expect((await (await context.request.get(`${base}/api/auth/get-session`)).json()).user.id).toBe(
    "gate-user-expired",
  );
  await expect(page.getByText("private provider detail")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Sign out and switch account" })
    .click({ noWaitAfter: true });
  await expect(page).toHaveURL(`${base}/auth/sign-in`);
  expect(await (await context.request.get(`${base}/api/auth/get-session`)).json()).toBeNull();
  expect(billingRequests).toEqual([]);
  await page.getByLabel("Email", { exact: true }).fill("gate-platform@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("Gate-Fixture-Password1!");
  await page.getByRole("button", { name: "Sign In", exact: true }).click({ noWaitAfter: true });
  await expect(page.getByPlaceholder("000000")).toBeVisible();
  await completePlatformMfa(context);
  await page.goto(`${base}/admin/api-keys`);
  await expect(
    page.getByRole("heading", { name: "Create a key in an organization workspace" }),
  ).toBeVisible();
  expect((await (await context.request.get(`${base}/api/auth/get-session`)).json()).user.id).toBe(
    "gate-user-platform",
  );
});
test("onboarding account without a workspace can sign out without completing setup", async ({
  page,
  context,
}) => {
  const login = await context.request.post(`${base}/api/auth/sign-in/email`, {
    headers: { Origin: base },
    data: { email: "gate-onboarding@example.invalid", password: "Gate-Fixture-Password1!" },
  });
  expect(login.status()).toBe(200);
  await page.goto(`${base}/onboarding/organization`);
  await expect(page.getByRole("region", { name: "Current account" })).toContainText(
    "gate-onboarding@example.invalid",
  );
  await expect(page.getByRole("heading", { name: "Set up your organization" })).toBeVisible();
  const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
  if (await reject.isVisible()) await reject.click();
  const mutations: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["next-action"]) mutations.push(request.url());
  });
  await page
    .getByRole("button", { name: "Sign out and switch account" })
    .click({ noWaitAfter: true });
  await expect(page).toHaveURL(`${base}/auth/sign-in`);
  expect(await (await context.request.get(`${base}/api/auth/get-session`)).json()).toBeNull();
  expect(mutations).toEqual([]);
});

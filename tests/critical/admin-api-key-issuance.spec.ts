import { test, expect } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";

const base = "http://127.0.0.1:3187";
test.beforeEach(async ({ context }) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  const marker = await context.request.get(`${base}/__cf087_${identity}.txt`);
  expect(marker.status()).toBe(200);
  expect(await marker.text()).toBe(identity);
});

test("admin key guidance retires the platform session and returns an organization owner to key settings", async ({
  page,
  context,
}) => {
  const signedIn = await context.request.post(`${base}/api/auth/sign-in/email`, {
    headers: { Origin: base },
    data: { email: "gate-platform@example.invalid", password: "Gate-Fixture-Password1!" },
  });
  expect(signedIn.status()).toBe(200);
  await completePlatformMfa(context);
  await page.goto(`${base}/admin/api-keys`);
  // The heading is the readiness signal; background session/HMR traffic can
  // keep a fully rendered development page from reaching network idle.
  await expect(
    page.getByRole("heading", { name: "Create a key in an organization workspace" }),
  ).toBeVisible();
  const forbidden = await page.request.get(`${base}/api/api-keys`);
  expect(forbidden.status()).toBe(403);
  expect((await forbidden.json()).code).toBe("WORKSPACE_ACCESS_DENIED");

  await page.getByRole("button", { name: "Sign out and switch account", exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/auth/sign-in" &&
      url.searchParams.get("redirectTo") === "/settings/api-keys",
  );
  const signedOut = await context.request.get(`${base}/api/auth/get-session`);
  expect(signedOut.status()).toBe(200);
  expect(await signedOut.json()).toBeNull();

  await page.getByLabel("Email", { exact: true }).fill("gate-owner@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("Gate-Fixture-Password1!");
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(`${base}/settings/api-keys`);
  await expect(page.getByRole("heading", { name: "API Keys", exact: true })).toBeVisible();
  const organizationSession = await page.request.get(`${base}/api/auth/get-session`);
  expect(organizationSession.status()).toBe(200);
  expect((await organizationSession.json()).user.id).toBe("gate-user-owner");
  await expect(page.getByRole("button", { name: "New Key", exact: true })).toBeVisible();
});

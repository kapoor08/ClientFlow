import { test, expect } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";
const base = "http://127.0.0.1:3187";
const secretMarkers = ["po017-browser-private-sso-marker", "po017-browser-private-logo-marker"];

test("organization detail keeps operational secrets out of HTML and Flight while all tabs work", async ({
  page,
  context,
}) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  expect(await (await context.request.get(`${base}/__cf087_${identity}.txt`)).text()).toBe(
    identity,
  );
  expect(
    (
      await context.request.post(`${base}/api/auth/sign-in/email`, {
        headers: { Origin: base },
        data: { email: "gate-platform@example.invalid", password: "Gate-Fixture-Password1!" },
      })
    ).status(),
  ).toBe(200);
  await completePlatformMfa(context);
  const response = await page.goto(`${base}/admin/organizations/gate-org-a`);
  const html = await response!.text();
  for (const marker of secretMarkers) expect(html.includes(marker)).toBe(false);
  await expect(page.getByRole("heading", { name: "Gate workspace A", exact: true })).toBeVisible();
  const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
  if (await reject.isVisible()) await reject.click();
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("tabpanel");
  for (const [label, value] of [
    ["Email verification required", "No"],
    ["Session timeout", "None"],
    ["IP allowlist", "None"],
    ["Brand color", "Default"],
    ["Logo", "Set"],
  ]) {
    await expect(settings.getByText(label, { exact: true }).locator("..")).toContainText(value);
  }
  await page.getByRole("tab", { name: "Members", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText("gate-owner@example.invalid");
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Gate project A");
  await page.getByRole("tab", { name: "Clients", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Gate client A");
  await page.getByRole("tab", { name: "Subscription", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Gate professional");

  // Exercise real client navigation; sensitive props are serialized even for inactive tabs.
  await page.goto(`${base}/admin/organizations`);
  // Buffer the real server response: Chromium may evict/cancel a prefetched RSC body.
  let flightText: string | undefined;
  await page.route(
    (url) => url.pathname === "/admin/organizations/gate-org-sso",
    async (route) => {
      const response = await route.fetch();
      if ((response.headers()["content-type"] ?? "").includes("text/x-component")) {
        flightText = await response.text();
      }
      await route.fulfill({ response });
    },
  );
  await page.locator('a[href="/admin/organizations/gate-org-sso"]').first().click();
  await expect.poll(() => flightText !== undefined).toBe(true);
  expect(flightText!.includes("Gate workspace SSO")).toBe(true);
  for (const marker of secretMarkers) expect(flightText!.includes(marker)).toBe(false);
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Email verification required");

  const ordinary = await context.browser()!.newContext();
  try {
    expect(
      (
        await ordinary.request.post(`${base}/api/auth/sign-in/email`, {
          headers: { Origin: base },
          data: { email: "gate-foreign@example.invalid", password: "Gate-Fixture-Password1!" },
        })
      ).status(),
    ).toBe(200);
    // App Router may stream its redirect in a 200 response; verify actual navigation.
    const ordinaryPage = await ordinary.newPage();
    await ordinaryPage.goto(`${base}/admin/organizations/gate-org-a`);
    await expect(ordinaryPage).not.toHaveURL(/\/admin\//);
    await expect(
      ordinaryPage.getByRole("heading", { name: "Gate workspace A", exact: true }),
    ).toHaveCount(0);
  } finally {
    await ordinary.close();
  }
});

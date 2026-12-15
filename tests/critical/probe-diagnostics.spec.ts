import { test, expect } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";
const base = "http://127.0.0.1:3187";
test("diagnostics inspect existing results without probing and hide raw legacy errors", async ({
  page,
  context,
  browser,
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
  const probeRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("probe-now")) probeRequests.push(request.method());
  });
  await page.goto(`${base}/admin/status/components`);
  const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
  if (await reject.isVisible()) await reject.click();
  const row = page.locator("tbody tr").filter({ hasText: "Diagnostic API" });
  await row.getByRole("link", { name: "View probe diagnostics" }).click();
  await expect(
    page.getByRole("heading", { name: "Diagnostic API: probe diagnostics" }),
  ).toBeVisible();
  await expect(page.getByRole("table")).toContainText("401");
  await expect(page.getByRole("table")).toContainText("136 ms");
  await expect(page.getByRole("table")).toContainText("Target authentication rejected");
  await expect(
    page.getByText("A cron or Probe now API returning HTTP 200", { exact: false }),
  ).toBeVisible();
  expect((await page.content()).includes("legacy-error-po019-private-token")).toBe(false);
  const response = await page.reload();
  expect((await response!.text()).includes("legacy-error-po019-private-token")).toBe(false);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  expect(probeRequests).toEqual([]);
  const ordinary = await browser.newContext();
  try {
    await ordinary.request.post(`${base}/api/auth/sign-in/email`, {
      headers: { Origin: base },
      data: { email: "gate-foreign@example.invalid", password: "Gate-Fixture-Password1!" },
    });
    const ordinaryPage = await ordinary.newPage();
    await ordinaryPage.goto(`${base}/admin/status/components/gate-diagnostic-api`);
    await expect(ordinaryPage).not.toHaveURL(/\/admin\//);
    await expect(
      ordinaryPage.getByRole("heading", { name: "Diagnostic API: probe diagnostics" }),
    ).toHaveCount(0);
  } finally {
    await ordinary.close();
  }
});

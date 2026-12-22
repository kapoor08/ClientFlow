import { test, expect } from "@playwright/test";
const base = "http://127.0.0.1:3187";
test("public status distinguishes stale checks from current service health", async ({
  page,
  context,
}) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  expect(await (await context.request.get(`${base}/__cf087_${identity}.txt`)).text()).toBe(
    identity,
  );
  await page.goto(`${base}/status`);
  await expect(page.getByRole("heading", { name: "Service Health Unverified" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("missing or stale checks");
  await expect(page.getByText(/Monitoring stale · Last known state: outage/)).toBeVisible();
  await expect(page.getByText(/Latest recorded check/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "All Systems Operational" })).toHaveCount(0);
  expect(await page.content()).not.toContain("legacy-error-po019-private-token");
});

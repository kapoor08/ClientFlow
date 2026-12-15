import { test, expect } from "@playwright/test";
const base = "http://127.0.0.1:3187";
test("canceled workspace cannot loop through another trial; new workspace can start one", async ({
  page,
  context,
  browser,
}) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  expect(await (await context.request.get(`${base}/__cf087_${identity}.txt`)).text()).toBe(
    identity,
  );
  await context.request.post(`${base}/api/auth/sign-in/email`, {
    headers: { Origin: base },
    data: { email: "gate-expired@example.invalid", password: "Gate-Fixture-Password1!" },
  });
  await page.goto(`${base}/plans`);
  await expect(
    page.getByRole("heading", { name: "Restore your workspace subscription" }),
  ).toBeVisible();
  expect(await page.getByRole("button", { name: /free trial/i }).count()).toBe(0);
  await expect(page.getByRole("link", { name: "Manage existing billing" })).toHaveAttribute(
    "href",
    "/billing",
  );
  const trial = await context.request.post(`${base}/api/billing/trial`, {
    headers: { Origin: base, "X-ClientFlow-Workspace": "gate-org-expired" },
  });
  expect(trial.status()).toBe(409);
  expect((await trial.json()).code).toBe("TRIAL_INELIGIBLE");
  await page.reload();
  await expect(page).toHaveURL(`${base}/plans`);
  expect(await page.getByRole("button", { name: /free trial/i }).count()).toBe(0);
  const fresh = await browser.newContext();
  try {
    await fresh.request.post(`${base}/api/auth/sign-in/email`, {
      headers: { Origin: base },
      data: { email: "gate-fresh@example.invalid", password: "Gate-Fixture-Password1!" },
    });
    const freshPage = await fresh.newPage();
    await freshPage.goto(`${base}/plans`);
    const trialButton = freshPage.getByRole("button", { name: "Start my 7-day free trial" });
    await expect(trialButton).toBeVisible();
    await expect(trialButton).toBeEnabled();
    const reject = freshPage.getByRole("button", { name: "Reject non-essential", exact: true });
    if (await reject.isVisible()) await reject.click();
    const response = freshPage.waitForResponse(
      (response) =>
        response.url().includes("/api/billing/trial") && response.request().method() === "POST",
    );
    await trialButton.click({ noWaitAfter: true });
    expect(await (await response).json()).toMatchObject({ ok: true, hasAccess: true });
    await expect(freshPage).toHaveURL(`${base}/dashboard`);
  } finally {
    await fresh.close();
  }
});

import { test, expect } from "@playwright/test";

const base = "http://127.0.0.1:3187";
for (const [index, width] of [1365, 390].entries()) {
  test(`signed-in public header signs out at width ${width}`, async ({ page, context }) => {
    const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
    expect(await (await context.request.get(`${base}/__cf087_${identity}.txt`)).text()).toBe(
      identity,
    );
    await context.setExtraHTTPHeaders({ "X-Forwarded-For": `203.0.113.${220 + index}` });
    await page.setViewportSize({ width, height: 900 });
    const login = await context.request.post(`${base}/api/auth/sign-in/email`, {
      headers: { Origin: base },
      data: { email: "gate-owner@example.invalid", password: "Gate-Fixture-Password1!" },
    });
    expect(login.status()).toBe(200);
    await context.addCookies([{ name: "active_org_id", value: "gate-org-a", url: base }]);
    await page.goto(base, { waitUntil: "networkidle" });
    const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
    if (await reject.isVisible()) await reject.click();
    if (width > 1000) {
      await page.getByRole("button", { name: "Open account menu", exact: true }).click();
      await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "Open menu", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
    }
    await expect(page).toHaveURL(`${base}/auth/sign-in`);
    expect(await (await context.request.get(`${base}/api/auth/get-session`)).json()).toBeNull();
  });
}

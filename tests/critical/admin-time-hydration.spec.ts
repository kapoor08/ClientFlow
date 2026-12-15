import { test, expect } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";

test.use({ timezoneId: "Pacific/Auckland" });

test("admin timestamps hydrate with a different timezone and a clock two minutes ahead", async ({
  page,
  context,
}) => {
  const base = "http://127.0.0.1:3187";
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
  await page.clock.setFixedTime(new Date(Date.now() + 120_000));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  for (const path of ["/admin/api-keys", "/admin/users", "/admin/organizations", "/admin"]) {
    const response = await page.goto(`${base}${path}`);
    expect(response?.status()).toBe(200);
    const html = await response!.text();
    // The server sends an absolute ISO value even when the browser clock differs.
    expect(html).toMatch(/<time[^>]+dateTime="\d{4}-\d{2}-\d{2}T/i);
    await expect(page.locator("time").first()).toHaveText(/ago|in /);
    await expect(page.getByRole("main")).toBeVisible();
  }
  expect(
    errors.filter((error) =>
      /hydrat|didn.t match|server rendered|Minified React error #4(18|23|25)/i.test(error),
    ),
  ).toEqual([]);
});

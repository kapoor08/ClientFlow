import { test, expect } from "@playwright/test";

const base = "http://127.0.0.1:3187";
test.beforeEach(async ({ context }) => {
  const identity = process.env.CLIENTFLOW_CRITICAL_IDENTITY!;
  const marker = await context.request.get(`${base}/__cf087_${identity}.txt`);
  expect(marker.status()).toBe(200);
  expect(await marker.text()).toBe(identity);
});

test("password forms stay disabled without JavaScript and forced submissions use a safe POST", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    for (const path of [
      "/auth/sign-in",
      "/auth/sign-up",
      "/auth/reset-password?token=synthetic-reset-token",
    ]) {
      await page.goto(base + path);
      const form = page.locator("form");
      await expect(form).toHaveAttribute("method", "post");
      await expect(form).toHaveAttribute("action", "/auth/sign-in/fallback");
      await expect(page.getByText(/JavaScript is required/)).toBeVisible();
      for (const input of await form.locator("input").all()) await expect(input).toBeDisabled();
      await expect(form.locator("button[type=submit]")).toBeDisabled();
      const responsePromise = page.waitForResponse(
        (r) => r.url() === `${base}/auth/sign-in/fallback`,
      );
      await form.evaluate((element) => {
        // Exercise defense in depth after bypassing the disabled UI, with synthetic markers only.
        element
          .querySelectorAll("[disabled]")
          .forEach((control) => control.removeAttribute("disabled"));
        element.querySelectorAll("input").forEach((input) => {
          input.value =
            input.type === "email" ? "native-check@example.invalid" : "synthetic-marker";
        });
        HTMLFormElement.prototype.submit.call(element);
      });
      const response = await responsePromise;
      expect(response.request().method()).toBe("POST");
      expect(response.status()).toBe(303);
      expect(response.headers()["location"]).toBe("/auth/sign-in?reason=javascript_required");
      expect(response.headers()["cache-control"]).toBe("no-store");
      await expect(page).toHaveURL(`${base}/auth/sign-in?reason=javascript_required`);
      await expect(page.locator("body > noscript p")).toBeVisible();
    }
  } finally {
    await context.close();
  }
});

test("sign-in waits for delayed client scripts before enabling credential entry", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await gate;
    await route.continue();
  });
  try {
    await page.goto(`${base}/auth/sign-in`, { waitUntil: "commit" });
    await expect(page.getByLabel("Email", { exact: true })).toBeDisabled();
    await expect(page.getByLabel("Password", { exact: true })).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Preparing sign-in...", exact: true }),
    ).toBeDisabled();
    release();
    await expect(page.getByLabel("Email", { exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Sign In", exact: true })).toBeEnabled();
  } finally {
    release();
  }
});

import { test, expect } from "@playwright/test";
import { postHogEndpoints } from "../../config/posthog";

test("production nonce CSP preserves rendering and features while blocking script injection", async ({
  page,
}) => {
  const endpoints = postHogEndpoints(process.env.NEXT_PUBLIC_POSTHOG_HOST);
  const api = new URL(endpoints.apiHost, "http://localhost:3125");
  const assets = new URL(endpoints.assetHost, "http://localhost:3125");
  const seen: string[] = [];
  const messages: string[] = [];
  page.on("console", (message) => messages.push(message.text()));
  page.on("pageerror", (error) => messages.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as { violations: unknown[] }).violations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      (window as unknown as { violations: unknown[] }).violations.push({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        disposition: event.disposition,
      });
    });
  });
  // External boundaries are deterministic fixtures; CSP still decides whether
  // the browser may execute a script, load a frame or issue each request.
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "fonts.googleapis.com")
      return route.fulfill({ contentType: "text/css", body: "/* Font stylesheet fixture. */" });
    if (url.hostname === "challenges.cloudflare.com") {
      seen.push(url.href);
      if (url.pathname.endsWith("api.js"))
        return route.fulfill({
          contentType: "application/javascript",
          body: `
        window.turnstile = { render(el, options) {
          const frame = document.createElement('iframe');
          frame.src = 'https://challenges.cloudflare.com/csp-widget';
          frame.onload = () => options.callback('fixture-turnstile-token');
          el.appendChild(frame); return 'widget';
        }, remove() {}, reset() {} };
      `,
        });
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Challenge fixture</title>",
      });
    }
    const isAnalytics =
      [api.origin, assets.origin].includes(url.origin) &&
      (url.origin !== "http://localhost:3125" || url.pathname.startsWith(api.pathname + "/"));
    if (isAnalytics) {
      seen.push(url.href);
      const headers = {
        "access-control-allow-origin": "http://localhost:3125",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "GET,POST,OPTIONS",
      };
      if (url.pathname.endsWith("/csp-probe.js"))
        return route.fulfill({
          headers,
          contentType: "application/javascript",
          body: "window.cspAssetLoaded = true;",
        });
      if (url.pathname.endsWith(".js"))
        return route.fulfill({
          headers,
          contentType: "application/javascript",
          body: "/* Optional SDK extension fixture. */",
        });
      return route.fulfill({
        headers,
        contentType: "application/json",
        body: JSON.stringify({
          featureFlags: {},
          featureFlagPayloads: {},
          autocapture_opt_out: false,
          supportedCompression: [],
          sessionRecording: false,
          surveys: false,
          toolbarParams: {},
        }),
      });
    }
    if (url.pathname === "/api/files/uploads/csp-fixture/content") {
      expect(route.request().postData()).toBe("bounded fixture");
      seen.push(url.href);
      return route.fulfill({ contentType: "application/json", body: '{"publicId":"fixture-key"}' });
    }
    if (url.origin === "http://localhost:3125") return route.continue();
    return route.abort(); // Prevent accidental live calls, including telemetry.
  });
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain(
    "https://challenges.cloudflare.com",
  );
  expect(response?.headers()["content-security-policy-report-only"]).toBeUndefined();
  // React can retain a hidden streamed copy while committing the visible tree.
  // Require exactly one visible result without selecting an arbitrary DOM copy.
  const streamed = page
    .getByText("Streamed content ready", { exact: true })
    .filter({ visible: true });
  await expect(streamed).toHaveCount(1);
  await expect(streamed).toBeVisible();
  await page.getByRole("button", { name: "Reject non-essential" }).click();
  const csp = response!.headers()["content-security-policy"];
  expect(
    csp.split(";").find((directive) => directive.trim().startsWith("script-src ")),
  ).not.toContain("unsafe-inline");
  const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce).toMatch(/^[A-Za-z0-9+/]{24}$/);
  expect(response!.headers()["cache-control"]).toContain("no-store");
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(2);
  expect(
    await page
      .locator('script[type="application/ld+json"]')
      .evaluateAll(
        (scripts, expected) =>
          scripts.every((script) => (script as HTMLScriptElement).nonce === expected),
        nonce,
      ),
  ).toBe(true);
  await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue(
    "fixture-turnstile-token",
  );
  expect(seen.some((url) => url.endsWith("/csp-widget"))).toBe(true);
  expect(seen.some((url) => url.startsWith(api.origin) && url.includes("/i/"))).toBe(false);
  await page.getByRole("button", { name: "Accept analytics" }).click();
  // Consent loads the provider asynchronously. Its real config request proves
  // initialization has run before the fixture configures and captures an event.
  await expect
    .poll(() => seen.some((url) => url.startsWith(assets.href) && url.includes("/array/")))
    .toBe(true);
  await page.getByRole("button", { name: "Capture analytics" }).click();
  await expect
    .poll(() => seen.some((url) => url.startsWith(api.href) && /\/(i|e|s)\//.test(url)), {
      timeout: 15000,
    })
    .toBe(true)
    .catch(async (error) => {
      console.log("Analytics boundary diagnostics", {
        seen,
        messages,
        browser: await page.evaluate(() => ({
          violations: (window as unknown as { violations: unknown[] }).violations,
        })),
      });
      throw error;
    });
  await expect
    .poll(() => seen.some((url) => url.startsWith(assets.href) && url.includes("/array/")))
    .toBe(true);
  await page.evaluate(async (src) => {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Asset script blocked"));
      document.head.appendChild(script);
    });
  }, `${endpoints.assetHost}/static/csp-probe.js`);
  expect(
    await page.evaluate(() => (window as unknown as { cspAssetLoaded: boolean }).cspAssetLoaded),
  ).toBe(true);
  await page.getByRole("button", { name: "Upload fixture" }).click();
  await expect(page.getByLabel("Upload result")).toHaveText("fixture-key");
  expect(
    await page.evaluate(() => (window as unknown as { violations: unknown[] }).violations),
  ).toEqual([]);
  await page.getByRole("link", { name: "Fixture details" }).click();
  await expect(page.getByRole("heading", { name: "Fixture details" })).toBeVisible();
  await page.getByRole("button", { name: "Counter 0" }).click();
  await expect(page.getByRole("button", { name: "Counter 1" })).toBeVisible();
  await page.getByRole("link", { name: "Back to fixture" }).click();
  await expect(page.getByRole("button", { name: "Upload fixture" })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { violations: unknown[] }).violations),
  ).toEqual([]);
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.src = "https://unrelated.invalid/injected.js";
    document.head.appendChild(script);
    void fetch("https://unrelated.invalid/collect").catch(() => {});
  });
  await expect
    .poll(async () => {
      const violations = await page.evaluate(
        () =>
          (window as unknown as { violations: { directive: string; disposition: string }[] })
            .violations,
      );
      return violations
        .filter((v) => v.disposition === "enforce")
        .map((v) => v.directive)
        .sort();
    })
    .toEqual(["connect-src", "script-src-elem"]);
  // Inline markup cannot execute, even with an attacker-chosen nonce. The
  // genuine request nonce remains usable by legitimate inline initialization.
  await page.evaluate((validNonce) => {
    (window as unknown as { violations: unknown[] }).violations = [];
    for (const candidate of [null, "attacker", validNonce]) {
      const script = document.createElement("script");
      if (candidate) script.nonce = candidate;
      script.textContent =
        candidate === validNonce
          ? "window.authorizedInline = true"
          : "window.injectedInline = true";
      document.head.appendChild(script);
    }
    const button = document.createElement("button");
    button.setAttribute("onclick", "window.injectedHandler = true");
    document.body.appendChild(button);
    button.click();
    button.remove();
  }, nonce!);
  await expect
    .poll(async () =>
      page.evaluate(() =>
        (window as unknown as { violations: { directive: string }[] }).violations
          .map((v) => v.directive)
          .sort(),
      ),
    )
    .toEqual(["script-src-attr", "script-src-elem", "script-src-elem"]);
  expect(
    await page.evaluate(() => {
      const state = window as unknown as {
        authorizedInline?: boolean;
        injectedInline?: boolean;
        injectedHandler?: boolean;
      };
      return [state.authorizedInline, state.injectedInline, state.injectedHandler];
    }),
  ).toEqual([true, undefined, undefined]);
  const fresh = await page.request.get("/", {
    headers: { "x-nonce": "attacker", "content-security-policy": "script-src 'unsafe-inline'" },
  });
  const nextNonce = fresh.headers()["content-security-policy"].match(/'nonce-([^']+)'/)?.[1];
  expect(nextNonce).toMatch(/^[A-Za-z0-9+/]{24}$/);
  expect(nextNonce).not.toBe(nonce);
  expect(await fresh.text()).toContain(`nonce="${nextNonce}"`);
});

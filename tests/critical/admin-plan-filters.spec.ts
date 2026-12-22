import { test, expect, type Page } from "@playwright/test";
import { completePlatformMfa } from "./helpers/platform-mfa";
const base = "http://127.0.0.1:3187";
test.beforeEach(async ({ context }) => {
  expect(
    await (
      await context.request.get(`${base}/__cf087_${process.env.CLIENTFLOW_CRITICAL_IDENTITY!}.txt`)
    ).text(),
  ).toBe(process.env.CLIENTFLOW_CRITICAL_IDENTITY);
  expect(
    (
      await context.request.post(`${base}/api/auth/sign-in/email`, {
        headers: { Origin: base },
        data: { email: "gate-platform@example.invalid", password: "Gate-Fixture-Password1!" },
      })
    ).status(),
  ).toBe(200);
  await completePlatformMfa(context);
});
async function choosePlan(page: Page, label: string) {
  const filter = page.locator('[data-slot="popover-content"]');
  await page.keyboard.press("Escape");
  await expect(filter).toBeHidden();
  await page.getByRole("button", { name: /^Filters/ }).click();
  await filter.getByText("Plan", { exact: true }).locator("..").getByRole("combobox").click();
  await page.getByRole("option", { name: label, exact: true }).click({ noWaitAfter: true });
}
for (const kind of ["organizations", "billing"] as const) {
  test(`${kind} filters custom and retired catalog codes with accurate pagination and no mutations`, async ({
    page,
  }) => {
    await page.goto(`${base}/admin/${kind}?page=2&status=active`);
    const reject = page.getByRole("button", { name: "Reject non-essential", exact: true });
    if (await reject.isVisible()) await reject.click();
    const mutations: string[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        (request.headers()["next-action"] || request.url().includes("/api/admin/"))
      )
        mutations.push(request.url());
    });
    await choosePlan(page, "Agency Plus (agency_plus)");
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("plan") === "agency_plus" &&
        !url.searchParams.has("page") &&
        url.searchParams.get("status") === "active",
    );
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(20);
    await expect(rows.first()).toContainText("Agency workspace");
    // nuqs updates the URL before the new server page commits. Wait for the
    // filtered count/page, so Next cannot act on the preceding page's props.
    await expect(page.getByText(/Showing 1.*20 of 25 results/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-slot="popover-content"]')).toBeHidden();
    await page.getByRole("button", { name: "Next", exact: true }).click({ noWaitAfter: true });
    await expect(page).toHaveURL(/page=2/);
    await expect(rows).toHaveCount(5);
    await choosePlan(page, "Legacy Agency (legacy_agency) — Retired");
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("plan") === "legacy_agency" && !url.searchParams.has("page"),
    );
    await expect(rows).toHaveCount(20);
    await expect(rows.first()).toContainText("Legacy workspace");
    await page.reload();
    await page.getByRole("button", { name: /^Filters/ }).click();
    await expect(
      page
        .locator('[data-slot="popover-content"]')
        .getByText("Plan", { exact: true })
        .locator("..")
        .getByRole("combobox"),
    ).toContainText("Retired");
    await page.keyboard.press("Escape");
    if (kind === "billing") {
      await rows.first().getByRole("button", { name: "Change plan", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("combobox", { name: "New plan" })).toContainText(
        "Legacy Agency (current, inactive)",
      );
      await dialog.getByRole("combobox", { name: "New plan" }).click();
      await expect(
        page.getByRole("option", { name: "Agency Plus (agency_plus)", exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("option", { name: /Retired/ })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    }
    // A valid custom code may equal the selector's internal All sentinel.
    await choosePlan(page, "All Named Plan (__all__)");
    await expect(page).toHaveURL((url) => url.searchParams.get("plan") === "__all__");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Reserved-code workspace");
    await choosePlan(page, "All");
    await expect(page).toHaveURL((url) => !url.searchParams.has("plan"));
    await expect(rows).toHaveCount(20);
    expect(mutations).toEqual([]);
  });
}
